import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, expect, mock, spyOn, test } from "bun:test";

const FAR_PAST_THE_SPRING_MS = 5_000;

type RailDockModule = typeof import("../../../../src/components/thread/crew/railDock.ts");
type MotionModule = typeof import("motion/react");

let railDock: RailDockModule;
let motion: MotionModule;
let now = 0;

beforeAll(async () => {
  GlobalRegistrator.register();
  railDock = await import("../../../../src/components/thread/crew/railDock.ts");
  motion = await import("motion/react");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

beforeEach(() => {
  now = 1_000;
  spyOn(performance, "now").mockImplementation(() => now);
});

afterEach(() => mock.restore());

const nextTask = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

test("a rail closed just as its opening slide ends does not come back open", async () => {
  const content = document.createElement("section");
  document.createElement("div").append(content);
  const shown = motion.motionValue(0);
  const slide = new railDock.RailSlide(shown);
  slide.start(content, { open: true, docked: 0 });
  await nextTask();

  now += FAR_PAST_THE_SPRING_MS;
  slide.start(content, { open: false, docked: 0 });
  await nextTask();

  expect(slide.active).toBe(true);
  slide.stop(content);
});
