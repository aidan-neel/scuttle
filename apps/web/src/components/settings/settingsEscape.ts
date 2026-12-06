const NESTED_CONSUMER =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [aria-modal="true"]';
const TEXT_ENTRY = 'input, textarea, [contenteditable="true"]';

const holdsText = (element: Element): boolean => {
  if (element instanceof HTMLTextAreaElement) return element.value.length > 0;
  if (element instanceof HTMLInputElement) {
    return element.selectionStart !== null && element.value.length > 0;
  }

  return (element.textContent ?? "").length > 0;
};

/** Esc closes Settings unless a control inside it has already handled the key. */
export const escapeLeavesSettings = (event: KeyboardEvent): boolean => {
  if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return false;
  if (!(event.target instanceof Element)) return true;
  if (event.target.closest(NESTED_CONSUMER) !== null) return false;

  const entry = event.target.closest(TEXT_ENTRY);
  return entry === null || !holdsText(entry);
};
