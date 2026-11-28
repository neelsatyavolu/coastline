/**
 * Who has the wheel, frame by frame. Something a feature reports during one
 * frame arrives in the next, so the first frame after the player takes over
 * still counts as the car's: what it brings was the autopilot's doing.
 */
export interface Wheel {
  /** Nothing that happened in this frame is the player's. */
  readonly selfDriving: boolean;
  /** The player has just taken over. */
  readonly tookOver: boolean;
}

export interface WheelWatch {
  /** Once a frame of play, with whether the car drives itself now. */
  frame(auto: boolean): Wheel;
}

export function createWheelWatch(): WheelWatch {
  let before = true;
  return {
    frame(auto) {
      const wheel = { selfDriving: auto || before, tookOver: before && !auto };
      before = auto;
      return wheel;
    },
  };
}
