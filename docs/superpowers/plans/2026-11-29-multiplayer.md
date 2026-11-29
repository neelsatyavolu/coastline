# Play with friends: implementation plan

**Spec:** `docs/superpowers/specs/2026-11-29-multiplayer-design.md`
**Execution:** native, in this session, on branch `overnight`; one review at the end.

## Global constraints

- Up to 4 players. Poses sent 20 times a second. Single-player behaves as before.
- No new sound; crashes reuse the existing `vehicleCrash` event.
- No deploy without the owner's yes. Local commits only.

## Review focus

1. A friend's tab is hidden or the connection drops: the car stops being solid, then disappears; reconnecting works.
2. Malformed, huge or rapid messages: dropped by the relay, never reach a game.
3. Two players start on the same spot: they are placed apart.
4. A fifth player: told the room is full, can still drive alone.
5. A friend in a car this browser cannot load: shown as the GT3, no crash.

## Tasks

- [ ] **1. Messages and seats** — `src/net/protocol.ts` (`parseClient(text)`, `parseServer(text)`, `Pose`, `freeSlot`, `allow` rate limiter, `validRoom`). Test `tests/netProtocol.test.ts`.
- [ ] **2. Where a friend's car is** — `src/net/remote.ts` (`createRemote()`: `push`, `step`, `knock`, `solid`, `visible`). Test `tests/netRemote.test.ts`.
- [ ] **3. Contact between two players** — `src/net/contact.ts` (`bump(own, car, theirs, other)`), `src/net/join.ts` (`joinSpot`). Test `tests/netContact.test.ts`.
- [ ] **4. Relay** — `worker/index.ts`, `worker/tsconfig.json`, `wrangler.jsonc`, `/room` proxy in `vite.config.ts`. Check: `scripts/dev/room-check.mjs` against `wrangler dev` (welcome, relay, junk dropped, fifth refused, leave).
- [ ] **5. In the game** — `src/net/session.ts`, `src/net/client.ts`, `src/net/carView.ts`, `src/net/feature.ts`, `src/net/panel.ts`; feature list without traffic, police, race and traps in a room; `T` key; map marker; menu buttons.
- [ ] **6. Two browsers** — drive, see each other, ram, jump, leave, rejoin; console clean; muted. Look at the new menu pieces at 1440, 1000 and phone width.
- [ ] **7. Review and finish** — full tests, build, code review of the diff, README note, commit.
