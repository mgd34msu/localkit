import { text, field, files, number, choice, toggle, tool, download, precision, parseList, randomInt, requireFile } from './schema.js';
import { statistics, mockNames } from './data.js';
import { imageOf, imageCanvas } from './images.js';

export const tools = {};
const num = (key, label, value, min, max) => number(key, label, value, { min, max, step: 'any' });
const stats = entries => ({ stats: Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, typeof value === 'number' ? precision(value) : value])) });
function calc(id, description, keys, run) {
  tools[id] = tool(description, keys.map(key => Array.isArray(key) ? num(...key) : key), values => stats(run(values)), { live: true, auto: true, action: 'Calculate' });
}
const nonzero = value => {
  if (value === 0) throw new Error('A divisor must be nonzero.');
  return value;
};

const units = {
  Length: { Meter: 1, Kilometer: 1000, Centimeter: .01, Millimeter: .001, Micrometer: 1e-6, Inch: .0254, Foot: .3048, Yard: .9144, Mile: 1609.344, 'Nautical mile': 1852 },
  Weight: { Kilogram: 1, Gram: .001, Milligram: 1e-6, 'Metric ton': 1000, Ounce: .028349523125, Pound: .45359237, Stone: 6.35029318 },
  Temperature: { Celsius: 1, Fahrenheit: 1, Kelvin: 1 },
  Speed: { 'Meters per second': 1, 'Kilometers per hour': 1 / 3.6, 'Miles per hour': .44704, Knot: .514444444, 'Feet per second': .3048 },
  Area: { 'Square meter': 1, 'Square kilometer': 1e6, 'Square centimeter': .0001, 'Square foot': .09290304, 'Square inch': .00064516, 'Square mile': 2589988.110336, Acre: 4046.8564224, Hectare: 10000 },
  Volume: { Liter: 1, Milliliter: .001, 'Cubic meter': 1000, 'US gallon': 3.785411784, 'US quart': .946352946, 'US cup': .2365882365, 'US fluid ounce': .0295735295625, 'Imperial gallon': 4.54609, 'US tablespoon': .01478676478125 },
  Data: { Byte: 1, Bit: .125, KB: 1000, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 },
  Time: { Second: 1, Millisecond: .001, Minute: 60, Hour: 3600, Day: 86400, Week: 604800 },
  Pressure: { Pascal: 1, Kilopascal: 1000, Bar: 100000, Atmosphere: 101325, PSI: 6894.757293 },
  Energy: { Joule: 1, Kilojoule: 1000, Calorie: 4.184, Kilocalorie: 4184, 'Watt-hour': 3600, 'Kilowatt-hour': 3600000 },
};
for (const [id, category] of Object.entries({
  'unit-converter': null, 'length-converter': 'Length', 'weight-converter': 'Weight', 'temperature-converter': 'Temperature', 'speed-converter': 'Speed',
  'area-converter': 'Area', 'volume-converter': 'Volume', 'bytes-converter': 'Data',
})) {
  const list = category ? Object.keys(units[category]) : Object.entries(units).flatMap(([group, values]) => Object.keys(values).map(unit => [group + '/' + unit, group + ' · ' + unit]));
  const defaults = category ? [list[0], list[1]] : [list[0][0], list[1][0]];
  calc(id, 'Convert between compatible units with the source value and unit pair.', [num('value', 'Value', 1), choice('from', 'From', list, defaults[0]), choice('to', 'To', list, defaults[1])], ({ value, from, to }) => {
    const [source, a] = category ? [category, from] : from.split('/');
    const [target, b] = category ? [category, to] : to.split('/');
    if (source !== target) throw new Error('Choose units from the same category.');
    const celsius = a === 'Fahrenheit' ? (value - 32) * 5 / 9 : a === 'Kelvin' ? value - 273.15 : value;
    const result = source !== 'Temperature' ? value * units[source][a] / units[source][b] : b === 'Fahrenheit' ? celsius * 9 / 5 + 32 : b === 'Kelvin' ? celsius + 273.15 : celsius;
    return { [b]: result };
  });
}

