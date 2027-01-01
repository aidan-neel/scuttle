import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { Animation } from "happy-dom";

// The Web Animations spec marks the finished promise handled when cancel() rejects it; happy-dom
// doesn't, so Motion stopping an animation a finished test file left behind fails whichever test
// drives the next frame with an unhandled AbortError.
const cancel = Animation.prototype.cancel;
Animation.prototype.cancel = function (this: Animation) {
  this.finished.catch(() => undefined);
  cancel.call(this);
};

// React DOM binds queueMicrotask when it loads, and happy-dom's does nothing once its window closes,
// so a later test file's updates outside act() would never render.
const realQueueMicrotask = globalThis.queueMicrotask;
const register = GlobalRegistrator.register.bind(GlobalRegistrator);
GlobalRegistrator.register = (options) => {
  register(options);
  globalThis.queueMicrotask = realQueueMicrotask;
};
