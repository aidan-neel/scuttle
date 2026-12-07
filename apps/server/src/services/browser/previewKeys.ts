const NAV_KEYS = [
  "PageUp",
  "PageDown",
  "End",
  "Home",
  "ArrowLeft",
  "ArrowUp",
  "ArrowRight",
  "ArrowDown",
];
const EXTRA_VK: Record<string, number> = {
  Enter: 13,
  Tab: 9,
  Escape: 27,
  Backspace: 8,
  Delete: 46,
  " ": 32,
  Space: 32,
};

export const buildDomActionKeySpec = (rawKey: string) => {
  const navIdx = NAV_KEYS.indexOf(rawKey);
  const vk = navIdx >= 0 ? 33 + navIdx : EXTRA_VK[rawKey];
  if (vk !== undefined) {
    const key = rawKey === "Space" ? " " : rawKey;
    const text = rawKey === "Enter" ? "\r" : key === " " ? " " : undefined;
    return {
      key,
      code: key === " " ? "Space" : key,
      windowsVirtualKeyCode: vk,
      ...(text ? { text } : {}),
    };
  }
  const u = rawKey.toUpperCase();
  const c = u.charCodeAt(0);
  const single = rawKey.length === 1;
  const code = single
    ? c >= 65 && c <= 90
      ? `Key${u}`
      : c >= 48 && c <= 57
        ? `Digit${u}`
        : rawKey
    : rawKey;
  return {
    key: rawKey,
    code,
    windowsVirtualKeyCode: single ? c : 0,
    ...(single ? { text: rawKey } : {}),
  };
};