calc('percentage-calculator', 'Find a percentage of a value, or the share one value represents.', [['of', 'Whole', 250], ['part', 'Percentage or part', 15]], ({ of, part }) => ({ 'Percentage of whole': of * part / 100, 'Part as a percentage': (100 * part / nonzero(of)).toFixed(5) + '%' }));
calc('percentage-change', 'Calculate the absolute and percentage change between values.', [['from', 'Original', 100], ['to', 'New', 125]], ({ from, to }) => ({ Change: to - from, 'Percent change': 100 * (to - from) / Math.abs(nonzero(from)) + '%' }));
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
calc('ratio-calculator', 'Reduce a ratio and show the corresponding proportions.', [['a', 'First part', 16], ['b', 'Second part', 9]], ({ a, b }) => {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) throw new Error('Use whole numbers.');
  const factor = nonzero(gcd(a, b));
  return { Ratio: `${a / factor}:${b / factor}`, Decimal: a / nonzero(b) };
});
calc('aspect-ratio', 'Calculate an aspect ratio and preserve it at a new width.', [['width', 'Original width', 1920, 1], ['height', 'Original height', 1080, 1], ['target', 'New width', 1280, 1]], ({ width, height, target }) => {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) throw new Error('Use whole-number source dimensions.');
  const factor = gcd(width, height);
  return { Ratio: `${width / factor}:${height / factor}`, 'New height': target * height / width };
});
calc('proportion-calculator', 'Solve a proportion in the form A/B = C/X.', [['a', 'A', 4], ['b', 'B', 10], ['c', 'C', 8]], ({ a, b, c }) => ({ X: nonzero(b) * c / nonzero(a) }));
calc('dpi-calculator', 'Convert between pixel size, print dimensions and density.', [['width', 'Pixel width', 3000, 1], ['height', 'Pixel height', 2400, 1], ['ppi', 'Dots per inch', 300, 1]], ({ width, height, ppi }) => ({ 'Width (in)': width / ppi, 'Height (in)': height / ppi, 'Width (cm)': width / ppi * 2.54, 'Height (cm)': height / ppi * 2.54 }));
calc('resolution-calculator', 'Calculate pixel count, megapixels and aspect ratio.', [['width', 'Width', 1920, 1], ['height', 'Height', 1080, 1]], ({ width, height }) => ({ Pixels: width * height, Megapixels: width * height / 1e6, 'Aspect ratio': width / height }));
calc('px-to-rem', 'Convert pixels to root-relative CSS units.', [['px', 'Pixels', 24], ['base', 'Root font size', 16, 1]], ({ px, base }) => ({ Pixels: px, REM: px / base }));
calc('viewport-calculator', 'Convert pixel lengths to CSS viewport units.', [['px', 'Pixels', 100], ['width', 'Viewport width', 1440, 1], ['height', 'Viewport height', 900, 1]], ({ px, width, height }) => ({ VW: 100 * px / width, VH: 100 * px / height }));
calc('grid-calculator', 'Calculate grid column widths with gutters.', [['width', 'Container width', 1200, 1], ['columns', 'Columns', 12, 1], ['gap', 'Gap', 20, 0]], ({ width, columns, gap }) => {
  if (!Number.isSafeInteger(columns) || width <= (columns - 1) * gap) throw new Error('Check the number of columns and gutter width.');
  return { 'Column width': (width - (columns - 1) * gap) / columns };
});
calc('golden-ratio', 'Divide a dimension according to the golden ratio.', [['total', 'Total size', 1000, 1]], ({ total }) => {
  const phi = (1 + Math.sqrt(5)) / 2;
  return { 'Larger part': total / phi, 'Smaller part': total - total / phi, Ratio: phi };
});

