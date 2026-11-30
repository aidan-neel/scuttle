export const truncate = (text: string, maxChars: number): string =>
  text.length <= maxChars ? text : `${text.slice(0, maxChars - 3)}...`;

/** Keeps quoted text from opening or closing the block it is shown in. */
export const inertTags = (text: string): string => text.replace(/<(?=\/?scuttle_)/gi, "&lt;");
