import { X as XIcon } from "@mynaui/icons-react";
import type { DeviceTextSize, DeviceToggle } from "@scuttle/contracts";
import { type ReactNode, useState } from "react";
import { TextField } from "@/components/settings/primitives.tsx";
import { Button } from "@/components/ui/Button.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { SegmentedControl } from "@/components/ui/SegmentedControl.tsx";
import { Switch } from "@/components/ui/Switch.tsx";
import { cn } from "@/lib/utils";
import {
  type Built,
  buildAppAction,
  buildLocation,
  buildOpenUrl,
  buildPush,
  LOCATION_PRESETS,
} from "./toolsDrawerModel.ts";
import type { DeviceActions } from "./useDeviceDetail.ts";

const TEXT_SIZES: ReadonlyArray<{ readonly value: DeviceTextSize; readonly label: string }> = [
  { value: "small", label: "Small" },
  { value: "default", label: "Default" },
  { value: "large", label: "Large" },
  { value: "extra-large", label: "XL" },
];

const TOGGLES: ReadonlyArray<{ readonly setting: DeviceToggle; readonly label: string }> = [
  { setting: "reduceMotion", label: "Reduce Motion" },
  { setting: "increaseContrast", label: "Increase Contrast" },
  { setting: "reduceTransparency", label: "Reduce Transparency" },
  { setting: "showBorders", label: "Show Borders" },
  { setting: "voiceOver", label: "VoiceOver" },
];

const FIELD = "w-full sm:w-full";

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section className="space-y-2 border-b border-line px-3.5 py-3 last:border-b-0">
      <h3 className="text-meta font-medium text-fg-muted">{title}</h3>
      {children}
    </section>
  );
}

function ToggleRow({
  label,
  checked,
  disabled,
  onChange,
}: {
  readonly label: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex h-7 items-center justify-between gap-3">
      <span className="text-label text-fg-secondary">{label}</span>
      <Switch checked={checked} disabled={disabled} aria-label={label} onCheckedChange={onChange} />
    </div>
  );
}

interface SimulatorToolsDrawerProps {
  readonly actions: DeviceActions;
  readonly showAx: boolean;
  readonly onShowAxChange: (show: boolean) => void;
  readonly onClose: () => void;
  readonly className?: string;
}

