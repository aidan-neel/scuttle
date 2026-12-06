import { Animation } from "happy-dom";

// The Web Animations spec marks the finished promise handled when cancel() rejects it; happy-dom
// doesn't, so Motion stopping an animation a finished test file left behind fails whichever test
// drives the next frame with an unhandled AbortError.
const cancel = Animation.prototype.cancel;
Animation.prototype.cancel = function (this: Animation) {
  this.finished.catch(() => undefined);
  cancel.call(this);
};
