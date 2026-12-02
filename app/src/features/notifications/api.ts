import { api } from '@/lib/api';

import { isPushCategory, type PushCategory } from './preferences';
import { placeUnread, type UnreadNotification } from './unread';

/** Where opening a notification goes; the screen there checks access again (FR-09.3). */
export type NotificationRecordType =
  | 'expense'
  | 'dispute'
  | 'payment'
  | 'ledger'
  | 'members'
  | 'settlement'
  | 'apartment'
  | 'join_request'
  | 'rejoin_invite'
  | 'recurring'
  | 'deposit'
  | 'debt_transfer';

/** What a notification is about: enough to open it, and nothing that names anyone. */
export type NotificationTarget = {
  id: string;
  apartmentId: string;
  recordType: NotificationRecordType;
  recordId: string | null;
  /** What happened, such as 'join_request.requested'. */
  type: string;
};

/**
 * The most unread notifications loaded at once. Someone who stays away long
 * enough to pass it sees the newest ones marked; the rest stay unread.
 */
export const UNREAD_LIMIT = 500;

/** A notification as the API sends it, with what the app needs to place it. */
type ApiTarget = NotificationTarget & {
  disputeExpenseId: string | null;
  paymentPayerId: string | null;
  paymentRecipientId: string | null;
};

function toTarget(row: ApiTarget): NotificationTarget {
  return {
    id: row.id,
    apartmentId: row.apartmentId,
    recordType: row.recordType,
    recordId: row.recordId,
    type: row.type,
  };
}

/** One notification, to open it; null when it is not the user's. */
export async function fetchNotificationTarget(id: string): Promise<NotificationTarget | null> {
  try {
    const { notification } = await api<{ notification: ApiTarget }>(
      'GET',
      `/v1/me/notifications/${id}`,
    );
    return toTarget(notification);
  } catch (error) {
    if (error instanceof Error && error.message === 'notification_not_found') return null;
    throw error;
  }
}

/** The user's unread notifications, newest first, placed where each one shows. */
export async function fetchUnreadNotifications(userId: string): Promise<UnreadNotification[]> {
  const { notifications } = await api<{ notifications: ApiTarget[] }>(
    'GET',
    '/v1/me/notifications/unread',
  );
  return placeUnread(notifications.map(toTarget), {
    userId,
    disputes: notifications.flatMap((row) =>
      row.recordType === 'dispute' && row.recordId && row.disputeExpenseId
        ? [{ id: row.recordId, expenseId: row.disputeExpenseId }]
        : [],
    ),
    payments: notifications.flatMap((row) =>
      row.recordType === 'payment' && row.recordId && row.paymentPayerId && row.paymentRecipientId
        ? [{ id: row.recordId, payerId: row.paymentPayerId, recipientId: row.paymentRecipientId }]
        : [],
    ),
  });
}

/** Marks these notifications read; the user's other devices hear of it. */
export async function markNotificationsRead(ids: string[]): Promise<void> {
  await api('POST', '/v1/me/notifications/read', { body: { ids } });
}

/** Lets this device receive pushes for the signed-in user. */
export async function registerPushToken(token: string, platform: 'android' | 'ios') {
  await api('PUT', '/v1/me/push-tokens', { body: { token, platform } });
}

/** Stops pushes to this device, at sign-out. */
export async function unregisterPushToken(token: string) {
  await api('DELETE', '/v1/me/push-tokens', { body: { token } });
}

/** The push groups the user turned off. */
export async function fetchMutedPushCategories(): Promise<PushCategory[]> {
  const { muted } = await api<{ muted: string[] }>('GET', '/v1/me/push-preferences');
  return muted.filter(isPushCategory);
}

export async function setPushCategoryEnabled(
  category: PushCategory,
  isEnabled: boolean,
): Promise<void> {
  await api('PUT', `/v1/me/push-preferences/${category}`, { body: { enabled: isEnabled } });
}
