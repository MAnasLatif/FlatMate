import { changeKindsOf, subscribeToTopic as subscribe, type TopicHandlers } from './realtime-topic';

jest.mock('./auth-client', () => ({ sessionCookie: async () => 'flatmate.session=abc' }));

/** A stand-in for React Native's WebSocket, one per connection the client opens. */
class FakeSocket {
  static opened: FakeSocket[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  sent: string[] = [];
  closed = false;
  constructor(
    readonly url: string,
    readonly protocols: unknown,
    readonly options: { headers: Record<string, string> },
  ) {
    FakeSocket.opened.push(this);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    this.closed = true;
  }
}

const realWebSocket = globalThis.WebSocket;
beforeAll(() => {
  globalThis.WebSocket = FakeSocket as unknown as typeof WebSocket;
});
afterAll(() => {
  globalThis.WebSocket = realWebSocket;
});
beforeEach(() => {
  FakeSocket.opened = [];
  jest.useRealTimers();
});

/** Lets the cookie promise settle so the socket is opened. */
const settle = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

// Listening is shared across callers, so every test stops what it started.
const stops: (() => void)[] = [];
function subscribeToTopic(topic: string, handlers: TopicHandlers): () => void {
  const stop = subscribe(topic, handlers);
  stops.push(stop);
  return stop;
}
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
});

const handlers = () => ({ onChange: jest.fn(), onCatchUp: jest.fn() });

describe('subscribeToTopic', () => {
  it('opens a socket for the topic with the session cookie', async () => {
    subscribeToTopic('apartment:a', handlers());
    await settle();
    const [socket] = FakeSocket.opened;
    expect(socket.url).toBe('wss://api.flatmate.test/v1/realtime?topic=apartment%3Aa');
    expect(socket.options.headers).toEqual({ cookie: 'flatmate.session=abc' });
  });

  it('passes on each kind of change, and ignores keep-alive replies', async () => {
    const listener = handlers();
    subscribeToTopic('apartment:a', listener);
    await settle();
    const [socket] = FakeSocket.opened;
    socket.onmessage?.({
      data: JSON.stringify({ type: 'changes', kinds: ['expense', 'payment'] }),
    });
    socket.onmessage?.({ data: 'pong' });
    expect(listener.onChange.mock.calls).toEqual([['expense'], ['payment']]);
  });

  it('catches up data loaded before listening started, then everything after a drop', async () => {
    jest.spyOn(Date, 'now').mockReturnValue(1000);
    const listener = handlers();
    subscribeToTopic('apartment:a', listener);
    jest.restoreAllMocks();
    await settle();
    FakeSocket.opened[0].onopen?.();
    expect(listener.onCatchUp).toHaveBeenLastCalledWith(1000);

    jest.useFakeTimers();
    FakeSocket.opened[0].onclose?.();
    await jest.advanceTimersByTimeAsync(1000);
    jest.useRealTimers();
    await settle();
    expect(FakeSocket.opened).toHaveLength(2);
    FakeSocket.opened[1].onopen?.();
    expect(listener.onCatchUp).toHaveBeenLastCalledWith(Number.POSITIVE_INFINITY);
  });

  it('shares one socket per topic and closes it when the last listener stops', async () => {
    const first = subscribeToTopic('apartment:b', handlers());
    const second = subscribeToTopic('apartment:b', handlers());
    await settle();
    expect(FakeSocket.opened).toHaveLength(1);
    first();
    expect(FakeSocket.opened[0].closed).toBe(false);
    second();
    expect(FakeSocket.opened[0].closed).toBe(true);
  });
});

describe('changeKindsOf', () => {
  it('reads the kinds of an event, and null for anything else', () => {
    expect(changeKindsOf(JSON.stringify({ type: 'changes', kinds: ['member'] }))).toEqual([
      'member',
    ]);
    expect(changeKindsOf('not json')).toEqual([null]);
    expect(changeKindsOf(JSON.stringify({ kinds: [] }))).toEqual([null]);
  });
});
