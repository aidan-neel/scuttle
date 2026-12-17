import { useState } from "react";

import { InstallStrip } from "@/components/page/InstallStrip";
import { downloadUrl, INSTALLERS, installTargetFor, PLATFORMS, RELEASES_URL } from "@/lib/download";
import type { Platform } from "@/lib/download";

export const Download = ({ initial }: { readonly initial: Platform }) => {
  const [platform, setPlatform] = useState(initial);
  const target = installTargetFor(platform);

  return (
    <section id="download">
      <h2>scuttle/download</h2>
      <div className="controls">
        <select
          aria-label="Desktop platform"
          value={platform}
          onChange={(event) => {
            const selected = PLATFORMS.find((os) => os === event.target.value);
            if (selected) setPlatform(selected);
          }}
        >
          {PLATFORMS.map((os) => (
            <option key={os} value={os}>
              {INSTALLERS[os].label}
            </option>
          ))}
        </select>
        <a
          className="button"
          href={downloadUrl(platform)}
          aria-label={`Download for ${INSTALLERS[platform].label}`}
        >
          Download
        </a>
      </div>
      <div className="alternatives">
        <a href={RELEASES_URL}>All downloads</a>
        <details>
          <summary>Install from terminal</summary>
          <InstallStrip key={target} target={target} />
        </details>
      </div>
    </section>
  );
};
