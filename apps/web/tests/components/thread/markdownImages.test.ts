import { describe, expect, test } from "bun:test";
import type { AssistantAttachment } from "@scuttle/contracts";
import {
  collectGalleryImages,
  groupImageBlocks,
  imageGridColumns,
  imageKey,
  resolveImageSource,
  unembeddedAttachments,
} from "../../../src/components/thread/markdownImages.ts";
import { lexMarkdown } from "../../../src/components/thread/markdownLex.ts";
import {
  createMarkdownStreamCache,
  lexStreamingMarkdown,
} from "../../../src/components/thread/markdownStream.ts";

const A = "0b0e7c5e-7f0e-4a55-9a53-0f3f6f1f0a11";
const B = "1c1f8d6f-8a1f-4b66-8b64-1a4a7a2a1b22";
const C = "2d2a9e7a-9b2a-4c77-9c75-2b5b8b3b2c33";
const url = (id: string) => `/api/attachments/${id}`;
const img = (id: string, alt = "shot") => `![${alt}](${url(id)})`;

const attachment = (id: string, caption?: string): AssistantAttachment => ({
  id,
  name: `${id}.png`,
  mimeType: "image/png",
  sizeBytes: 1,
  ...(caption === undefined ? {} : { caption }),
});

const shape = (markdown: string) =>
  groupImageBlocks(lexMarkdown(markdown)).map((part) =>
    part.kind === "images" ? part.images.map((image) => image.name) : part.token.type,
  );

describe("resolveImageSource", () => {
  test("accepts stored attachments and http(s) images", () => {
    expect(resolveImageSource(url(A))).toEqual({ kind: "attachment", id: A });
    expect(resolveImageSource(url(A.toUpperCase()))).toEqual({ kind: "attachment", id: A });
    expect(resolveImageSource("https://example.com/a.png")).toEqual({
      kind: "remote",
      url: "https://example.com/a.png",
    });
    expect(resolveImageSource("http://example.com/a.png").kind).toBe("remote");
  });

  test("sends absolute, file://, Windows, and relative image paths to the local-image route", () => {
    for (const href of [
      "/abs/path.png",
      "file:///abs/path.png",
      "./rel/shot.png",
      "screens/shot.JPG",
      "C:\\Users\\me\\shot.webp",
      "/tmp/run/anim.gif",
      "/tmp/photo.avif",
      "/tmp/scan.bmp",
    ]) {
      expect(resolveImageSource(href)).toEqual({ kind: "local", path: href });
    }
  });

  test("blocks unsafe schemes, non-image local files, and other server paths", () => {
    for (const href of [
      "javascript:alert(1)",
      "JaVa\nScRiPt:alert(1)",
      "javascript:alert(1)//.png",
      "data:image/svg+xml,<svg/>",
      "data:image/png;base64,AAAA",
      "blob:https://example.com/x",
      "file:///etc/passwd",
      "/home/me/.ssh/id_rsa",
      "./notes.txt",
      "/tmp/vector.svg",
      "page.html",
      "//example.com/a.png",
      "/api/threads/t1/local-image.png",
      "/api/threads",
      "/api/attachments/../threads",
      `${url(A)}/../../threads`,
      "",
    ]) {
      expect(resolveImageSource(href).kind).toBe("blocked");
    }
  });
});

