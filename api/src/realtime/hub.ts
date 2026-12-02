import { DurableObject } from 'cloudflare:workers';

/** What a member's socket knows about itself; survives hibernation. */
type Attachment = { userId: string };

/**
 * One per apartment. Holds its members' WebSockets with hibernation, so idle
 * connections cost nothing, and broadcasts change events. An event carries
 * only the kind of record that changed, never ids, amounts or names (SRS 7).
 */
export class ApartmentHub extends DurableObject<Env> {
  async fetch(request: Request): Promise<Response> {
    const userId = request.headers.get('x-flatmate-user');
    if (request.headers.get('Upgrade') !== 'websocket' || !userId) {
      return new Response(null, { status: 426 });
    }
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server, [userId]);
    server.serializeAttachment({ userId } satisfies Attachment);
    return new Response(null, { status: 101, webSocket: client });
  }

  /** Sends change kinds to every member, or only to the given users. */
  broadcast(kinds: readonly string[], userIds?: readonly string[]): number {
    const message = JSON.stringify({ type: 'changes', kinds });
    const sockets = userIds
      ? userIds.flatMap((userId) => this.ctx.getWebSockets(userId))
      : this.ctx.getWebSockets();
    for (const socket of sockets) {
      try {
        socket.send(message);
      } catch {
        // A socket closing mid-send is not an error for the sender; the client reconnects.
      }
    }
    return sockets.length;
  }

  /** Disconnects someone who left or was removed, so they stop getting events. */
  disconnect(userId: string): void {
    for (const socket of this.ctx.getWebSockets(userId)) socket.close(4001, 'left');
  }

  async webSocketMessage(socket: WebSocket, message: string | ArrayBuffer): Promise<void> {
    // Clients only send keep-alive pings.
    if (message === 'ping') socket.send('pong');
  }

  async webSocketClose(socket: WebSocket, code: number): Promise<void> {
    socket.close(code === 1005 ? 1000 : code, 'closing');
  }
}
