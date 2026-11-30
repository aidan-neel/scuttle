import { describe, expect, test } from "bun:test";
import { MAX_ISSUE_ATTACHMENTS } from "@scuttle/contracts";
import {
  createIssueImageDraft,
  screenIssueImages,
} from "../../../src/components/issues/issueImages.ts";

const png = (name: string) => new File(["x"], name, { type: "image/png" });
const text = (name: string) => new File(["x"], name, { type: "text/plain" });
const pngs = (count: number) => Array.from({ length: count }, (_, i) => png(`${i}.png`));

const setup = () => {
  const removed: string[] = [];
  const draft = createIssueImageDraft({
    upload: async (file) => ({
      id: file.name,
      kind: "image",
      name: file.name,
      mimeType: file.type,
      sizeBytes: file.size,
      url: `/api/attachments/${file.name}`,
    }),
    remove: async (id) => {
      removed.push(id);
    },
  });
  return { draft, removed };
};

describe("screenIssueImages", () => {
  test("accepts images without an error", () => {
    const files = pngs(2);
    expect(screenIssueImages(files, 0)).toEqual({ accepted: files, error: null });
  });

  test("keeps the images and reports an error when other files are mixed in", () => {
    const image = png("a.png");
    const { accepted, error } = screenIssueImages([text("a.txt"), image], 0);
    expect(accepted).toEqual([image]);
    expect(error).toBe("Only images can be attached to an issue.");
  });

  test("reports the batch limit instead of dropping extra images silently", () => {
    const { accepted, error } = screenIssueImages(pngs(8), 0);
    expect(accepted).toHaveLength(6);
    expect(error).toBe("Add up to 6 images at a time.");
  });

  test("stops at the issue limit", () => {
    const { accepted, error } = screenIssueImages(pngs(3), MAX_ISSUE_ATTACHMENTS - 2);
    expect(accepted).toHaveLength(2);
    expect(error).toBe(`An issue can have up to ${MAX_ISSUE_ATTACHMENTS} images.`);
  });
});

describe("createIssueImageDraft", () => {
  test("deletes every upload when the draft is discarded", async () => {
    const { draft, removed } = setup();
    await draft.upload(png("a"));
    await draft.upload(png("b"));
    draft.discard();
    expect(removed).toEqual(["a", "b"]);
  });

  test("deletes an upload that finishes after the draft is discarded", async () => {
    const { draft, removed } = setup();
    const upload = draft.upload(png("late"));
    draft.discard();
    await upload;
    expect(removed).toEqual(["late"]);
  });

  test("deletes only the removed images once the issue is created", async () => {
    const { draft, removed } = setup();
    await draft.upload(png("kept"));
    await draft.upload(png("removed"));
    await draft.submit(["kept"], async () => "issue");
    draft.discard();
    expect(removed).toEqual(["removed"]);
  });

  test("keeps images while a create is in flight and the dialog closes", async () => {
    const { draft, removed } = setup();
    await draft.upload(png("kept"));
    const created = Promise.withResolvers<string>();
    const submit = draft.submit(["kept"], () => created.promise);
    draft.discard();
    expect(removed).toEqual([]);
    created.resolve("issue");
    await submit;
    expect(removed).toEqual([]);
  });

  test("keeps images after a failed create so the user can retry", async () => {
    const { draft, removed } = setup();
    await draft.upload(png("a"));
    await expect(draft.submit(["a"], () => Promise.reject(new Error("offline")))).rejects.toThrow(
      "offline",
    );
    expect(removed).toEqual([]);
    draft.discard();
    expect(removed).toEqual(["a"]);
  });
});
