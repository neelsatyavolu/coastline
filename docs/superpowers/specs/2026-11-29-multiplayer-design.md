# Play with friends

Approved by the owner on 2026-11-29 ("go").

## Intent

Send a friend one link, drive on the same road together, crash into each other.

## Goals

- "Play with friends" on the start screen makes a link and copies it. Opening it joins.
- Up to 4 players, each in their own car and paint, with a "Player N" tag and a map marker.
- The link carries the creator's time of day and weather.
- Cars start near each other; `T` jumps to a friend.
- Cars hit each other, with sound, camera jolt and damage as for any other crash.

## Not in this version

- Traffic, police, races and speed traps in a shared drive: each browser would
  simulate its own, so players would see different cars.
- Accounts, typed names, chat, scores between players, friends' engine sound.
- Any change to single-player.

## Approaches

| Approach | Trade-off |
|---|---|
| **Relay in a Cloudflare Durable Object (chosen)** | Works on any network, same deployment, free tier. Positions take one extra hop |
| Browser to browser (WebRTC) | Shorter path, but needs a signalling server anyway and fails on some networks |
| Third-party realtime service | No server code, but another account, key and limit |

## How it works

- Each browser simulates only its own car and sends its pose 20 times a second.
- Other cars are shown where they should be now: the last pose carried forward by
  its speed and the measured delay, with corrections eased in.
- On contact each browser moves its own car. The one that saw the hit also tells
  the other, which applies it only if it did not see the hit itself.
- A player on the start screen, paused, self-driving or silent is not solid.
- The relay checks every message's size, rate and shape and holds no history.
