// Places on a page or picture that are typed as two numbers.
//
//   besideArea(place, size, options)   says why nothing could be seen at this place, or returns ''. The area is named, as
//                                      "page 1", and `reach` is how far the thing goes to the left of and above its place.
//
// 595 is the edge of a page that is 595.28 points wide, so half a point or pixel is not enough to show something.
export function besideArea({ x, y }, { width, height }, { area, unit, names = ['Left', 'Top'], reach = 0 }) {
  return [[names[0], x, width, 'wide'], [names[1], y, height, 'high']].filter(([, at, size]) => at - reach > size - .5)
    .map(([name, at, size, way]) => `${name} ${at} lies ${at < size ? 'at the edge of' : 'outside'} ${area}, which is ${Math.round(size * 100) / 100} ${unit} ${way}.`).join(' ');
}
