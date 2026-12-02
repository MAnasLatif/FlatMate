import { apiUrl } from './api';
import { sessionCookie } from './auth-client';

/**
 * Listening to one change-event topic (SRS section 7): `user:<id>` or
 * `apartment:<id>`, over a WebSocket to the API. Each event says only which
 * kinds of record changed, so the app refetches what it shows.
 */

export type TopicHandlers = {
  /** A kind of record changed; null when the event names none the app knows. */
  onChange: (kind: string | null) => void;
  /**
   * Listening (re)started: anything loaded before `before` (a timestamp, or
   * Infinity after a dropped connection) may have missed events.
   */
  onCatchUp: (before: number) => void;
};

/** The kinds a change event names, or [null] for anything else. */
export function changeKindsOf(data: unknown): (string | null)[] {
  if (typeof data !== 'string') return [null];
  try {
    const message: unknown = JSON.parse(data);
    if (
      typeof message === 'object' &&
      message !== null &&
      'kinds' in message &&
      Array.isArray(message.kinds)
    ) {
      const kinds = message.kinds.map((kind: unknown) => (typeof kind === 'string' ? kind : null));
      return kinds.length > 0 ? kinds : [null];
    }
  } catch {
    // Not an event; fall through.
  }
  return [null];
}

const PING_MS = 25_000;
const MAX_BACKOFF_MS = 30_000;

/** React Native's WebSocket takes headers, which carry the session cookie. */
type NativeWebSocket = new (
  url: string,
  protocols?: string | string[],
  options?: { headers: Record<string, string> },
) => WebSocket;

type Listening = {
  listeners: Set<TopicHandlers>;
  socket: WebSocket | null;
  missedBefore: number;
  attempts: number;
  retry: ReturnType<typeof setTimeout> | null;
  ping: ReturnType<typeof setInterval> | null;
};

/**
 * One socket per topic, shared by every listener of it and closed when the
 * last one stops. Two copies of an apartment's screens can be open at once,
 * such as its settings opened from the apartment list over the apartment.
 */
const listening = new Map<string, Listening>();

async function connect(topic: string, current: Listening): Promise<void> {
  if (listening.get(topic) !== current) return;
  const url = apiUrl('/v1/realtime', { topic }).replace(/^http/, 'ws');
  const cookie = await sessionCookie();
  // Stopped while the cookie was read.
  if (listening.get(topic) !== current) return;
  const Socket = WebSocket as unknown as NativeWebSocket;
  const socket = new Socket(url, undefined, { headers: cookie ? { cookie } : {} });
  current.socket = socket;

  socket.onopen = () => {
    current.attempts = 0;
    current.listeners.forEach((listener) => listener.onCatchUp(current.missedBefore));
    current.ping = setInterval(() => socket.send('ping'), PING_MS);
  };
  socket.onmessage = (event: { data: unknown }) => {
    if (event.data === 'pong') return;
    for (const kind of changeKindsOf(event.data))
      current.listeners.forEach((listener) => listener.onChange(kind));
  };
  socket.onclose = () => {
    if (current.ping) clearInterval(current.ping);
    current.ping = null;
    current.socket = null;
    if (listening.get(topic) !== current) return;
    // After a drop, everything loaded so far may have missed something.
    current.missedBefore = Number.POSITIVE_INFINITY;
    const delay = Math.min(1000 * 2 ** current.attempts, MAX_BACKOFF_MS);
    current.attempts += 1;
    // Screens still refresh on opening, on reconnect and on returning to the app.
    current.retry = setTimeout(() => void connect(topic, current), delay);
  };
}

export function subscribeToTopic(topic: string, handlers: TopicHandlers): () => void {
  let current = listening.get(topic);
  if (!current) {
    current = {
      listeners: new Set(),
      socket: null,
      // On the first connection, only data loaded before listening started can have missed an event.
      missedBefore: Date.now(),
      attempts: 0,
      retry: null,
      ping: null,
    };
    listening.set(topic, current);
    void connect(topic, current);
  }
  current.listeners.add(handlers);
  const subscription = current;
  let stopped = false;
  return () => {
    if (stopped) return;
    stopped = true;
    subscription.listeners.delete(handlers);
    if (subscription.listeners.size > 0) return;
    listening.delete(topic);
    if (subscription.retry) clearTimeout(subscription.retry);
    if (subscription.ping) clearInterval(subscription.ping);
    subscription.socket?.close(1000, 'done');
  };
}
