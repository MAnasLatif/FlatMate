import { env, waitUntil } from 'cloudflare:workers';

import type { ApartmentHub } from '../realtime/hub.ts';

/**
 * Change events after a commit: the kind of record that changed, sent to an
 * apartment's members or to one person's devices. Never ids, amounts or names
 * (SRS section 7). A failed broadcast is logged, never thrown: the change
 * itself already committed.
 */
export type ChangeEvents = {
  apartments?: Array<{ apartmentId: string; kinds: string[] }>;
  users?: Array<{ userId: string; kinds: string[] }>;
};

// The config names the hub by Worker name, so its RPC type is given here.
const hub = (topic: string) => (env.HUB as DurableObjectNamespace<ApartmentHub>).getByName(topic);

export function emitChanges(events: ChangeEvents): void {
  const sends: Promise<unknown>[] = [];
  for (const { apartmentId, kinds } of events.apartments ?? []) {
    sends.push(hub(`apartment:${apartmentId}`).broadcast(kinds));
  }
  for (const { userId, kinds } of events.users ?? []) {
    sends.push(hub(`user:${userId}`).broadcast(kinds));
  }
  if (sends.length === 0) return;
  waitUntil(
    Promise.allSettled(sends).then((results) => {
      for (const result of results) {
        if (result.status === 'rejected')
          console.error('change event not sent', String(result.reason));
      }
    }),
  );
}

/** Closes someone's sockets on an apartment they left or were removed from. */
export function disconnect(apartmentId: string, userId: string): void {
  waitUntil(
    hub(`apartment:${apartmentId}`)
      .disconnect(userId)
      .catch((error: unknown) => console.error('socket not closed', String(error))),
  );
}
