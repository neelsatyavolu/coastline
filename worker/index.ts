/**
 * The relay for shared drives. One Durable Object per room passes each player's
 * messages to the others. It stores nothing: a seat and the player's car live
 * with the socket, so the object can sleep between messages. Every other path is
 * served from the built site.
 */
import { DurableObject } from 'cloudflare:workers';
import {
  allow, freeSlot, newBudget, parseClient, ROOM_FULL, validRoom,
  type Budget, type Hello, type ServerMessage,
} from '../src/net/protocol';

interface Env {
  readonly ROOMS: DurableObjectNamespace<Room>;
  readonly ASSETS: Fetcher;
}

interface Seat {
  readonly slot: number;
  readonly hello: Hello | null;
  /** When it sat down, milliseconds. */
  readonly since: number;
  /** The page holding it, the same across reconnects. */
  readonly player: string;
  /** The seat has been given up and the others told; the socket may still be closing. */
  readonly gone?: boolean;
}

/** A socket silent this long (players ping every few seconds) has lost its seat. */
const LOST_AFTER = 90_000;
const SITE = 'coastline.n3el.dev';

const seatOf = (socket: WebSocket): Seat => socket.deserializeAttachment() as Seat;

export class Room extends DurableObject<Env> {
  private readonly budgets = new WeakMap<WebSocket, Budget>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // Answered without waking the object.
    ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
  }

  override async fetch(request: Request): Promise<Response> {
    const [client, server] = Object.values(new WebSocketPair()) as [WebSocket, WebSocket];
    // Cut short: it is kept with the socket, which holds little.
    const player = (new URL(request.url).searchParams.get('player') ?? '').slice(0, 16);
    // A page that lost its connection comes back before its old socket is noticed.
    for (const old of this.seated()) {
      if (player && seatOf(old).player === player) this.evict(old, 'Reconnected');
    }
    const seated = this.seated();
    const slot = freeSlot(seated.map((socket) => seatOf(socket).slot));
    if (slot === null) {
      server.accept();
      server.close(ROOM_FULL, 'Room full');
      return new Response(null, { status: 101, webSocket: client });
    }
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment({ slot, hello: null, since: Date.now(), player } satisfies Seat);
    this.send(server, { t: 'welcome', you: slot, peers: seated.map((s) => ({ slot: seatOf(s).slot, hello: seatOf(s).hello })) });
    for (const other of seated) this.send(other, { t: 'join', from: slot });
    return new Response(null, { status: 101, webSocket: client });
  }

  override async webSocketMessage(socket: WebSocket, data: string | ArrayBuffer): Promise<void> {
    if (typeof data !== 'string') return;
    const { ok, budget } = allow(this.budgets.get(socket) ?? newBudget(Date.now()), Date.now());
    this.budgets.set(socket, budget);
    if (!ok) return;
    const message = parseClient(data);
    if (!message) return;
    const seat = seatOf(socket);
    if (seat.gone) return;
    if (message.t === 'hello') socket.serializeAttachment({ ...seat, hello: message } satisfies Seat);
    for (const other of this.seated()) {
      if (other === socket || (message.t === 'hit' && seatOf(other).slot !== message.to)) continue;
      this.send(other, { ...message, from: seat.slot });
    }
  }

  override async webSocketClose(socket: WebSocket): Promise<void> {
    this.left(socket);
  }

  override async webSocketError(socket: WebSocket, error: unknown): Promise<void> {
    console.warn('A player\'s connection failed.', error);
    this.left(socket);
  }

  /** The open sockets that still hold a seat; lost ones are closed on the way. */
  private seated(): WebSocket[] {
    return this.ctx.getWebSockets().filter((socket) => {
      if (socket.readyState !== WebSocket.READY_STATE_OPEN || seatOf(socket).gone) return false;
      const heard = this.ctx.getWebSocketAutoResponseTimestamp(socket)?.getTime() ?? seatOf(socket).since;
      if (Date.now() - heard < LOST_AFTER) return true;
      this.evict(socket, 'Silent too long');
      return false;
    });
  }

  private evict(socket: WebSocket, reason: string): void {
    this.left(socket);
    socket.close(1001, reason);
  }

  /** Gives up a socket's seat, once: someone new may hold it by the time the socket closes. */
  private left(socket: WebSocket): void {
    const seat = seatOf(socket);
    if (seat.gone) return;
    socket.serializeAttachment({ ...seat, gone: true } satisfies Seat);
    for (const other of this.ctx.getWebSockets()) {
      if (other !== socket && other.readyState === WebSocket.READY_STATE_OPEN && !seatOf(other).gone) {
        this.send(other, { t: 'leave', from: seat.slot });
      }
    }
  }

  private send(socket: WebSocket, message: ServerMessage): void {
    try {
      socket.send(JSON.stringify(message));
    } catch (error) {
      // It closed between the check and the send; its close event follows.
      console.warn('A message could not be delivered.', error);
    }
  }
}

/** Pages on this site, or on this machine while developing. */
const welcomed = (origin: string | null, host: string): boolean => {
  if (!origin || !URL.canParse(origin)) return false;
  const { hostname } = new URL(origin);
  return hostname === host || hostname === SITE || hostname === 'localhost' || hostname === '127.0.0.1';
};

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const room = /^\/room\/([^/]+)$/.exec(url.pathname)?.[1];
    if (room === undefined) return env.ASSETS.fetch(request);
    if (!validRoom(room)) return new Response('No such room', { status: 404 });
    if (request.headers.get('Upgrade') !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
    if (!welcomed(request.headers.get('Origin'), url.hostname)) return new Response('Forbidden', { status: 403 });
    return env.ROOMS.get(env.ROOMS.idFromName(room)).fetch(request);
  },
};
