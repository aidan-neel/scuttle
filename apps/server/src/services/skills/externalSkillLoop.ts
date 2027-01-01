import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

const INITIAL_DELAY = Duration.minutes(2);
// The shortest interval a skill can ask for is an hour, so a finer tick would only wake the disk.
const TICK = Duration.minutes(30);

/** Runs `checkDue` for as long as the surrounding scope lives. */
export const startExternalSkillLoop = (checkDue: Effect.Effect<void>) =>
  Effect.sleep(INITIAL_DELAY).pipe(
    Effect.andThen(Effect.forever(checkDue.pipe(Effect.andThen(Effect.sleep(TICK))))),
    Effect.forkScoped,
  );
