import { act } from "react";
import { useSideChat } from "../../src/components/captains/integration/useSideChat.ts";
import { WorkspaceBoundary } from "../../src/lib/workspace.tsx";
import type { WorkspaceController } from "../../src/lib/workspaceController.ts";
import { makeThread } from "./workspaceFixtures.ts";

const captain = makeThread("captain");

function SideChat({ chatId }: { chatId: string }) {
  const messages = useSideChat({
    thread: captain,
    pane: "top",
    tab: { kind: "side-chat", chatId },
    onSendToThread: async () => undefined,
  })?.messages;
  return messages?.kind === "ready"
    ? messages.value.map((message) => message.text).join(" ")
    : messages?.kind;
}

export async function mountSideChat(controller: WorkspaceController, chatId: string) {
  const { createRoot } = await import("react-dom/client");
  const host = document.createElement("div");
  const root = createRoot(host);
  await act(async () => {
    root.render(
      <WorkspaceBoundary controller={controller}>
        <SideChat chatId={chatId} />
      </WorkspaceBoundary>,
    );
  });
  return { host, unmount: () => act(async () => root.unmount()) };
}
