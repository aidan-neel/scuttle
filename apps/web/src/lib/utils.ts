import { createCn } from "cn/config";

// The names of the `--text-*` sizes in index.css. An unlisted one merges as a colour and is dropped.
export const TEXT_SIZES = ["meta", "label", "button", "body", "prompt", "title"];

export const cn = createCn({ extend: { theme: { text: TEXT_SIZES } } });