const amount = (key, label, value) => [key, label, value, 0];
const rate = ['rate', 'Annual rate (%)', 5, 0, 1000];
const years = ['years', 'Years', 10, .01, 150];
const principal = amount('principal', 'Starting amount', 1000);
const interest = (p, r, n) => p * (1 + r) ** n;
calc('compound-interest', 'Estimate balance growth with compound interest and periodic contributions.', [principal, rate, years, amount('contribution', 'Monthly contribution', 100), ['frequency', 'Compounds per year', 12, 1, 365]], ({ principal, rate, years, contribution, frequency }) => {
  const annual = rate / 100;
  const aligned = (1 + annual / frequency) ** (frequency / 12) - 1;
  const total = interest(principal, annual / frequency, years * frequency) + (aligned ? contribution * ((1 + aligned) ** (years * 12) - 1) / aligned : contribution * years * 12);
  const deposits = principal + contribution * years * 12;
  return { 'Final balance': total, 'Total deposits': deposits, Interest: total - deposits };
});
calc('simple-interest', 'Estimate interest without compounding.', [principal, rate, years], ({ principal, rate, years }) => ({ Interest: principal * rate / 100 * years, Balance: principal * (1 + rate / 100 * years) }));
calc('cagr-calculator', 'Calculate the annualized growth rate between two values.', [amount('first', 'Starting value', 1000), amount('last', 'Ending value', 1800), years], ({ first, last, years }) => ({ CAGR: precision(100 * ((last / nonzero(first)) ** (1 / years) - 1)) + '%' }));
calc('sip-calculator', 'Estimate the future value of a monthly investment plan.', [amount('monthly', 'Monthly contribution', 100), rate, years], ({ monthly, rate, years }) => {
  const r = rate / 1200, n = years * 12;
  const total = r ? monthly * ((1 + r) ** n - 1) / r : monthly * n;
  return { Contributions: monthly * n, 'Final balance': total, Growth: total - monthly * n };
});
calc('inflation-calculator', 'Compare future price and present purchasing power.', [principal, rate, years], ({ principal, rate, years }) => ({ 'Future price': interest(principal, rate / 100, years), 'Present purchasing power': principal / (1 + rate / 100) ** years }));
calc('savings-goal', 'Estimate monthly deposits required to reach a savings goal.', [amount('target', 'Goal', 10000), principal, rate, years], ({ target, principal, rate, years }) => {
  const r = rate / 1200, n = years * 12;
  const remaining = Math.max(0, target - interest(principal, r, n));
  return { 'Monthly deposit': r ? remaining * r / ((1 + r) ** n - 1) : remaining / n };
});
calc('rule-of-72', 'Estimate doubling time and compare with exact annual compounding.', [['rate', 'Annual rate (%)', 6, .001]], ({ rate }) => ({ 'Rule of 72 (years)': 72 / rate, 'Exact (years)': Math.log(2) / Math.log(1 + rate / 100) }));
for (const id of ['loan-calculator', 'emi-calculator', 'mortgage-calculator']) {
  calc(id, 'Calculate fixed loan repayments, interest and total cost.', [amount('principal', id === 'mortgage-calculator' ? 'Property price' : 'Loan amount', id === 'mortgage-calculator' ? 360000 : 20000), ...(id === 'mortgage-calculator' ? [amount('down', 'Down payment', 72000)] : []), rate, years], ({ principal, rate, years, down = 0 }) => {
    const loan = Math.max(0, principal - down), r = rate / 1200, n = Math.max(1, Math.round(years * 12));
    const payment = r ? loan * r / (1 - (1 + r) ** -n) : loan / n;
    return { 'Monthly payment': payment, 'Total payments': n * payment, 'Total interest': n * payment - loan, Months: n };
  });
}
calc('discount-calculator', 'Apply a percentage discount and calculate the savings.', [amount('price', 'Original price', 100), ['rate', 'Discount (%)', 15, 0, 100]], ({ price, rate }) => ({ 'Final price': price * (1 - rate / 100), Savings: price * rate / 100 }));
calc('tip-calculator', 'Calculate a tip and divide a bill among people.', [amount('price', 'Bill', 80), ['rate', 'Tip (%)', 18, 0], ['people', 'People', 2, 1]], ({ price, rate, people }) => ({ Tip: price * rate / 100, Total: price * (1 + rate / 100), 'Per person': price * (1 + rate / 100) / people }));
calc('split-bill', 'Divide a total among a group and show any remainder in cents.', [amount('price', 'Total', 100), ['people', 'People', 3, 1]], ({ price, people }) => {
  if (!Number.isSafeInteger(people)) throw new Error('Enter a whole number of people.');
  const cents = Math.round(price * 100);
  return { 'Base share': Math.floor(cents / people) / 100, 'People paying one extra cent': cents % people };
});
calc('unit-price', 'Compare cost per unit between two products.', [amount('a', 'First price', 7), ['aCount', 'First quantity', 4, .000001], amount('b', 'Second price', 12), ['bCount', 'Second quantity', 8, .000001]], ({ a, aCount, b, bCount }) => ({ 'First per unit': a / aCount, 'Second per unit': b / bCount, Lower: a / aCount === b / bCount ? 'Equal' : a / aCount < b / bCount ? 'First' : 'Second' }));
calc('vat-calculator', 'Calculate VAT-inclusive and VAT-exclusive amounts.', [amount('price', 'Price', 100), ['rate', 'VAT (%)', 20, 0]], ({ price, rate }) => ({ 'Tax added': price * rate / 100, 'Gross from net': price * (1 + rate / 100), 'Net from gross': price / (1 + rate / 100) }));
calc('fuel-cost-calculator', 'Estimate fuel consumption and trip cost.', [amount('distance', 'Distance (km)', 200), amount('economy', 'Liters per 100 km', 7.5), amount('price', 'Price per liter', 1.6)], ({ distance, economy, price }) => ({ Liters: distance * economy / 100, Cost: distance * economy * price / 100 }));
calc('electricity-cost-calculator', 'Estimate energy use and electricity cost.', [amount('watts', 'Watts', 150), ['hours', 'Hours per day', 8, 0, 24], amount('days', 'Days', 30), amount('price', 'Price per kWh', .17)], ({ watts, hours, days, price }) => ({ kWh: watts * hours * days / 1000, Cost: watts * hours * days * price / 1000 }));

