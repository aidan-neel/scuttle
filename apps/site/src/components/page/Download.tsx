import { Select } from "@base-ui/react/select";
import { Popover } from "@base-ui/react/popover";
import { Check, ChevronDown, Download, Monitor, Terminal } from "@mynaui/icons-react";
import { useState } from "react";
import { InstallStrip } from "@/components/page/InstallStrip";
import {
  downloadUrl,
  INSTALLERS,
  installTargetFor,
  PLATFORMS,
  type Platform,
} from "@/lib/download";

const items = PLATFORMS.map((value) => ({ value, label: INSTALLERS[value].label }));

export function PlatformPicker({ initial }: { readonly initial: Platform }) {
  const [platform, change] = useState(initial);
  const target = installTargetFor(platform);
  return (
    <div id="download" className="controls">
      <Select.Root
        items={items}
        value={platform}
        onValueChange={(value) => {
          if (value) change(value);
        }}
      >
        <Select.Trigger className="platform" aria-label="Desktop platform">
          <Monitor size={17} aria-hidden />
          <Select.Value />
          <Select.Icon className="ml-auto">
            <ChevronDown size={15} />
          </Select.Icon>
        </Select.Trigger>
        <Select.Portal>
          <Select.Positioner sideOffset={6} alignItemWithTrigger={false} className="z-50">
            <Select.Popup className="popup options">
              <Select.List>
                {items.map(({ value, label }) => (
                  <Select.Item key={value} value={value} className="option">
                    <Select.ItemText>{label}</Select.ItemText>
                    <Select.ItemIndicator>
                      <Check size={16} />
                    </Select.ItemIndicator>
                  </Select.Item>
                ))}
              </Select.List>
            </Select.Popup>
          </Select.Positioner>
        </Select.Portal>
      </Select.Root>
      <a
        className="button"
        href={downloadUrl(platform)}
        aria-label={`Download for ${INSTALLERS[platform].label}`}
      >
        <Download size={16} aria-hidden />
        Download
      </a>
      <Popover.Root>
        <Popover.Trigger className="shell" aria-label="Install from terminal">
          <Terminal size={17} />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Positioner sideOffset={6} align="end" className="z-50">
            <Popover.Popup className="popup install" aria-label="Install from terminal">
              <InstallStrip key={target} target={target} />
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
    </div>
  );
}
