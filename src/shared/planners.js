// Times and sums of the timers and planners. No page access.

// The time from one date to another as { days, hours, minutes, seconds }. Days are counted on the local calendar: from noon
// to noon is one day, also when the clocks change in between. All zero when `to` is not later.
export function timeLeft(from, to) {
  const start = new Date(from), end = new Date(to);
  const after = days => new Date(start.getFullYear(), start.getMonth(), start.getDate() + days, start.getHours(), start.getMinutes(), start.getSeconds(), start.getMilliseconds());
  const dayOf = date => Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000;
  let days = Math.max(0, dayOf(end) - dayOf(start));
  if (days && after(days) > end) days--;
  const seconds = Math.max(0, Math.floor((end - (days ? after(days) : start)) / 1000));
  return { days, hours: Math.floor(seconds / 3600), minutes: Math.floor(seconds / 60) % 60, seconds: seconds % 60 };
}
// The same in short: '3d 4h', on the last day '4h 5m' or '5m', and '<1m' at the end.
export function shortTimeLeft(from, to) {
  const { days, hours, minutes } = timeLeft(from, to);
  if (days) return `${days}d ${hours}h`;
  if (hours) return `${hours}h ${minutes}m`;
  return minutes ? `${minutes}m` : '<1m';
}

// Reads a tempo from taps. tap(time in milliseconds) returns { count, bpm }, where bpm is null after the first tap. A pause
// is not a beat: after more than 3 seconds, or a gap much longer than the taps before it, counting starts anew.
export function tapCounter(most = 9) {
  const times = [];
  const average = () => (times.at(-1) - times[0]) / (times.length - 1);
  return {
    tap(time) {
      const gap = time - times.at(-1);
      if (gap > 3000 || (times.length > 2 && gap > 1500 && gap > 2.5 * average())) times.length = 0;
      times.push(time);
      if (times.length > most) times.shift();
      return { count: times.length, bpm: times.length > 1 ? 60000 / average() : null };
    },
    clear() { times.length = 0; },
  };
}

// How often a subscription is paid in a year.
export const PERIODS = { month: 12, quarter: 4, year: 1, week: 52, day: 365 };
// What a stored subscription costs in a year. Version 1.1.0 stored 1 as periodsPerYear for a month and 12 for a year, so the
// name of the period counts.
export const yearlyCost = ({ cost, label, periodsPerYear }) => cost * (Object.hasOwn(PERIODS, label) ? PERIODS[label] : periodsPerYear);
