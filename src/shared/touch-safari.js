// Safari on an iPhone or iPad, and every other browser there. What it does otherwise than Safari on a Mac.
export const isTouchSafari = 'GestureEvent' in globalThis && navigator.maxTouchPoints > 1;

/**
 * The address for a <video> that shows its picture before it is played. An iPhone reads only the length and the size of a
 * film until then: the player stays black, and nothing can be drawn from it. With a start time in the address it reads the
 * picture there. That time has to be more than 0, and it counts more than a jump before the film is there.
 */
export const filmAddress = (url, seconds = 0) => isTouchSafari ? `${url}#t=${Math.max(0.001, seconds)}` : url;
