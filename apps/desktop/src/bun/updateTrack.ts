import { DesktopReleaseTrack } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const TRACK_FILENAME = "update-track.json";

const decodeTrackFile = Schema.decodeUnknownOption(Schema.Struct({ track: DesktopReleaseTrack }));

export const readUpdateTrack = (
  userDataDir: string,
  fallback: DesktopReleaseTrack,
): DesktopReleaseTrack => {
  let raw: unknown;
  try {
    raw = JSON.parse(NodeFS.readFileSync(NodePath.join(userDataDir, TRACK_FILENAME), "utf8"));
  } catch {
    return fallback;
  }

  return Option.match(decodeTrackFile(raw), {
    onNone: () => fallback,
    onSome: (file) => file.track,
  });
};

export const writeUpdateTrack = (userDataDir: string, track: DesktopReleaseTrack): void => {
  NodeFS.mkdirSync(userDataDir, { recursive: true });
  NodeFS.writeFileSync(
    NodePath.join(userDataDir, TRACK_FILENAME),
    JSON.stringify({ track }, null, 2),
    "utf8",
  );
};