describe("groupImageBlocks", () => {
  test("keeps one image on its own as a single image", () => {
    expect(shape(`Intro\n\n${img(A, "a")}\n\nOutro`)).toEqual(["paragraph", ["a"], "paragraph"]);
  });

  test("joins consecutive image-only paragraphs into one group", () => {
    expect(shape(`${img(A, "a")}\n\n${img(B, "b")}\n\n${img(C, "c")}`)).toEqual([["a", "b", "c"]]);
  });

  test("groups images in one paragraph separated by spaces or line breaks", () => {
    expect(shape(`${img(A, "a")} ${img(B, "b")}\n${img(C, "c")}`)).toEqual([["a", "b", "c"]]);
  });

  test("lifts images out of a paragraph that starts with text", () => {
    const parts = groupImageBlocks(lexMarkdown(`Two shots:\n${img(A, "a")}\n${img(B, "b")}`));
    expect(parts.map((part) => part.kind)).toEqual(["token", "images"]);
    const [text] = parts;
    expect(text?.kind === "token" && "tokens" in text.token && text.token.tokens).toHaveLength(1);
  });

  test("keeps images separated by text in separate groups", () => {
    expect(shape(`${img(A, "a")}\n\nthen\n\n${img(B, "b")}`)).toEqual([["a"], "paragraph", ["b"]]);
  });

  test("leaves paragraphs without images, code, and linked images alone", () => {
    const linked = `[${img(A)}](https://example.com)`;
    expect(shape(`text\n\n\`\`\`\n${img(A)}\n\`\`\`\n\n${linked}`)).toEqual([
      "paragraph",
      "code",
      "paragraph",
    ]);
  });

  test("groups the same way while the reply streams across settled blocks", () => {
    const cache = createMarkdownStreamCache();
    const text = `Intro\n\n${img(A, "a")}\n\n${img(B, "b")}\n\n${img(C, "c")}\n\nOutro`;
    const { settled, tail } = lexStreamingMarkdown(text, cache);
    expect(settled.length).toBeGreaterThan(0);
    expect(groupImageBlocks([...settled, ...tail]).map((part) => part.kind)).toEqual([
      "token",
      "images",
      "token",
    ]);
  });
});

describe("imageGridColumns", () => {
  test("uses two columns for 2 and 4 images and three for 3 and 5 or more", () => {
    expect([2, 4].map(imageGridColumns)).toEqual(["grid-cols-2", "grid-cols-2"]);
    expect(new Set([3, 5, 6, 9].map(imageGridColumns))).toEqual(
      new Set(["grid-cols-2 sm:grid-cols-3"]),
    );
  });
});

describe("unembeddedAttachments", () => {
  test("drops attachments the message already shows and repeated ids", () => {
    const sent = [attachment(A), attachment(B), attachment(B)];
    expect(unembeddedAttachments(`See ${img(A.toUpperCase())}`, sent)).toEqual([attachment(B)]);
  });

  test("keeps an attachment whose URL appears only in code or as a link", () => {
    const sent = [attachment(A)];
    expect(unembeddedAttachments(`\`${img(A)}\` [x](${url(A)})`, sent)).toEqual(sent);
  });

  test("while streaming, drops attachments the reply embeds without lexing it", () => {
    const sent = [attachment(A), attachment(B), attachment(C)];
    const reply = `See ${img(A.toUpperCase(), "a \\[b\\]")} and [link](${url(B)}) then ![half](${url(C).slice(0, 20)}`;

    expect(unembeddedAttachments(reply, sent, true)).toEqual([attachment(B), attachment(C)]);
    expect(unembeddedAttachments(reply, sent, false)).toEqual([attachment(B), attachment(C)]);
  });

  test("keeps every attachment of a reply that names no attachment URL", () => {
    const sent = [attachment(A), attachment(A)];
    expect(unembeddedAttachments("![pic](https://example.com/a.png)", sent, false)).toEqual([
      attachment(A),
    ]);
  });
});

describe("collectGalleryImages", () => {
  test("lists viewable images in reading order, then sent ones, each once", () => {
    const markdown = `${img(B)}\n\n- ${img(A)}\n\n![no](/tmp/x.txt)\n\n![local](/tmp/x.png)\n\n${img(B)}`;
    const images = collectGalleryImages(markdown, [attachment(A), attachment(C, "Sent")]);
    expect(images.map(imageKey)).toEqual([B, A, "local:/tmp/x.png", C]);
    expect(images.at(-1)?.alt).toBe("Sent");
  });

  test("reads escaped alt text as plain text", () => {
    expect(collectGalleryImages(`![a \\[b\\] *c*](${url(A)})`, [])[0]?.alt).toBe("a [b] c");
  });
});
