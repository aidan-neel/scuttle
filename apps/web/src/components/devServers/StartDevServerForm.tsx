import { useState } from "react";
import { getDevServerApi } from "./devServerClient.ts";
import type { DevServerScope } from "./devServerState.ts";
import { dispatchDevServerEvent } from "./devServerStore.ts";
import { FormField, ServiceForm } from "./ServiceForm.tsx";
import { usePendingAction } from "./usePendingAction.ts";

export function StartDevServerForm({
  scope,
  onDone,
}: {
  readonly scope: DevServerScope;
  readonly onDone: () => void;
}) {
  const [command, setCommand] = useState("");
  const [folder, setFolder] = useState(scope.cwd);
  const [name, setName] = useState("");
  const { busy, error, run } = usePendingAction();

  const start = () =>
    run("Couldn’t start the dev server.", async () => {
      const api = await getDevServerApi();
      const trimmedName = name.trim();
      const { server } = await api.startDevServer({
        command: command.trim(),
        cwd: folder.trim(),
        projectId: scope.projectId,
        ...(scope.threadId === undefined ? {} : { threadId: scope.threadId }),
        ...(trimmedName === "" ? {} : { name: trimmedName }),
      });
      dispatchDevServerEvent({ kind: "devServer.updated", server });
      onDone();
    });

  return (
    <ServiceForm
      label="Start dev server"
      submitLabel="Start"
      busy={busy}
      error={error}
      onSubmit={() => void start()}
      onCancel={onDone}
    >
      <FormField
        label="Command"
        autoFocus
        required
        placeholder="bun run dev"
        value={command}
        onValueChange={setCommand}
        className="font-mono"
      />
      <FormField
        label="Folder"
        required
        title={folder}
        value={folder}
        onValueChange={setFolder}
        className="font-mono"
      />
      <FormField label="Name" placeholder="Optional" value={name} onValueChange={setName} />
    </ServiceForm>
  );
}
