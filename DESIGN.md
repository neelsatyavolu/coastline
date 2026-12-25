# Coastline design system

The interface borrows from the road itself: California highway signage, postmile
markers and the painted centre line. It sits on top of a moving picture, so it
stays at the edges, carries its own contrast and never competes with the view.

## Principles

- The scenery is the hero. Nothing opaque covers the middle of the screen while driving.
- Speed, gear and revs are readable in a glance. Everything else fades away.
- Every shape comes from the road: dashes, signs, markers.
- Sentence case. Plain verbs. No decorative labels.

## Colour

| Token | Value | Use |
|---|---|---|
| `--sea` | `#071318` | Scrims and panels, at 55 to 92% opacity |
| `--fog` | `#F1F4F0` | Primary text, sign borders |
| `--haze` | `#A9BBC0` | Secondary text |
| `--line` | `#FFB22E` | Revs, progress, focus ring: the centre-line yellow |
| `--redline` | `#FF4A32` | Top of the rev range, errors |
| `--sign` | `#0F5E49` | Guide-sign green: the primary action and selected choices |

## Type

One family, **Barlow Semi Condensed** (self-hosted), drawn from California road
signs and number plates.

| Role | Size / weight |
|---|---|
| Title | clamp(56px, 9vw, 112px) / 600, tight leading |
| Speed | clamp(64px, 8vw, 112px) / 600 italic, tabular |
| Gear | 44px / 600 |
| Body | 18px / 400, line height 1.45 |
| Controls and small print | 15px / 500 |

## Shape and space

- Spacing steps: 4, 8, 12, 16, 24, 40, 64.
- Signs have a 6px radius and a 2px inset white border, like a real guide sign.
- The postmile marker is a white upright plate with a 4px radius.
- No shadows on panels. Text over the scene gets a soft dark text shadow.
- The rev counter is a row of slanted dashes that fill like a centre line passing.

## Layout

```
+------------------------------------------------------+
|                                      Chase   Esc menu|
|                                                      |
|                      (the road)                      |
|                                                      |
| +---+                              / / / / / / / / / |
| |mi |                                       214 mph  |
| |2.4|                                        [ 4 ]   |
+------------------------------------------------------+
```

The road strip stands above the postmile: a `--sea` panel at 55% with the road
ahead drawn straight, the centre line in `--line`, traffic in `--fog` (oncoming
in `--haze`), police in `--redline`, a rival as a `--line` block rimmed in
`--fog` and the player a `--line` arrowhead.

On a touch screen the patrol has thumb controls: a steering slide at the bottom left, pedals at
the bottom right and a short row of buttons above the slide, all `--sea` at 55% with a `--fog`
rim, `--sign` while held. The map moves to the top left and the speed between the thumbs.

Cockpit and bonnet views hang a 4:1 rear-view mirror at the top centre, in a 3px
`--sea` rim with a 6px radius. On narrow windows the bend warning and the camera
message move down to clear it. The mirror and the strip step back with the dials
while paused.

Start screen: one left-aligned column over the live drive, darkened only on the
left. Pause: a single column sheet from the left edge, the scene still visible.

## Motion

One moment: the start column fades out as the camera swings in behind the car.
The camera name fades after two seconds. `prefers-reduced-motion` removes both.
