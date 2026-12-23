import { Tooltip } from "@base-ui/react/tooltip";
import { Check, Copy } from "@mynaui/icons-react";
import { useEffect, useState } from "react";

import { Swap } from "@/components/Swap";
import type { InstallCommand } from "@/lib/download";

type CopyState = "idle" | "copied" | "blocked";

const COPIED_MS = 1800;

export function CopyCommand({ install }: { readonly install: InstallCommand }) {
  const [state, setState] = useState<CopyState>("idle");

  useEffect(() => {
    if (state !== "copied") return;
    const timer = window.setTimeout(() => setState("idle"), COPIED_MS);
    return () => window.clearTimeout(timer);
  }, [state]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(install.command);
      setState("copied");
    } catch {
      setState("blocked");
    }
  };

  return (
    <>
      <Tooltip.Root disabled={state === "blocked"}>
        <Tooltip.Trigger className="copy" delay={150} closeOnClick={false} onClick={copy}>
          <Swap
            shown={state === "copied" ? "copied" : "copy"}
            faces={{
              copy: (
                <>
                  <Copy size={17} stroke="1.7" aria-hidden />
                  Copy install command
                </>
              ),
              copied: (
                <>
                  <Check size={17} stroke="1.7" aria-hidden />
                  Copied
                </>
              ),
            }}
          />
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Positioner className="floating" side="bottom" align="end" sideOffset={8}>
            <Tooltip.Popup className="command">
              <code>{install.command}</code>
            </Tooltip.Popup>
          </Tooltip.Positioner>
        </Tooltip.Portal>
      </Tooltip.Root>
      <p role="status" className={state === "blocked" ? "blocked" : "sr-only"}>
        {state === "copied" && "Copied the install command."}
        {state === "blocked" && (
          <>
            Your browser blocked the copy. Run this in {install.shell}:{" "}
            <code>{install.command}</code>
          </>
        )}
      </p>
    </>
  );
}
