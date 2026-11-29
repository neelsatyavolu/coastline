# Wanted levels, boxing in and PIT assist

Approved by the owner on 2026-11-29 ("go"). Single player only; shared drives
have no police or traffic.

## Intent

Wanted levels should feel different from each other, a bust should need the
police to surround the player, and the player should be able to PIT cars.

## Approaches

1. Repaint three catalog cars as police interceptors (chosen): the upgrade is
   visible. Costs frame time, so it is measured.
2. Keep the two police models and raise their figures: cheaper, nothing to see.

## Levels

| Level | Kinds | Cars | Top speed | Extras |
|---|---|---|---|---|
| 1 | cruiser | 3 | 200 km/h | |
| 2 | cruiser, SUV | 4 | 240 km/h | nudging |
| 3 | Emira | 4 | 290 km/h | roadblocks |
| 4 | 765LT | 5 | 330 km/h | spikes |
| 5 | Jesko | 6 | 450 km/h | helicopter |

Acceleration, braking and grip rise with the tier; reinforcements come sooner.
Besides crashes, 60 s of being chased raises a level. A car of an old tier is
replaced once nobody can see it. Until a tier's model has loaded, the tier
below is sent.

## Boxed in

A bust needs front, back, left and right all shut and the player under 4 m/s for
3 s. Front and back need a police car; a side is shut by a police car, a
barrier or a stopped vehicle (added in testing: a queue beside the player left no
room for a police car). Progress drains at twice the rate it fills, so a jostle does not reset
it and breaking out clears it. A four-sided marker shows what is shut. Cars take
the nearest free side, the front one brakes the player down, and ramming or
reversing breaks out. While they close in, traffic waits 45 m short of the spot
and what cannot be seen near it is cleared.

## PIT

- Any hit by a front corner on the rear quarter of a car going the same way,
  both over 40 km/h, with some sideways closing, spins that car. The player keeps
  control.
- Assist: when such a corner is close, a marker says "V: PIT". V steers into it
  for up to 3.2 s; braking or steering away cancels. While it steers, any touch
  on that car's back half counts.
- A PITted police car is out for about 4.5 s. Each PIT counts as one strike.
- Not for parked roadblock cars, trucks, buses or the rival.

## Left to the builder

Exact tuning figures, livery detail, marker styling.
