// What the tilt sensor and the voices of a device mean. No page access.

const radians = Math.PI / 180;
const angle = part => Math.asin(Math.max(-1, Math.min(1, part))) / radians;

// The tilt of a phone from the beta and gamma of a deviceorientation event, in degrees. `turned` says how far
// the page is turned on it.
//   lying     a flat phone is level. `sideways` and `forward` say how far its right and its upper side are raised.
//   standing  a phone that stands on one of its edges is level. `sideways` is how far it is rolled away from that edge,
//             `forward` how far it leans back.
// `right` and `up` say where on the screen the bubble goes, on the same scale.
export function tiltOf(beta, gamma, turned = 0) {
  // The direction "up" as the phone sees it, from the rotation matrix in the specification: to the right, to the top and out
  // of the screen.
  const [b, g, t] = [beta, gamma, turned].map(value => value * radians);
  const [x, y, z] = [-Math.cos(b) * Math.sin(g), Math.sin(b), Math.cos(b) * Math.cos(g)];
  const [right, top] = [x * Math.cos(t) - y * Math.sin(t), x * Math.sin(t) + y * Math.cos(t)];
  if (Math.abs(z) > Math.SQRT1_2) { const sideways = angle(right), forward = angle(top); return { sideways, forward, right: sideways, up: forward }; }
  const [ax, ay] = Math.abs(top) >= Math.abs(right) ? [0, Math.sign(top)] : [Math.sign(right), 0];
  const sideways = Math.atan2(right * ay - top * ax, right * ax + top * ay) / radians, forward = angle(z);
  return { sideways, forward, right: ay * sideways + ax * forward, up: ay * forward - ax * sideways };
}

const languageOf = tag => String(tag || '').replaceAll('_', '-').toLowerCase();
// The voice to start with for a language such as 'en-US', or undefined when no voice speaks it. System voices come first,
// because others send the text to a server, then voices for the same country, then the browser's default.
export function voiceFor(voices, language) {
  const wanted = languageOf(language), base = wanted.split('-')[0];
  const score = voice => (voice.localService ? 4 : 0) + (languageOf(voice.lang) === wanted ? 2 : 0) + (voice.default ? 1 : 0);
  let best;
  for (const voice of voices) if (languageOf(voice.lang).split('-')[0] === base && (!best || score(voice) > score(best))) best = voice;
  return best;
}
