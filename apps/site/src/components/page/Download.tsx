import { ChevronDown, Download as DownloadIcon, Monitor } from "@mynaui/icons-react";
import { InstallStrip } from "@/components/page/InstallStrip";
import {
  downloadUrl,
  INSTALLERS,
  installTargetFor,
  PLATFORMS,
  RELEASES_URL,
  type Platform,
} from "@/lib/download";

interface PickerProps {
  readonly platform: Platform;
  readonly onChange: (platform: Platform) => void;
}

export const PlatformPicker = ({ platform, onChange }: PickerProps) => (
  <div className="controls">
    <label className="platform">
      <Monitor size={17} aria-hidden="true" />
      <select
        aria-label="Desktop platform"
        value={platform}
        onChange={(event) => {
          const selected = PLATFORMS.find((os) => os === event.target.value);
          if (selected) onChange(selected);
        }}
      >
        {PLATFORMS.map((os) => (
          <option key={os} value={os}>
            {INSTALLERS[os].label}
          </option>
        ))}
      </select>
      <ChevronDown size={15} aria-hidden="true" />
    </label>
    <a
      className="button"
      href={downloadUrl(platform)}
      aria-label={`Download for ${INSTALLERS[platform].label}`}
    >
      <DownloadIcon size={16} aria-hidden="true" />
      Download
    </a>
  </div>
);

export function Download(props: PickerProps) {
  const target = installTargetFor(props.platform);
  return (
    <section id="download" className="row">
      <div>
        <h2>scuttle/download</h2>
        <p>
          Use Scuttle on your desktop or in your browser. Your checkouts and database stay on your
          machine.
        </p>
        <a className="all" href={RELEASES_URL}>
          All downloads
        </a>
      </div>
      <div>
        <PlatformPicker {...props} />
        <InstallStrip key={target} target={target} />
      </div>
    </section>
  );
}
