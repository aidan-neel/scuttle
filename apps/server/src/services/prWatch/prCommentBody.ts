const MAX_BODY_CHARS = 4_000;
const BOILERPLATE = [
  /<!--\s*tips_start\s*-->[\s\S]*?<!--\s*tips_end\s*-->/g,
  /<!--\s*autopilot:start\s*-->[\s\S]*?<!--\s*autopilot:end\s*-->/g,
  /<!--[\s\S]*?-->/g,
];
const CODE_FENCE = /(```[\s\S]*?```)/;

const stripBoilerplate = (prose: string) =>
  BOILERPLATE.reduce((text, pattern) => text.replace(pattern, ""), prose).replace(
    /\n{3,}/g,
    "\n\n",
  );

export const cleanCommentBody = (body: string): string => {
  // Odd segments are fenced code, where HTML comments are content a reviewer quoted.
  const text = body
    .split(CODE_FENCE)
    .map((segment, index) => (index % 2 === 1 ? segment : stripBoilerplate(segment)))
    .join("")
    .trim();
  if (text.length <= MAX_BODY_CHARS) return text;
  return `${text.slice(0, MAX_BODY_CHARS)}\n[truncated ${text.length - MAX_BODY_CHARS} characters; open the comment for the rest]`;
};
