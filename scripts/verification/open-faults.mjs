// Tools that still give a wrong result: the number of the fault and what the check says about it. The run lists them
// apart from new failures. Remove a line when its fault is fixed: the run says when a tool gives the right result.
export const openFaults = {
  'a1z26-codec': ['LK-234', /85121215/],
  'gps-map-plot': ['LK-230', /With GPS: expected "2", got "0"/],
};
export const knownFault = (id, message) => (openFaults[id]?.[1].test(message) ? openFaults[id][0] : undefined);
