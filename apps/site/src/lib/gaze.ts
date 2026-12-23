const CENTER = 60;
const FACE_RADIUS = 42;
const HALF_GAP = 0.29;
const EYE_RADIUS = 4.5;
const REACH_PX = 320;
const FARTHEST_LOOK = 0.42;

/** Where a face points: 0 is straight ahead, 1 is side-on to the right or down. */
export interface Gaze {
  readonly x: number;
  readonly y: number;
}

/** How far a face may turn sideways, so a half-hidden one never loses an eye behind the window. */
export interface TurnLimits {
  readonly left: number;
  readonly right: number;
}

export interface EyeShape {
  readonly width: number;
  readonly height: number;
}

export interface EyeRect extends Gaze, EyeShape {
  readonly rx: number;
}

/** Both eyes on the 120-unit mark grid, turned as if they sat on a ball facing `gaze`. */
export function eyesFacing(gaze: Gaze, shape: EyeShape, openness = 1): readonly EyeRect[] {
  const yaw = Math.asin(gaze.x);
  const pitch = -Math.asin(gaze.y);

  return [-HALF_GAP, HALF_GAP].map((side) => {
    const depth = Math.sqrt(1 - side * side);
    const across = side * Math.cos(yaw) + depth * Math.sin(yaw);
    const towards = -side * Math.sin(yaw) + depth * Math.cos(yaw);
    const down = -towards * Math.sin(pitch);

    const near = Math.min(1, Math.max(0, towards * Math.cos(pitch)));
    const scale = 0.45 + 0.55 * near;
    const width = shape.width * scale * (0.7 + 0.3 * near);
    const height = Math.max(1, shape.height * scale * openness);

    return {
      x: CENTER + across * FACE_RADIUS - width / 2,
      y: CENTER + down * FACE_RADIUS - height / 2,
      width,
      height,
      rx: Math.min(EYE_RADIUS, width / 2, height / 2),
    };
  });
}

const ANYWHERE: TurnLimits = { left: -FARTHEST_LOOK, right: FARTHEST_LOOK };

/** Turns towards an offset in pixels, easing off so a far pointer never turns the face side-on. */
export function gazeTowards(offset: Gaze, limits: TurnLimits = ANYWHERE): Gaze {
  const distance = Math.hypot(offset.x, offset.y);
  const turn = distance === 0 ? 0 : (FARTHEST_LOOK * Math.tanh(distance / REACH_PX)) / distance;
  return {
    x: Math.min(limits.right, Math.max(limits.left, offset.x * turn)),
    y: offset.y * turn,
  };
}
