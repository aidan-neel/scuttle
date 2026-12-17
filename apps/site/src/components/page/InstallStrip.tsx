import { Button } from "@base-ui/react/button";
import { useEffect, useState } from "react";

import { INSTALL_COMMANDS } from "@/lib/download";
import type { InstallTarget } from "@/lib/download";

type CopyState = "idle" | "copied" | "failed";

export const InstallStrip = ({ target }: { readonly target: InstallTarget }) => {
  const [copy, setCopy] = useState<CopyState>("idle");
  const { command, label } = INSTALL_COMMANDS[target];

  useEffect(() => {
    if (copy === "idle") return;
    const timer = window.setTimeout(() => setCopy("idle"), copy === "copied" ? 1600 : 4000);
    return () => window.clearTimeout(timer);
  }, [copy]);

  const copyCommand = async () => {
    try {
      await navigator.clipboard.writeText(command);
      setCopy("copied");
    } catch {
      setCopy("failed");
    }
  };

  return (
    <div>
      Run in {label}
      <div className="controls">
        <code>{command}</code>
        <Button
          type="button"
          className="button"
          onClick={copyCommand}
          aria-label="Copy install command"
        >
          {copy === "copied" ? "Copied" : "Copy"}
        </Button>
      </div>
      <p role="status">
        {copy === "copied" && <span className="sr-only">Copied the install command.</span>}
        {copy === "failed" && "Couldn’t copy. Select the command and copy it manually."}
      </p>
    </div>
  );
};
