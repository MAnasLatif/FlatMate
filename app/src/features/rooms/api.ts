import { api } from '@/lib/api';

/**
 * The flat's rooms and who lived in each when (FR-10.6). A room's weight
 * sets its part of a bill split by room. Rooms move no money: a split by
 * room is worked out by the server and posted as a split by amount.
 */
export type Room = {
  id: string;
  name: string;
  weight: number;
  /** Set once the room is no longer used; its past still counts. */
  archivedAt: string | null;
};

export type Occupancy = {
  id: string;
  roomId: string;
  userId: string;
  /** YYYY-MM-DD, both included. A null end means they still live there. */
  startsOn: string;
  endsOn: string | null;
};

export type RoomsData = { rooms: Room[]; occupancies: Occupancy[] };

/** One person's part of a bill split by room. */
export type RoomShare = {
  userId: string;
  amountMinor: number;
  /** Days they lived in a room during the period. */
  days: number;
  /** False for a former member, whose days are left out of the split. */
  included: boolean;
};

/** Every room, archived ones too, and every stay, newest first. */
export async function fetchRooms(apartmentId: string): Promise<RoomsData> {
  return api<RoomsData>('GET', `/v1/apartments/${apartmentId}/rooms`);
}

/** Adds a room (no roomId) or renames and reweighs one. Returns its id. Admins only. */
export async function saveRoom(
  apartmentId: string,
  input: { name: string; weight: number },
  options: { roomId?: string; requestId?: string },
): Promise<string> {
  const { id } = await api<{ id: string }>('POST', `/v1/apartments/${apartmentId}/rooms`, {
    body: { ...input, roomId: options.roomId ?? null, clientRequestId: options.requestId ?? null },
  });
  return id;
}

/** Stops using a room nobody lives in now. */
export async function archiveRoom(apartmentId: string, roomId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/rooms/${roomId}`);
}

/** Someone lives in a room from a date, until another or for now. */
export async function addRoomOccupant(input: {
  apartmentId: string;
  roomId: string;
  userId: string;
  startsOn: string;
  endsOn: string | null;
}): Promise<string> {
  const { id } = await api<{ id: string }>(
    'POST',
    `/v1/apartments/${input.apartmentId}/rooms/${input.roomId}/occupants`,
    { body: { userId: input.userId, startsOn: input.startsOn, endsOn: input.endsOn } },
  );
  return id;
}

export async function endRoomOccupancy(input: {
  apartmentId: string;
  occupancyId: string;
  endsOn: string;
}): Promise<void> {
  await api('POST', `/v1/apartments/${input.apartmentId}/occupancies/${input.occupancyId}/end`, {
    body: { endsOn: input.endsOn },
  });
}

/** Removes a stay entered by mistake. */
export async function removeRoomOccupancy(apartmentId: string, occupancyId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/occupancies/${occupancyId}`);
}

/** How a bill for the period would split by room and days lived. */
export async function fetchRoomSplit(
  apartmentId: string,
  amountMinor: number,
  from: string,
  to: string,
): Promise<RoomShare[]> {
  const { shares } = await api<{ shares: RoomShare[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/room-split`,
    { query: { amountMinor, from, to } },
  );
  return shares;
}