const listField = text('input', 'Numbers', '10, 20, 30, 40');
tools['average-calculator'] = tool('Calculate the mean, median and range of a number list.', [listField], ({ input }) => {
  const list = parseList(input);
  const result = statistics(list);
  return stats({ Count: list.length, Mean: result.mean, Median: result.percentile(50), Minimum: result.sorted[0], Maximum: result.sorted.at(-1) });
}, { live: true, auto: true });
tools['weighted-average'] = tool('Calculate a weighted mean from matching values and weights.', [listField, text('weights', 'Weights', '1, 1, 2, 1')], ({ input, weights }) => {
  const values = parseList(input), factors = parseList(weights);
  if (values.length !== factors.length) throw new Error('Use the same number of values and weights.');
  return stats({ 'Weighted average': values.reduce((sum, value, i) => sum + value * factors[i], 0) / nonzero(factors.reduce((sum, value) => sum + value, 0)) });
}, { live: true, auto: true });
const integer = (id, label, value, min, max) => number(id, label, value, { min, max });
tools['prime-checker'] = tool('Check whether a whole number is prime and show its smallest factor.', [integer('value', 'Whole number', 97, 0, 1e12)], ({ value }) => {
  let factor = value < 2 ? value : 0;
  for (let i = 2; factor === 0 && i * i <= value; i++) if (value % i === 0) factor = i;
  return stats({ Number: value, Prime: value >= 2 && factor === 0 ? 'Yes' : 'No', 'Smallest factor': factor >= 2 ? factor : '—' });
}, { auto: true, live: true });
tools['gcd-lcm'] = tool('Calculate the greatest common divisor and least common multiple exactly.', [field('a', 'First integer', '48'), field('b', 'Second integer', '18')], ({ a, b }) => {
  const first = BigInt(a), second = BigInt(b);
  let x = first < 0n ? -first : first;
  let y = second < 0n ? -second : second;
  while (y) [x, y] = [y, x % y];
  const multiple = x ? first / x * second : 0n;
  return stats({ GCD: x.toString(), LCM: (multiple < 0n ? -multiple : multiple).toString() });
}, { auto: true, live: true });
tools['factorial-calculator'] = tool('Calculate the factorial of a nonnegative integer exactly.', [integer('value', 'Integer', 10, 0, 5000)], ({ value }) => {
  let factorial = 1n;
  for (let i = 2; i <= value; i++) factorial *= BigInt(i);
  return factorial.toString();
});
calc('exponent-calculator', 'Raise a base to a power.', [['base', 'Base', 2], ['power', 'Exponent', 10]], ({ base, power }) => ({ Result: base ** power }));
calc('logarithm-calculator', 'Find the logarithm of a positive value in any positive base other than one.', [['value', 'Number', 1000, .000001], ['base', 'Base', 10, .000001]], ({ value, base }) => ({ Logarithm: Math.log(value) / nonzero(Math.log(base)) }));
calc('modulo-calculator', 'Calculate remainder and nonnegative modulo.', [['a', 'Dividend', -17], ['b', 'Divisor', 5]], ({ a, b }) => ({ Remainder: a % nonzero(b), Modulo: (a % Math.abs(b) + Math.abs(b)) % Math.abs(b) }));
calc('quadratic-solver', 'Solve ax² + bx + c = 0, including complex roots.', [['a', 'A', 1], ['b', 'B', -5], ['c', 'C', 6]], ({ a, b, c }) => {
  const d = b * b - 4 * nonzero(a) * c;
  return d < 0 ? { Discriminant: d, Roots: `${precision(-b / (2 * a))} ± ${precision(Math.sqrt(-d) / Math.abs(2 * a))}i` } : { Discriminant: d, 'First root': (-b + Math.sqrt(d)) / (2 * a), 'Second root': (-b - Math.sqrt(d)) / (2 * a) };
});
tools['fraction-calculator'] = tool('Add, subtract, multiply or divide fractions and reduce the result.', [field('a', 'First fraction', '1/2'), choice('op', 'Operation', ['+', '−', '×', '÷']), field('b', 'Second fraction', '2/3')], ({ a, op, b }) => {
  const split = value => {
    if (!/^[+-]?\d+(?:\s*\/\s*[+-]?\d+)?$/.test(value.trim())) throw new Error('Enter fractions like 3/4.');
    const [n, d = 1] = value.split('/').map(Number);
    return [n, nonzero(d)];
  };
  const [n, d] = split(a), [m, e] = split(b);
  let numerator = op === '×' ? n * m : op === '÷' ? n * e : n * e + (op === '−' ? -m : m) * d;
  let denominator = nonzero(op === '÷' ? d * m : d * e);
  const factor = gcd(numerator, denominator);
  numerator /= factor;
  denominator /= factor;
  if (denominator < 0) { numerator = -numerator; denominator = -denominator; }
  return stats({ Fraction: `${numerator}/${denominator}`, Decimal: numerator / denominator });
}, { auto: true, live: true });
for (const id of ['scientific-calculator', 'scientific-calculator-pro']) {
  tools[id] = tool('Evaluate arithmetic with powers, parentheses and trigonometric functions.', [text('input', 'Expression', 'sqrt(64) + sin(PI / 2)'), toggle('degrees', 'Use degrees for trigonometry')], async ({ input, degrees }) => {
    const { Parser } = await import('expr-eval-fork');
    const parser = new Parser({ allowMemberAccess: false, operators: { assignment: false, comparison: false, in: false } });
    if (input.length > 5000) throw new Error('Shorten the expression.');
    if (degrees) for (const key of ['sin', 'cos', 'tan']) parser.unaryOps[key] = value => Math[key](value * Math.PI / 180);
    const value = parser.evaluate(input);
    return stats({ Result: String(precision(Number(value))) });
  });
}

