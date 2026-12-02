import type { Membership } from '../authz/membership.ts';
import { db } from '../lib/db.ts';
import { AppError } from '../lib/errors.ts';
import { newId } from '../lib/ids.ts';
import { nowIso } from '../lib/time.ts';
import { writeApartment } from '../lib/write.ts';

export const MAX_ROOMS = 30;
const invalid = (code: string) => new AppError(code, 422);

function requireRoomAdmin(membership: Membership) {
  if (membership.role !== 'admin') throw new AppError('admin_required', 403);
}

type RoomRow = {
  id: string;
  apartment_id: string;
  name: string;
  weight: number;
  archived_at: string | null;
};

const findRoom = (apartmentId: string, roomId: string) =>
  db()
    .prepare(
      'select id, apartment_id, name, weight, archived_at from rooms where id = ? and apartment_id = ?',
    )
    .bind(roomId, apartmentId)
    .first<RoomRow>();

/** Adds a room, or renames and reweighs one. A retried add returns the first room. */
export function saveRoom(
  membership: Membership,
  input: { roomId: string | null; name: string; weight: number; clientRequestId: string | null },
): Promise<string> {
  requireRoomAdmin(membership);
  const { apartmentId, userId } = membership;
  const name = input.name.trim();
  if (name.length < 1 || name.length > 60) throw invalid('invalid_room_name');
  if (!Number.isInteger(input.weight) || input.weight < 1 || input.weight > 100)
    throw invalid('invalid_room_weight');
  return writeApartment(apartmentId, async () => {
    const existing = input.roomId ? await findRoom(apartmentId, input.roomId) : null;
    if (input.roomId && !existing) throw new AppError('room_not_found', 404);
    if (existing?.archived_at) throw invalid('room_archived');
    if (!existing && input.clientRequestId) {
      const saved = await db()
        .prepare('select id from rooms where apartment_id = ? and client_request_id = ?')
        .bind(apartmentId, input.clientRequestId)
        .first<string>('id');
      if (saved) return { statements: [], result: saved };
    }
    const taken = await db()
      .prepare(
        `select 1 from rooms where apartment_id = ? and archived_at is null and lower(name) = lower(?) and id is not ?`,
      )
      .bind(apartmentId, name, existing?.id ?? null)
      .first();
    if (taken) throw new AppError('room_name_taken', 409);
    const now = nowIso();
    if (!existing) {
      const count = await db()
        .prepare('select count(*) as n from rooms where apartment_id = ? and archived_at is null')
        .bind(apartmentId)
        .first<number>('n');
      if ((count ?? 0) >= MAX_ROOMS) throw invalid('too_many_rooms');
      const id = newId();
      return {
        statements: [
          db()
            .prepare(
              `insert into rooms (id, apartment_id, name, weight, created_by, client_request_id, created_at, updated_at)
               values (?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .bind(id, apartmentId, name, input.weight, userId, input.clientRequestId, now, now),
        ],
        events: [
          {
            apartmentId,
            actorId: userId,
            entityType: 'room',
            entityId: id,
            action: 'created',
            details: { name, weight: input.weight },
          },
        ],
        result: id,
      };
    }
    if (existing.name === name && existing.weight === input.weight)
      return { statements: [], result: existing.id };
    return {
      statements: [
        db()
          .prepare('update rooms set name = ?, weight = ?, updated_at = ? where id = ?')
          .bind(name, input.weight, now, existing.id),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'room',
          entityId: existing.id,
          action: 'updated',
          details: {
            name,
            from_name: existing.name,
            weight: input.weight,
            from_weight: existing.weight,
          },
        },
      ],
      result: existing.id,
    };
  });
}

export function archiveRoom(membership: Membership, roomId: string): Promise<void> {
  requireRoomAdmin(membership);
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    const room = await findRoom(apartmentId, roomId);
    if (!room) throw new AppError('room_not_found', 404);
    if (room.archived_at) return { statements: [], result: undefined };
    const occupied = await db()
      .prepare('select 1 from room_occupancies where room_id = ? and ends_on is null')
      .bind(roomId)
      .first();
    if (occupied) throw invalid('room_occupied');
    return {
      statements: [
        db().prepare('update rooms set archived_at = ? where id = ?').bind(nowIso(), roomId),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'room',
          entityId: roomId,
          action: 'archived',
          details: { name: room.name },
        },
      ],
      result: undefined,
    };
  });
}

/** Someone lives in a room from one date, until another or for now. Stays never overlap. */
export function addOccupant(
  membership: Membership,
  roomId: string,
  input: { userId: string; startsOn: string; endsOn: string | null },
): Promise<string> {
  requireRoomAdmin(membership);
  const { apartmentId, userId: admin } = membership;
  return writeApartment(apartmentId, async () => {
    const room = await findRoom(apartmentId, roomId);
    if (!room) throw new AppError('room_not_found', 404);
    if (room.archived_at) throw invalid('room_archived');
    const member = await db()
      .prepare(
        'select 1 from apartment_members where apartment_id = ? and user_id = ? and left_at is null',
      )
      .bind(apartmentId, input.userId)
      .first();
    if (!member) throw invalid('occupant_not_member');
    if (input.endsOn && input.endsOn < input.startsOn) throw invalid('invalid_occupancy_dates');
    const overlap = await db()
      .prepare(
        `select 1 from room_occupancies where apartment_id = ? and user_id = ?
           and starts_on <= coalesce(?, '9999-12-31') and coalesce(ends_on, '9999-12-31') >= ?`,
      )
      .bind(apartmentId, input.userId, input.endsOn, input.startsOn)
      .first();
    if (overlap) throw invalid('occupancy_overlaps');
    const id = newId();
    return {
      statements: [
        db()
          .prepare(
            `insert into room_occupancies (id, room_id, apartment_id, user_id, starts_on, ends_on, created_by, created_at)
             values (?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .bind(
            id,
            roomId,
            apartmentId,
            input.userId,
            input.startsOn,
            input.endsOn,
            admin,
            nowIso(),
          ),
      ],
      events: [
        {
          apartmentId,
          actorId: admin,
          entityType: 'room',
          entityId: roomId,
          action: 'occupant_added',
          details: {
            name: room.name,
            user_id: input.userId,
            starts_on: input.startsOn,
            ends_on: input.endsOn,
          },
        },
      ],
      result: id,
    };
  });
}

type OccupancyRow = {
  id: string;
  room_id: string;
  user_id: string;
  starts_on: string;
  ends_on: string | null;
  name: string;
};

const findOccupancy = (apartmentId: string, occupancyId: string) =>
  db()
    .prepare(
      `select o.id, o.room_id, o.user_id, o.starts_on, o.ends_on, r.name
       from room_occupancies o join rooms r on r.id = o.room_id where o.id = ? and o.apartment_id = ?`,
    )
    .bind(occupancyId, apartmentId)
    .first<OccupancyRow>();

export function endOccupancy(
  membership: Membership,
  occupancyId: string,
  endsOn: string,
): Promise<void> {
  requireRoomAdmin(membership);
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    const occupancy = await findOccupancy(apartmentId, occupancyId);
    if (!occupancy) throw new AppError('occupancy_not_found', 404);
    if (occupancy.ends_on) throw invalid('occupancy_already_ended');
    if (endsOn < occupancy.starts_on) throw invalid('invalid_occupancy_dates');
    return {
      statements: [
        db()
          .prepare('update room_occupancies set ends_on = ? where id = ?')
          .bind(endsOn, occupancyId),
      ],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'room',
          entityId: occupancy.room_id,
          action: 'occupancy_ended',
          details: { name: occupancy.name, user_id: occupancy.user_id, ends_on: endsOn },
        },
      ],
      result: undefined,
    };
  });
}

