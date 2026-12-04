import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, mock, test } from "bun:test";
import type { AgentIssue } from "@scuttle/contracts";
import { AgentId, AgentIssueId } from "@scuttle/shared/ids";
import { act } from "react";
import type { Root } from "react-dom/client";
import { descriptionDrafts, startDraft } from "../../../src/components/issues/issueDrafts.ts";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";

type ClientModule = typeof import("react-dom/client");
type DescriptionModule = typeof import("../../../src/components/issues/IssueDescription.tsx");

const ISSUE: AgentIssue = {
  id: AgentIssueId.make("issue-paste"),
  agentId: AgentId.make("agent-paste"),
  key: "PST-1",
  title: "Paste target",
  description: "Steps to reproduce",
  state: "todo",
  priority: "normal",
  assignee: { kind: "unassigned" },
  createdBy: "user",
  labels: [],
  createdAt: "2026-12-01T00:00:00.000Z",
  updatedAt: "2026-12-01T00:00:00.000Z",
};

let client: ClientModule;
let description: DescriptionModule;
let root: Root | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  description = await import("../../../src/components/issues/IssueDescription.tsx");
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  descriptionDrafts.delete(ISSUE.id);
  document.body.innerHTML = "";
});

afterAll(async () => {
  resetRenderModeCache();
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const renderEditing = async () => {
  const onPasteImages = mock((_files: ReadonlyArray<File>) => undefined);
  descriptionDrafts.set(ISSUE.id, startDraft(ISSUE.description));
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <description.IssueDescription
        issue={ISSUE}
        ownerName="Sivi"
        onSave={async () => true}
        onPasteImages={onPasteImages}
      />,
    );
  });
  const textarea = document.querySelector("textarea");
  if (!textarea) throw new Error("The description editor did not open.");
  return { textarea, onPasteImages };
};

const paste = async (target: HTMLTextAreaElement, fill: (data: DataTransfer) => void) => {
  const clipboardData = new DataTransfer();
  fill(clipboardData);
  const event = new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
};

describe("IssueDescription paste", () => {
  test("hands a pasted PNG to the image attacher and cancels the native paste", async () => {
    const { textarea, onPasteImages } = await renderEditing();
    const png = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });

    const event = await paste(textarea, (data) => data.items.add(png));

    expect(event.defaultPrevented).toBe(true);
    expect(onPasteImages).toHaveBeenCalledTimes(1);
    expect(onPasteImages.mock.calls[0]?.[0].map((file) => file.name)).toEqual(["shot.png"]);
    expect(textarea.value).toBe(ISSUE.description);
  });

  test("leaves a plain text paste to the browser without attaching anything", async () => {
    const { textarea, onPasteImages } = await renderEditing();

    const event = await paste(textarea, (data) => data.setData("text/plain", "more detail"));

    expect(event.defaultPrevented).toBe(false);
    expect(onPasteImages).not.toHaveBeenCalled();
  });
});