const dateField = (id, label, value) => field(id, label, value, 'date');
const dayMs = 86400000;
const dateOnly = value => {
  const date = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== value) throw new Error('Enter a valid calendar date.');
  return date;
};
const today = new Date().toISOString().slice(0, 10);
const dateRange = [dateField('start', 'Start date', '2026-01-01'), dateField('end', 'End date', today)];
tools['date-difference'] = tool('Measure the calendar days and weeks between dates.', dateRange, ({ start, end }) => {
  const diff = (dateOnly(end) - dateOnly(start)) / dayMs;
  return stats({ Days: diff, Weeks: diff / 7 });
}, { auto: true, live: true });
tools['working-days'] = tool('Count weekdays in the inclusive date range, optionally excluding holidays.', [...dateRange, text('holidays', 'Holiday dates, one per line')], ({ start, end, holidays }) => {
  let cursor = +dateOnly(start), limit = +dateOnly(end);
  if (cursor > limit || (limit - cursor) / dayMs > 100000) throw new Error('Enter an ordered date range under 100,000 days.');
  const skip = new Set(holidays.trim().split(/\s+/).filter(Boolean).map(value => +dateOnly(value)));
  let count = 0;
  for (; cursor <= limit; cursor += dayMs) {
    const weekday = new Date(cursor).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !skip.has(cursor)) count++;
  }
  return stats({ Weekdays: count });
});
tools['add-days'] = tool('Add or subtract calendar days.', [dateField('start', 'Start date', today), integer('days', 'Days', 30, -100000, 100000)], ({ start, days }) => stats({ Date: new Date(+dateOnly(start) + days * dayMs).toISOString().slice(0, 10) }), { auto: true, live: true });
tools['week-number'] = tool('Find the ISO week number and week-year for a calendar date.', [dateField('start', 'Date', today)], ({ start }) => {
  const date = dateOnly(start);
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const year = date.getUTCFullYear();
  return stats({ Year: year, Week: Math.ceil(((date - Date.UTC(year, 0, 1)) / dayMs + 1) / 7) });
}, { auto: true, live: true });
tools['age-calculator'] = tool('Calculate elapsed years and calendar days between two dates.', [dateField('start', 'Birth date', '1990-01-01'), dateField('end', 'As of', today)], ({ start, end }) => {
  const birth = dateOnly(start), when = dateOnly(end);
  if (when < birth) throw new Error('The ending date precedes the birth date.');
  let years = when.getUTCFullYear() - birth.getUTCFullYear();
  if (end.slice(5) < start.slice(5)) years--;
  return stats({ 'Completed years': years, 'Total days': (when - birth) / dayMs });
}, { auto: true, live: true });
tools['relative-time'] = tool('Describe how far a timestamp is from the current time.', [field('date', 'Date and time (ISO)', today + 'T12:00:00Z')], ({ date }) => {
  const seconds = (new Date(date) - Date.now()) / 1000;
  if (!Number.isFinite(seconds)) throw new Error('Enter a valid date and time.');
  const [unit, divisor] = [['year', 31557600], ['month', 2629800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]].find(([, scale]) => Math.abs(seconds) >= scale) || ['second', 1];
  return new Intl.RelativeTimeFormat('en', { numeric: 'auto' }).format(Math.round(seconds / divisor), unit);
});
const zones = ['UTC', ...Intl.supportedValuesOf('timeZone')];
tools['timezone-converter'] = tool('View an instant in another IANA time zone. Include the source offset.', [field('input', 'ISO date with offset', '2026-01-01T12:00:00-06:00'), choice('zone', 'Destination zone', zones, 'America/Chicago')], ({ input, zone }) => {
  const date = new Date(input);
  if (!Number.isFinite(+date)) throw new Error('Enter a valid ISO date with an offset.');
  return stats({ UTC: date.toISOString(), [zone]: new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'full', timeStyle: 'long' }).format(date) });
});
function parseClock(value) {
  if (!/^\d+(?::\d{1,2}){1,2}$/.test(value.trim())) throw new Error('Enter durations like 1:25:00 or 5:30.');
  const parts = value.split(':').map(Number).reverse();
  if (parts.slice(0, -1).some(value => value > 59)) throw new Error('Minutes and seconds must be below 60.');
  return parts.reduce((total, value, i) => total + value * 60 ** i, 0);
}
const clock = seconds => (seconds < 0 ? '−' : '') + [Math.floor(Math.abs(seconds) / 3600), Math.floor(Math.abs(seconds) / 60) % 60, Math.floor(Math.abs(seconds)) % 60].map(value => String(value).padStart(2, '0')).join(':');
for (const id of ['time-calculator', 'duration-calculator']) tools[id] = tool('Add or subtract durations in hours, minutes and seconds.', [field('a', 'First duration', '1:15:00'), choice('op', 'Operation', ['Add', 'Subtract'], id === 'duration-calculator' ? 'Subtract' : 'Add'), field('b', 'Second duration', '0:22:30')], ({ a, op, b }) => {
  const seconds = parseClock(a) + parseClock(b) * (op === 'Add' ? 1 : -1);
  return stats({ Duration: clock(seconds), Seconds: seconds, Hours: seconds / 3600 });
}, { auto: true, live: true });
tools['pace-calculator'] = tool('Calculate pace and speed from elapsed time and distance.', [field('time', 'Elapsed (h:mm:ss)', '0:25:00'), num('distance', 'Distance (km)', 5, .000001)], ({ time, distance }) => {
  const seconds = nonzero(parseClock(time));
  return stats({ 'Pace per km': clock(seconds / distance), 'Pace per mile': clock(seconds / distance * 1.609344), 'Speed (km/h)': 3600 * distance / seconds });
}, { auto: true, live: true });
calc('bmi-calculator', 'Calculate the body mass index formula for metric inputs.', [['weight', 'Weight (kg)', 70, 1], ['height', 'Height (cm)', 175, 1]], ({ weight, height }) => ({ BMI: weight / (height / 100) ** 2 }));
calc('calorie-calculator', 'Estimate energy needs with the Mifflin–St Jeor equation and an activity multiplier.', [['weight', 'Weight (kg)', 70, 1], ['height', 'Height (cm)', 175, 1], ['age', 'Age (years)', 30, 18], choice('formula', 'Equation constant', [['-161', 'Female (−161)'], ['5', 'Male (+5)']]), ['activity', 'Activity multiplier', 1.2, 1, 3]], ({ weight, height, age, formula, activity }) => {
  const base = weight * 10 + height * 6.25 - age * 5 + Number(formula);
  return { 'Resting kcal/day': Math.round(base), 'Estimated kcal/day': Math.round(base * activity) };
});
for (const [id, widget, description] of [
  ['world-clock', 'world-clock', 'Track the current time in a selected zone.'],
  ['stopwatch', 'stopwatch', 'Measure elapsed time and capture lap times.'],
  ['timer', 'timer', 'Start, pause and reset a countdown.'],
  ['countdown-timer', 'countdown-timer', 'Count down to zero from a custom duration.'],
  ['pomodoro-timer', 'pomodoro-timer', 'Time a work session or a short break.'],
  ['metronome', 'metronome', 'Play an adjustable tempo click.'],
]) tools[id] = tool(description, [], null, { widget });

