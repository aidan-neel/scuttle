import { describe, expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { ComposerInputRow } from "../../../src/components/home/ComposerInputRow.tsx";

const rowHtml = (uploadingCount: number, kind: "beneath" | "inside") =>
  renderToStaticMarkup(
    <ComposerInputRow
      tray={
        kind === "beneath"
          ? { kind, bar: null }
          : { kind, place: <i>place</i>, model: <i>model</i> }
      }
      plusMenu={{
        editorRef: { current: null },
        filesAvailable: false,
        onUpload: () => {},
        onMention: () => {},
        onSkills: undefined,
      }}
      onPlanOff={null}
      uploadingCount={uploadingCount}
      uploadError={null}
      onDismissUploadError={() => {}}
      running={false}
      canSend={uploadingCount === 0}
      hasDraft
      onStop={undefined}
    >
      <p>draft</p>
    </ComposerInputRow>,
  );

const actionsOf = (html: string) => html.slice(html.indexOf("data-composer-actions"));

describe("the composer row while a pasted image uploads", () => {
  test.each(["beneath", "inside"] as const)(
    "takes no width from the draft with its tray %s",
    (kind) => {
      const uploading = rowHtml(1, kind);

      expect(uploading).toContain('<span role="status" class="sr-only">Uploading image…</span>');
      expect(rowHtml(0, kind)).toContain('<span role="status" class="sr-only"></span>');
      expect(uploading.match(/Uploading image…/g)).toHaveLength(1);
      expect(actionsOf(uploading)).not.toContain("Uploading");
    },
  );
});
