import { afterEach, expect, mock, spyOn, test } from "bun:test";
import { PENDING_PROJECT_ID } from "../../src/components/thread/pendingThread.ts";
import { createWorkspaceController } from "../../src/lib/workspaceController.ts";

afterEach(() => mock.restore());

test("a thread still being created does not request branches for its placeholder project", async () => {
  const request = spyOn(globalThis, "fetch").mockRejectedValue(new Error("unexpected request"));
  const { actions } = createWorkspaceController({ kind: "local" });

  expect(await actions.loadBranches(PENDING_PROJECT_ID)).toEqual([]);
  expect(request).not.toHaveBeenCalled();
});