tools['random-number'] = tool('Draw uniformly random whole numbers from an inclusive range.', [integer('min', 'Minimum', 1, -2e9, 2e9), integer('max', 'Maximum', 100, -2e9, 2e9), integer('count', 'Quantity', 5, 1, 1000)], ({ min, max, count }) => Array.from({ length: count }, () => min + randomInt(max - min + 1)).join('\n'));
tools['random-color'] = tool('Generate random HEX colors.', [integer('count', 'Quantity', 6, 1, 100)], ({ count }) => {
  const swatches = Array.from({ length: count }, () => '#' + randomInt(16777216).toString(16).padStart(6, '0'));
  return { swatches, text: swatches.join('\n') };
});
tools['random-name'] = tool('Pick names from a sample pool or your own list.', [text('input', 'Name list', mockNames.join('\n')), integer('count', 'Quantity', 3, 1, 300)], ({ input, count }) => {
  const names = input.split('\n').map(value => value.trim()).filter(Boolean);
  return Array.from({ length: count }, () => names[randomInt(names.length)]).join('\n');
});
tools['random-picker'] = tool('Select items at random from a list.', [text('input', 'Items, one per line'), integer('count', 'Picks', 1, 1, 1000), toggle('unique', 'Pick without replacement', true)], ({ input, count, unique }) => {
  const list = input.split('\n').map(value => value.trim()).filter(Boolean);
  if (!list.length || unique && count > list.length) throw new Error('Add enough items for the number of picks.');
  return Array.from({ length: count }, () => unique ? list.splice(randomInt(list.length), 1)[0] : list[randomInt(list.length)]).join('\n');
});
tools['dice-roller'] = tool('Roll any number of dice with a configurable side count.', [integer('sides', 'Sides', 6, 2, 1000000), integer('count', 'Dice', 2, 1, 1000)], ({ sides, count }) => {
  const rolls = Array.from({ length: count }, () => randomInt(sides) + 1);
  return { stats: { Total: rolls.reduce((sum, value) => sum + value, 0), Rolls: count }, text: rolls.join(', ') };
});
tools['number-base-converter'] = tool('Convert arbitrary-size integers between bases 2 through 36.', [field('input', 'Number', '255'), integer('from', 'Source base', 10, 2, 36), integer('to', 'Output base', 16, 2, 36)], ({ input, from, to }) => {
  const value = input.trim().toLowerCase();
  if (!/^[+-]?[0-9a-z]+$/.test(value)) throw new Error('Enter a whole number.');
  let parsed = 0n;
  for (const char of value.replace(/^[+-]/, '')) {
    const digit = parseInt(char, 36);
    if (digit >= from) throw new Error('The source base does not support ' + char + '.');
    parsed = parsed * BigInt(from) + BigInt(digit);
  }
  return (value.startsWith('-') ? -parsed : parsed).toString(to).toUpperCase();
}, { auto: true, live: true });
const romans = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
function roman(n) {
  if (!Number.isInteger(n) || n < 1 || n > 3999) throw new Error('Enter an integer from 1 through 3999.');
  return romans.map(([value, letter]) => { const count = Math.floor(n / value); n %= value; return letter.repeat(count); }).join('');
}
tools['roman-numerals'] = tool('Convert whole numbers and canonical Roman numerals.', [field('input', 'Number or Roman numeral', '2026')], ({ input }) => {
  const value = input.trim().toUpperCase();
  if (/^\d+$/.test(value)) return roman(Number(value));
  if (!/^[MDCLXVI]+$/.test(value)) throw new Error('Enter a number or Roman numeral.');
  const entries = value.match(/CM|CD|XC|XL|IX|IV|[MDCLXVI]/g);
  const decimal = entries.reduce((sum, item) => sum + romans.find(([, label]) => label === item)[0], 0);
  if (roman(decimal) !== value) throw new Error('Enter a canonical Roman numeral.');
  return String(decimal);
}, { auto: true, live: true });

