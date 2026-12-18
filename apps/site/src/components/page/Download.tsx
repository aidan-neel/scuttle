import { Select } from "@base-ui/react/select";
import { Check, ChevronDown, Download, Monitor } from "@mynaui/icons-react";
import { buttonClass } from "@web/components/ui/Button";
import { useState } from "react";
import { downloadUrl, INSTALLERS, PLATFORMS, type Platform } from "@/lib/download";

const items = PLATFORMS.map((value) => ({ value, label: INSTALLERS[value].label }));

export function PlatformPicker({ initial }: { readonly initial: Platform }) {
  const [platform, change] = useState(initial);
  return (
    <div id="download" className="controls">
      <Select.Root
        items={items}
        value={platform}
        onValueChange={(value) => {
          if (value) change(value);
        }}
      >
        <Select.Trigger
          className={buttonClass("secondary", "lg", "platform h-9 justify-start")}
          aria-label="Desktop platform"
        >
          <Monitor aria-hidden className="text-fg-secondary" />
          <Select.Value />
          <Select.Icon className="ml-auto flex text-fg-secondary">
            <ChevronDown className="size-4" />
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
        className={buttonClass("primary", "lg", "h-9 px-3.5 no-underline")}
        href={downloadUrl(platform)}
        aria-label={`Download for ${INSTALLERS[platform].label}`}
      >
        <Download aria-hidden />
        Download
      </a>
    </div>
  );
}
