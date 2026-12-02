import { z } from 'zod';

import { api, ApiError } from '@/lib/api';
import { isNetworkError } from '@/lib/errors';

import type { ReminderSchedule } from './reminders';

/** An apartment as the screens use it. */
export type Apartment = {
  id: string;
  name: string;
  location: string | null;
  show_location: boolean;
  currency: string;
  timezone: string;
  settlement_day: number;
  approval_days: number;
  due_reminder_days: number | null;
  settlement_reminder_days: number | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};
export type MemberRole = 'admin' | 'member';

export type ApartmentSummary = Pick<
  Apartment,
  'id' | 'name' | 'location' | 'show_location' | 'currency'
>;

export type MyApartment = {
  role: MemberRole;
  canAddExpense: boolean;
  apartment: ApartmentSummary;
};

export type Member = {
  membershipId: string;
  userId: string;
  role: MemberRole;
  canAddExpense: boolean;
  joinedAt: string;
  leftAt: string | null;
  leftReason: 'left' | 'removed' | null;
  /** Set when an admin removed this former member from the list. Their records stay. */
  hiddenAt: string | null;
  displayName: string | null;
  /** A link to their photo, valid for an hour, or null without one. */
  avatarUrl: string | null;
};

export type Category = { id: string; name: string };

/** The apartment as the API sends it. */
type ApiApartment = {
  id: string;
  name: string;
  location: string | null;
  showLocation: boolean;
  currency: string;
  timezone: string;
  settlementDay: number;
  approvalDays: number;
  dueReminderDays: number | null;
  settlementReminderDays: number | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
};

function toApartment(row: ApiApartment): Apartment {
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    show_location: row.showLocation,
    currency: row.currency,
    timezone: row.timezone,
    settlement_day: row.settlementDay,
    approval_days: row.approvalDays,
    due_reminder_days: row.dueReminderDays,
    settlement_reminder_days: row.settlementReminderDays,
    created_by: row.createdBy,
    created_at: row.createdAt,
    updated_at: row.updatedAt,
  };
}

/** The apartments the user currently belongs to, oldest membership first. */
export async function fetchMyApartments(): Promise<MyApartment[]> {
  const { apartments } = await api<{
    apartments: { role: MemberRole; canAddExpense: boolean; apartment: ApiApartment }[];
  }>('GET', '/v1/apartments');
  return apartments.map((row) => {
    const apartment = toApartment(row.apartment);
    return {
      role: row.role,
      canAddExpense: row.canAddExpense,
      apartment: {
        id: apartment.id,
        name: apartment.name,
        location: apartment.location,
        show_location: apartment.show_location,
        currency: apartment.currency,
      },
    };
  });
}

export async function fetchApartment(apartmentId: string): Promise<Apartment> {
  const { apartment } = await api<{ apartment: ApiApartment }>(
    'GET',
    `/v1/apartments/${apartmentId}`,
  );
  return toApartment(apartment);
}

/** Everyone who belongs or belonged to the apartment, in the order they joined. */
export async function fetchMembers(apartmentId: string): Promise<Member[]> {
  const { members } = await api<{ members: Member[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/members`,
  );
  return members;
}

export type CreateApartmentInput = {
  name: string;
  location: string | null;
  currency: string;
  timezone: string;
  settlementDay: number;
  approvalDays: number;
};

export async function createApartment(input: CreateApartmentInput): Promise<string> {
  const { id } = await api<{ id: string }>('POST', '/v1/apartments', {
    // A location, when given, is shown to members (no separate switch).
    body: { ...input, showLocation: input.location !== null },
  });
  return id;
}

const joinResultSchema = z.discriminatedUnion('status', [
  // Joining needs an admin's approval: a new request, or one already waiting.
  z.object({
    status: z.literal('requested'),
    requestId: z.string(),
    apartmentId: z.string(),
    apartmentName: z.string(),
  }),
  z.object({
    status: z.literal('pending'),
    requestId: z.string(),
    apartmentId: z.string(),
    apartmentName: z.string(),
  }),
  z.object({ status: z.literal('already_member'), apartmentId: z.string() }),
  z.object({ status: z.literal('invalid_code') }),
  z.object({ status: z.literal('rate_limited') }),
]);

export type JoinResult = z.infer<typeof joinResultSchema>;

export async function joinApartment(code: string): Promise<JoinResult> {
  return joinResultSchema.parse(await api<unknown>('POST', '/v1/join', { body: { code } }));
}

/** A request the signed-in user made to join an apartment, still waiting. */
export type MyJoinRequest = {
  id: string;
  apartmentId: string;
  apartmentName: string;
  createdAt: string;
};

export async function fetchMyJoinRequests(): Promise<MyJoinRequest[]> {
  const { requests } = await api<{ requests: MyJoinRequest[] }>('GET', '/v1/me/join-requests');
  return requests;
}

export async function cancelJoinRequest(requestId: string): Promise<void> {
  await api('DELETE', `/v1/me/join-requests/${requestId}`);
}

/** Someone asking to join an apartment, for its admins. */
export type JoinRequest = {
  id: string;
  userId: string;
  displayName: string | null;
  avatarUrl: string | null;
  createdAt: string;
};

export async function fetchJoinRequests(apartmentId: string): Promise<JoinRequest[]> {
  const { requests } = await api<{ requests: JoinRequest[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/join-requests`,
  );
  return requests;
}

export async function decideJoinRequest(
  apartmentId: string,
  requestId: string,
  approve: boolean,
): Promise<void> {
  await api('POST', `/v1/apartments/${apartmentId}/join-requests/${requestId}/decision`, {
    body: { approve },
  });
}

export type ApartmentSettingsInput = Omit<CreateApartmentInput, 'currency'>;

export async function updateApartmentSettings(
  apartmentId: string,
  input: ApartmentSettingsInput,
): Promise<void> {
  await api('PATCH', `/v1/apartments/${apartmentId}`, {
    body: { ...input, showLocation: input.location !== null },
  });
}

/** Sets how far ahead the apartment's reminders go out. Admins only; the server checks. */
export async function updateApartmentReminders(
  apartmentId: string,
  schedule: ReminderSchedule,
): Promise<void> {
  // Null turns a reminder off.
  await api('PUT', `/v1/apartments/${apartmentId}/reminders`, {
    body: {
      dueReminderDays: schedule.dueReminderDays ?? null,
      settlementReminderDays: schedule.settlementReminderDays ?? null,
    },
  });
}

export async function setMemberRole(
  apartmentId: string,
  userId: string,
  role: MemberRole,
): Promise<void> {
  await api('PATCH', `/v1/apartments/${apartmentId}/members/${userId}`, { body: { role } });
}

export async function setMemberCanAddExpense(
  apartmentId: string,
  userId: string,
  allowed: boolean,
): Promise<void> {
  await api('PATCH', `/v1/apartments/${apartmentId}/members/${userId}`, {
    body: { canAddExpense: allowed },
  });
}

export async function removeMember(apartmentId: string, userId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/members/${userId}`);
}

/** Hides a former member from the apartment's list. Their records and balances stay. */
export async function hideFormerMember(apartmentId: string, userId: string): Promise<void> {
  await api('POST', `/v1/apartments/${apartmentId}/members/${userId}/hide`);
}

/** Invites a former member back. Asking again while one waits returns that one. */
export async function inviteBack(apartmentId: string, userId: string): Promise<string> {
  const { id } = await api<{ id: string }>(
    'POST',
    `/v1/apartments/${apartmentId}/members/${userId}/rejoin-invite`,
  );
  return id;
}

export async function cancelRejoinInvite(apartmentId: string, inviteId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/rejoin-invites/${inviteId}`);
}

