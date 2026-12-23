// The composer corner is 1.125rem and its controls sit 0.4375rem inside it, so this radius keeps
// the two corners concentric.
const RADIUS = "rounded-[0.6875rem]";

/** The height, corner, and padding of every labelled control in the composer and its tray. */
export const COMPOSER_CONTROL = `h-[1.875rem] px-2 ${RADIUS}`;

/** The same control when it holds only a glyph. */
export const COMPOSER_ICON_CONTROL = `size-[1.875rem] [&_svg:not([class*=size-])]:size-[1.125rem] ${RADIUS}`;
