// Places on a page of PDF Studio that is turned to the right by `rot` degrees, a multiple of 90. All sizes and places are
// measured from the top left corner, and `w` and `h` are the size of the page before it is turned.
export const turnedSize = ({ w, h }, rot) => rot % 180 ? { w: h, h: w } : { w, h };

// The place on the page itself of what is seen at x, y. Without a page it turns a distance.
export const placeOnPage = (x, y, rot, { w, h } = { w: 0, h: 0 }) => ({ 0: [x, y], 90: [y, h - x], 180: [w - x, h - y], 270: [w - y, x] })[rot % 360];

// The way back
export const placeSeen = (x, y, rot, size) => placeOnPage(x, y, (360 - rot % 360) % 360, turnedSize(size, rot));