const basic = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const tens = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
function spell(n) {
  if (n < 0) return 'minus ' + spell(-n);
  if (n < 20) return basic[n];
  if (n < 100) return tens[Math.floor(n / 10)] + (n % 10 ? '-' + spell(n % 10) : '');
  for (const [divider, unit] of [[1e15, 'quadrillion'], [1e12, 'trillion'], [1e9, 'billion'], [1e6, 'million'], [1e3, 'thousand'], [100, 'hundred']]) {
    if (n >= divider) return spell(Math.floor(n / divider)) + ' ' + unit + (n % divider ? ' ' + spell(n % divider) : '');
  }
}
for (const id of ['number-to-words', 'amount-in-words']) tools[id] = tool('Spell out a decimal number or currency amount in English.', [field('input', 'Amount', '1234.56'), ...(id === 'amount-in-words' ? [choice('currency', 'Currency', ['USD', 'EUR', 'GBP'])] : [])], ({ input, currency }) => {
  const value = input.trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(value)) throw new Error('Use digits and a decimal point.');
  const [whole, decimals] = value.replace(/^[+-]/, '').split('.');
  const amount = Number(whole);
  if (!Number.isSafeInteger(amount)) throw new Error('Enter a whole portion below 9 quadrillion.');
  const minor = Number((decimals || '').padEnd(2, '0').slice(0, 2));
  const names = { USD: ['dollar', 'cent'], EUR: ['euro', 'cent'], GBP: ['pound', 'penny'] }[currency];
  return (value.startsWith('-') ? 'minus ' : '') + spell(amount) + (names ? ` ${names[0]}${amount === 1 ? '' : 's'} and ${spell(minor)} ${currency === 'GBP' && minor !== 1 ? 'pence' : names[1] + (minor === 1 ? '' : 's')}` : decimals ? ' point ' + [...decimals].map(digit => basic[Number(digit)]).join(' ') : '');
}, { auto: true, live: true });

