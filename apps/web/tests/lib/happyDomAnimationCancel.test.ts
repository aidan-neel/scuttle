import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, expect, test } from "bun:test";

beforeAll(() => GlobalRegistrator.register());

afterAll(() => GlobalRegistrator.unregister());

test("canceling a running animation rejects finished without an unhandled rejection", async () => {
  const node = document.createElement("div");
  document.body.append(node);
  const animation = node.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 5000 });
  const outcome = animation.finished.then(
    () => "finished",
    (error: unknown) => error,
  );

  animation.cancel();
  await new Promise((resolve) => setTimeout(resolve, 10));

  expect(await outcome).toMatchObject({ name: "AbortError" });
});
