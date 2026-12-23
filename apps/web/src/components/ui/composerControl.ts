// Controls sit 0.4375rem to 0.5rem inside a composer corner of 0.875rem to 1rem, so this radius
// keeps the two corners concentric.
const RADIUS = "rounded-[0.5rem]";

/** The height, corner, and padding of every labelled control in the composer and its tray. */
export const COMPOSER_CONTROL = `h-[1.875rem] px-2 ${RADIUS}`;

/** The same control when it holds only a glyph. */
export const COMPOSER_ICON_CONTROL = `size-[1.875rem] [&_svg:not([class*=size-])]:size-[1.125rem] ${RADIUS}`;