/** Removes a stay entered by mistake. */
export function removeOccupancy(membership: Membership, occupancyId: string): Promise<void> {
  requireRoomAdmin(membership);
  const { apartmentId, userId } = membership;
  return writeApartment(apartmentId, async () => {
    const occupancy = await findOccupancy(apartmentId, occupancyId);
    if (!occupancy) throw new AppError('occupancy_not_found', 404);
    return {
      statements: [db().prepare('delete from room_occupancies where id = ?').bind(occupancyId)],
      events: [
        {
          apartmentId,
          actorId: userId,
          entityType: 'room',
          entityId: occupancy.room_id,
          action: 'occupancy_removed',
          details: {
            name: occupancy.name,
            user_id: occupancy.user_id,
            starts_on: occupancy.starts_on,
            ends_on: occupancy.ends_on,
          },
        },
      ],
      result: undefined,
    };
  });
}

export async function listRooms(apartmentId: string) {
  const database = db();
  const [rooms, occupancies] = await database.batch([
    database
      .prepare(
        'select id, name, weight, archived_at as archivedAt from rooms where apartment_id = ? order by name',
      )
      .bind(apartmentId),
    database
      .prepare(
        `select id, room_id as roomId, user_id as userId, starts_on as startsOn, ends_on as endsOn
         from room_occupancies where apartment_id = ? order by starts_on desc`,
      )
      .bind(apartmentId),
  ]);
  return { rooms: rooms?.results ?? [], occupancies: occupancies?.results ?? [] };
}