export function SimulatorToolsDrawer({
  actions,
  showAx,
  onShowAxChange,
  onClose,
  className,
}: SimulatorToolsDrawerProps) {
  const { detail, feedback, busy } = actions;
  const [latitude, setLatitude] = useState("");
  const [longitude, setLongitude] = useState("");
  const [link, setLink] = useState("");
  const [appId, setAppId] = useState("");
  const [pushTitle, setPushTitle] = useState("");
  const [pushBody, setPushBody] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const foreground = detail?.foregroundApp ?? null;
  const targetApp = appId.trim() === "" && foreground !== null ? foreground.id : appId;

  const run = (built: Built) => {
    if (built.kind === "invalid") {
      setProblem(built.message);
      return;
    }
    setProblem(null);
    void actions.act(built.input, built.done);
  };

  const message =
    problem ?? (feedback.kind === "failed" || feedback.kind === "done" ? feedback.message : null);
  const tone = problem !== null || feedback.kind === "failed" ? "text-danger" : "text-success";

  return (
    <aside
      aria-label="Simulator tools"
      className={cn("flex min-h-0 flex-col border-l border-line bg-panel", className)}
    >
      <header className="flex h-10 shrink-0 items-center justify-between border-b border-line pr-1.5 pl-3.5">
        <h2 className="text-label font-medium text-fg">Tools</h2>
        <Button variant="ghost" size="icon-sm" aria-label="Close tools" onClick={onClose}>
          <Icon icon={XIcon} />
        </Button>
      </header>
      <p
        role="status"
        className={cn(
          "min-h-0 shrink-0 px-3.5 text-meta",
          message === null ? "hidden" : `py-2 ${tone}`,
        )}
      >
        {message}
      </p>
      <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto">
        <Section title="Foreground app">
          <p className="truncate font-mono text-label text-fg" data-foreground-app="">
            {foreground === null ? "Home screen" : foreground.id}
          </p>
        </Section>
        <Section title="Appearance">
          <SegmentedControl
            label="Appearance"
            value={detail?.appearance ?? "light"}
            disabled={busy || detail === null}
            options={[
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
            onValueChange={(value) =>
              void actions.act(
                { type: "setAppearance", value },
                `Appearance set to ${value === "dark" ? "Dark" : "Light"}.`,
              )
            }
          />
        </Section>
        <Section title="Text size">
          <SegmentedControl
            label="Text size"
            value={detail?.textSize ?? "default"}
            disabled={busy || detail === null}
            options={TEXT_SIZES}
            onValueChange={(value) =>
              void actions.act({ type: "setTextSize", value }, "Text size updated.")
            }
          />
        </Section>
        <Section title="Accessibility">
          {TOGGLES.map(({ setting, label }) => (
            <ToggleRow
              key={setting}
              label={label}
              checked={detail?.toggles[setting] === true}
              disabled={busy || detail === null}
              onChange={(value) =>
                void actions.act(
                  { type: "setToggle", setting, value },
                  `${label} turned ${value ? "on" : "off"}.`,
                )
              }
            />
          ))}
          <ToggleRow
            label="AX Overlay"
            checked={showAx}
            disabled={false}
            onChange={onShowAxChange}
          />
        </Section>
        <Section title="Location">
          <div className="grid grid-cols-2 gap-2">
            <TextField
              label="Latitude"
              placeholder="Latitude"
              value={latitude}
              onChange={setLatitude}
              className={FIELD}
            />
            <TextField
              label="Longitude"
              placeholder="Longitude"
              value={longitude}
              onChange={setLongitude}
              className={FIELD}
            />
          </div>
          <div className="flex flex-wrap gap-1">
            {LOCATION_PRESETS.map((preset) => (
              <Button
                key={preset.label}
                variant="outline"
                size="sm"
                disabled={busy}
                onClick={() => {
                  setLatitude(String(preset.latitude));
                  setLongitude(String(preset.longitude));
                  run(buildLocation(String(preset.latitude), String(preset.longitude)));
                }}
              >
                {preset.label}
              </Button>
            ))}
          </div>
          <div className="flex gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => run(buildLocation(latitude, longitude))}
            >
              Set location
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => void actions.act({ type: "clearLocation" }, "Location cleared.")}
            >
              Clear
            </Button>
          </div>
        </Section>
        <Section title="Open link">
          <TextField
            label="Deep link URL"
            placeholder="myapp://home or https://…"
            value={link}
            onChange={setLink}
            onEnter={() => run(buildOpenUrl(link))}
            className={FIELD}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => run(buildOpenUrl(link))}
          >
            Open link
          </Button>
        </Section>
        <Section title="App">
          <TextField
            label="Bundle ID"
            placeholder={foreground?.id ?? "com.example.app"}
            value={appId}
            onChange={setAppId}
            className={FIELD}
          />
          <div className="flex gap-1.5">
            <Button
              variant="secondary"
              size="sm"
              disabled={busy}
              onClick={() => run(buildAppAction("launchApp", targetApp))}
            >
              Launch
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() => run(buildAppAction("terminateApp", targetApp))}
            >
              Terminate
            </Button>
          </div>
        </Section>
        <Section title="Push notification">
          <TextField
            label="Notification title"
            placeholder="Title"
            value={pushTitle}
            onChange={setPushTitle}
            mono={false}
            className={FIELD}
          />
          <TextField
            label="Notification body"
            placeholder="Body"
            value={pushBody}
            onChange={setPushBody}
            mono={false}
            className={FIELD}
          />
          <Button
            variant="secondary"
            size="sm"
            disabled={busy}
            onClick={() => run(buildPush(targetApp, pushTitle, pushBody))}
          >
            Send test push
          </Button>
        </Section>
      </div>
    </aside>
  );
}