async function qrResult(value, level, width) {
  if (!value.trim()) throw new Error('Enter content for the QR code.');
  const { default: QRCode } = await import('qrcode');
  const code = QRCode.create(value, { errorCorrectionLevel: level });
  const margin = 4, side = code.modules.size + margin * 2;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}" shape-rendering="crispEdges"><rect width="${side}" height="${side}" fill="white"/><path d="${code.modules.data.reduce((path, dot, i) => dot ? path + `M${i % code.modules.size + margin} ${Math.floor(i / code.modules.size) + margin}h1v1h-1z` : path, '')}" fill="black"/></svg>`;
  const url = await QRCode.toDataURL(value, { width, margin, errorCorrectionLevel: level });
  const png = Uint8Array.from(atob(url.split(',')[1]), char => char.charCodeAt(0));
  return { files: [download('qrcode.png', png, 'image/png'), download('qrcode.svg', svg, 'image/svg+xml')] };
}
const qrOptions = [choice('level', 'Error correction', ['L', 'M', 'Q', 'H'], 'M'), integer('width', 'PNG size', 384, 96, 2048)];
const wifiEscape = value => value.replace(/[\\;,:"]/g, '\\$&');
tools['qr-generator'] = tool('Generate a QR code from text or a URL with PNG and SVG output.', [text('input', 'Text or URL'), ...qrOptions], ({ input, level, width }) => qrResult(input, level, width));
tools['wifi-qr'] = tool('Generate a QR code for joining a Wi-Fi network.', [field('ssid', 'Network name'), field('pass', 'Network password', '', 'password'), choice('auth', 'Authentication', ['WPA', 'WEP', 'nopass']), toggle('hidden', 'Hidden network'), ...qrOptions], ({ ssid, pass, auth, hidden, level, width }) => {
  if (!ssid.trim()) throw new Error('Enter the network name.');
  return qrResult(`WIFI:T:${auth};S:${wifiEscape(ssid)};P:${wifiEscape(pass)};H:${hidden};;`, level, width);
});
tools['vcard-qr'] = tool('Generate a QR code that saves contact information.', [field('name', 'Full name'), field('email', 'Email'), field('phone', 'Phone'), field('org', 'Organization'), ...qrOptions], ({ name, email, phone, org, level, width }) => {
  if (!name.trim()) throw new Error('Enter a name for the card.');
  return qrResult(`BEGIN:VCARD\r\nVERSION:3.0\r\nN:${wifiEscape(name)};;;;\r\nFN:${wifiEscape(name)}\r\nORG:${wifiEscape(org)}\r\nTEL:${wifiEscape(phone)}\r\nEMAIL:${wifiEscape(email)}\r\nEND:VCARD\r\n`, level, width);
});
tools['qr-scanner'] = tool('Read a QR code from a local image.', [files('image/*')], async ({ files }) => {
  const file = requireFile(files, 'QR image');
  const img = await imageOf(file);
  try {
    const canvas = imageCanvas(img);
    const { BrowserQRCodeReader } = await import('@zxing/browser');
    return new BrowserQRCodeReader().decodeFromCanvas(canvas).getText();
  } catch { throw new Error('No QR code was found in the image.'); }
  finally { img.close?.(); }
});
for (const [id, mode] of [['barcode-generator', 'code128'], ['ean-barcode', 'ean13'], ['upc-barcode', 'upca']]) {
  tools[id] = tool('Generate a printable linear barcode.', [field('input', 'Value', mode === 'ean13' ? '590123412345' : mode === 'upca' ? '03600029145' : 'LOCALKIT'), choice('type', 'Symbology', [['code128', 'Code 128'], ['code39', 'Code 39'], ['ean13', 'EAN-13'], ['upca', 'UPC-A']], mode), toggle('caption', 'Print human-readable text', true)], async ({ input, type, caption }) => {
    if (!input.trim()) throw new Error('Enter a barcode value.');
    const { default: bwip } = await import('bwip-js');
    const svg = bwip.toSVG({ bcid: type, text: input.trim(), scale: 3, height: 15, includetext: caption, textxalign: 'center', backgroundcolor: 'ffffff', padding: 8 });
    return { files: [download(type + '.svg', svg, 'image/svg+xml')] };
  });
}
