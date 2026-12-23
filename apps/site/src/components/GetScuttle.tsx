import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown } from "@mynaui/icons-react";
import { useState } from "react";

import { CopyCommand } from "@/components/CopyCommand";
import { PlatformLogo } from "@/components/PlatformLogo";
import { Swap } from "@/components/Swap";
import {
  downloadUrl,
  INSTALL_COMMANDS,
  INSTALLERS,
  installTargetFor,
  type Platform,
  PLATFORMS,
} from "@/lib/download";

export function GetScuttle({ detected }: { readonly detected: Platform }) {
  const [platform, setPlatform] = useState(detected);

  return (
    <div className="actions">
      <div className="download">
        <a href={downloadUrl(platform)}>
          <Swap
            shown={platform}
            faces={{
              windows: <DownloadLabel platform="windows" />,
              macos: <DownloadLabel platform="macos" />,
              linux: <DownloadLabel platform="linux" />,
            }}
          />
        </a>
        <PlatformMenu platform={platform} onChange={setPlatform} />
      </div>
      <CopyCommand key={platform} install={INSTALL_COMMANDS[installTargetFor(platform)]} />
    </div>
  );
}

function DownloadLabel({ platform }: { readonly platform: Platform }) {
  return (
    <>
      <PlatformLogo platform={platform} />
      Download for {INSTALLERS[platform].label}
    </>
  );
}

function PlatformMenu({
  platform,
  onChange,
}: {
  readonly platform: Platform;
  readonly onChange: (platform: Platform) => void;
}) {
  return (
    <Menu.Root modal={false}>
      <Menu.Trigger aria-label="Choose another platform">
        <ChevronDown size={18} stroke="1.8" aria-hidden />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="floating" align="end" sideOffset={8}>
          <Menu.Popup className="platforms">
            <Menu.RadioGroup value={platform} onValueChange={onChange}>
              {PLATFORMS.map((option) => (
                <Menu.RadioItem key={option} value={option} closeOnClick>
                  <PlatformLogo platform={option} />
                  {INSTALLERS[option].label}
                  <span>{INSTALLERS[option].hardware}</span>
                  <Menu.RadioItemIndicator keepMounted>
                    <Check size={18} stroke="1.8" aria-hidden />
                  </Menu.RadioItemIndicator>
                </Menu.RadioItem>
              ))}
            </Menu.RadioGroup>
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}
