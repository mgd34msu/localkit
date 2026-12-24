// Tools that still give a wrong result: the number of the fault and what the check says about it. The run lists them
// apart from new failures. Remove a line when its fault is fixed: the run says when a tool gives the right result.
export const openFaults = {
  'a1z26-codec': ['LK-234', /85121215/],
  'gps-map-plot': ['LK-230', /With GPS: expected "2", got "0"/],
  'hls-ladder': ['LK-616', /^BANDWIDTH=\d+ for/],
  'loudness-analyzer': ['LK-207', /^Gain to apply: expected/],
  'mermaid-studio': ['LK-224', /^The label .* is missing/],
  'subscriptions-tracker': ['LK-266', /^Sum/],
  'video-frames': ['LK-468', /is not the picture at/],
  'video-thumbnails': ['LK-468', /is not the picture at/],
};
export const knownFault = (id, message) => (openFaults[id]?.[1].test(message) ? openFaults[id][0] : undefined);
