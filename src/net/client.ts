/** The connection to the relay: reconnects by itself and measures the delay. */
import { parseServer, ROOM_FULL, type ClientMessage, type ServerMessage } from './protocol';
import { newRoom } from './room';

export type Status = 'connecting' | 'online' | 'full' | 'offline';

const PING_EVERY = 2000;
const LONGEST_WAIT = 10_000;

export interface Client {
  readonly status: Status;
  /** Round trip to the relay, milliseconds. */
  readonly rtt: number;
  send(message: ClientMessage): void;
}

export function createClient(
  room: string, on: { message(m: ServerMessage): void; status(s: Status): void },
): Client {
  let socket: WebSocket | null = null;
  let status: Status = 'connecting';
  let rtt = 0;
  let pinged = 0;
  let wait = 1000;
  // Tells the relay this is the same page coming back, so it frees the old seat.
  const player = newRoom();

  const become = (next: Status): void => {
    status = next;
    on.status(next);
  };

  const connect = (): void => {
    const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
    const next = new WebSocket(`${scheme}://${location.host}/room/${room}?player=${player}`);
    socket = next;
    next.addEventListener('message', ({ data }) => {
      if (data === 'pong') {
        rtt = Math.min(5000, performance.now() - pinged);
        return;
      }
      const message = typeof data === 'string' ? parseServer(data) : null;
      if (!message) return;
      // A seat, not just an open socket: a full room opens and closes at once.
      if (message.t === 'welcome') {
        wait = 1000;
        become('online');
      }
      on.message(message);
    });
    next.addEventListener('close', ({ code }) => {
      const full = code === ROOM_FULL;
      become(full ? 'full' : 'offline');
      // A seat may come free, so a full room is tried again too, less often.
      setTimeout(connect, full ? LONGEST_WAIT : wait);
      wait = Math.min(LONGEST_WAIT, wait * 2);
    });
  };

  setInterval(() => {
    if (socket?.readyState !== WebSocket.OPEN) return;
    pinged = performance.now();
    socket.send('ping');
  }, PING_EVERY);
  connect();

  return {
    get status() { return status; },
    get rtt() { return rtt; },
    send(message) {
      if (status === 'online' && socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
  };
}