/** An invitation waiting for a former member's answer, for the apartment's admins. */
export type RejoinInvite = { id: string; userId: string; createdAt: string };

export async function fetchRejoinInvites(apartmentId: string): Promise<RejoinInvite[]> {
  const { invites } = await api<{ invites: RejoinInvite[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/rejoin-invites`,
  );
  return invites;
}

/** An invitation to the signed-in user to rejoin an apartment they left. */
export type MyRejoinInvite = {
  id: string;
  apartmentId: string;
  apartmentName: string;
  invitedByName: string | null;
  createdAt: string;
};

export async function fetchMyRejoinInvites(): Promise<MyRejoinInvite[]> {
  const { invites } = await api<{ invites: MyRejoinInvite[] }>('GET', '/v1/me/rejoin-invites');
  return invites;
}

/** Accepts or declines an invitation. Answers with the apartment, which accepting joins. */
export async function answerRejoinInvite(inviteId: string, accept: boolean): Promise<string> {
  const { apartmentId } = await api<{ apartmentId: string }>(
    'POST',
    `/v1/me/rejoin-invites/${inviteId}/answer`,
    { body: { accept } },
  );
  return apartmentId;
}

export async function leaveApartment(apartmentId: string): Promise<void> {
  await api('POST', `/v1/apartments/${apartmentId}/leave`);
}

/**
 * The apartment's one join code, as XXXX-XXXX. It does not expire; the
 * server makes it the first time an admin asks. Admins only.
 */
export async function fetchJoinCode(apartmentId: string): Promise<string> {
  const { code } = await api<{ code: string }>('GET', `/v1/apartments/${apartmentId}/join-code`);
  return code;
}

/** Replaces the apartment's join code; every older code stops working. */
export async function changeJoinCode(apartmentId: string): Promise<string> {
  const { code } = await api<{ code: string }>('POST', `/v1/apartments/${apartmentId}/join-code`);
  return code;
}

/**
 * Emails the apartment's join code to `email`. Fails with an Error whose
 * message is the API's error key, such as `rate_limited`, or `unreachable`
 * when the API could not be reached.
 */
export async function sendInviteEmail(apartmentId: string, email: string): Promise<void> {
  try {
    await api('POST', `/v1/apartments/${apartmentId}/invite-emails`, { body: { email } });
  } catch (error) {
    if (error instanceof ApiError) throw error;
    if (isNetworkError(error)) throw new Error('unreachable');
    throw error;
  }
}

export async function fetchCategories(apartmentId: string): Promise<Category[]> {
  const { categories } = await api<{ categories: Category[] }>(
    'GET',
    `/v1/apartments/${apartmentId}/categories`,
  );
  return categories;
}

export async function addCategory(apartmentId: string, name: string): Promise<void> {
  await api('POST', `/v1/apartments/${apartmentId}/categories`, { body: { name } });
}

export async function renameCategory(
  apartmentId: string,
  categoryId: string,
  name: string,
): Promise<void> {
  await api('PATCH', `/v1/apartments/${apartmentId}/categories/${categoryId}`, {
    body: { name },
  });
}

export async function archiveCategory(apartmentId: string, categoryId: string): Promise<void> {
  await api('DELETE', `/v1/apartments/${apartmentId}/categories/${categoryId}`);
}
