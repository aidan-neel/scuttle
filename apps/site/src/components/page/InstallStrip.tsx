import { Check, Copy } from "@mynaui/icons-react";
import { useEffect, useState } from "react";

import { INSTALL_COMMANDS, INSTALL_TARGETS } from "@/lib/download";
import type { InstallTarget } from "@/lib/download";

type CopyState = "idle" | "copied" | "failed";

const COPY_STATUS: Record<CopyState, string> = {
  copied: "Copied the install command.",
  failed: "Couldn't copy. Select the command and copy it.",
  idle: "",
};

export const InstallStrip = ({ initial }: { readonly initial: InstallTarget }) => {
  const [target, setTarget] = useState<InstallTarget>(initial);
  const [copy, setCopy] = useState<CopyState>("idle");
  const { command, prompt } = INSTALL_COMMANDS[target];

  useEffect(() => {
    if (copy === "idle") return;
    const timer = window.setTimeout(() => setCopy("idle"), copy === "copied" ? 1600 : 4000);
    return () => window.clearTimeout(timer);
  }, [copy]);

  const copyCommand = () => {
    navigator.clipboard.writeText(command).then(
      () => setCopy("copied"),
      () => setCopy("failed"),
    );
  };

  return (
    <div className="site-install">
      <div className="install-line">
        <code className="install-code glyphs">
          <span aria-hidden="true" className="install-prompt">
            {prompt}
          </span>
          {command}
        </code>
        <button
          type="button"
          onClick={copyCommand}
          aria-label={`Copy the ${INSTALL_COMMANDS[target].label} install command`}
          className="install-copy focus-ring"
        >
          {copy === "copied" ? (
            <Check className="size-3.5 text-success" />
          ) : (
            <Copy className="size-3.5" />
          )}
        </button>
      </div>
      <div role="group" aria-label="Install for" className="install-targets">
        {INSTALL_TARGETS.map((option) => (
          <button
            key={option}
            type="button"
            aria-pressed={option === target}
            onClick={() => setTarget(option)}
            className="install-target focus-ring"
          >
            {INSTALL_COMMANDS[option].label}
          </button>
        ))}
      </div>
      <p aria-live="polite" className={`install-status ${copy === "failed" ? "text-danger" : ""}`}>
        {COPY_STATUS[copy]}
      </p>
    </div>
  );
};
