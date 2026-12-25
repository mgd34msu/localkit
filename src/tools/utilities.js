import { text, field, files, number, choice, toggle, tool, download, randomInt, requireFile, freshField, localDate, todayField } from './schema.js';
import { statistics, mockNames } from './data.js';
import { imageOf, imageCanvas } from './images.js';
import { decimalUnits, extent, fromUnits, isBlank, readNumberList, sumNumbers, tidyNumber } from '../shared/numbers.js';
import { withFileText } from '../shared/decode.js';
import { currentZone, upgradeZones, zoneNames } from '../shared/time-zones.js';

// These parts load with the first run that uses them, because every page loads this file.
let pdfText;
const needPdfText = async () => { ({ pdfText } = await import('../shared/pdf-text.js')); };
let localZone, readCalendar, readLocal, toLocal, writeCalendar;
const needIcs = async () => { ({ localZone, readCalendar, readLocal, toLocal, writeCalendar } = await import('../shared/ics.js')); };

export const tools = {};
const num = (key, label, value, min, max) => number(key, label, value, { min, max, step: 'any' });
const shown = value => {
  if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('These numbers have no result, or it is too large to show.');
  return tidyNumber(value);
};
const percent = value => shown(value) + '%';
const stats = entries => ({ stats: Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, shown(value)])) });
function calc(id, description, keys, run) {
  tools[id] = tool(description, keys.map(key => Array.isArray(key) ? num(...key) : key), values => {
    const results = {}, notes = new Map();
    let refused;
    for (const [key, value] of Object.entries(run(values))) {
      try { results[key] = shown(typeof value === 'function' ? value() : value); }
      catch (error) {
        if (!error.zero) throw error;
        refused ??= error;
        notes.set(error.zero, [...notes.get(error.zero) || [], key.toLowerCase()]);
      }
    }
    if (refused && !Object.keys(results).length) throw refused;
    return { stats: results, ...(refused && { note: [...notes].map(([zero, missing]) => `${zero} to see the ${missing.join(' and ')}.`).join(' ') }) };
  }, { live: true, auto: true, action: 'Calculate' });
}
// Refuses a 0 where it would be a divisor: nonzero({ 'Label of the field': value }). A result of calc() that needs this is
// a function, so that the other results are still shown.
const nonzero = divisors => {
  const labels = Object.keys(divisors).filter(label => divisors[label] === 0), zero = `Enter a number other than 0 for ${labels.join(' and ')}`;
  if (labels.length) throw Object.assign(new Error(zero + '.'), { zero });
};
const divide = (value, label, divisor) => { nonzero({ [label]: divisor }); return value / divisor; };

const units = {
  Length: { Meter: 1, Kilometer: 1000, Centimeter: .01, Millimeter: .001, Micrometer: 1e-6, Inch: .0254, Foot: .3048, Yard: .9144, Mile: 1609.344, 'Nautical mile': 1852 },
  Weight: { Kilogram: 1, Gram: .001, Milligram: 1e-6, 'Metric ton': 1000, Ounce: .028349523125, Pound: .45359237, Stone: 6.35029318 },
  Temperature: { Celsius: 1, Fahrenheit: 1, Kelvin: 1 },
  Speed: { 'Meters per second': 1, 'Kilometers per hour': 1 / 3.6, 'Miles per hour': .44704, Knot: 1852 / 3600, 'Feet per second': .3048 },
  Area: { 'Square meter': 1, 'Square kilometer': 1e6, 'Square centimeter': .0001, 'Square foot': .09290304, 'Square inch': .00064516, 'Square mile': 2589988.110336, Acre: 4046.8564224, Hectare: 10000 },
  Volume: { Liter: 1, Milliliter: .001, 'Cubic meter': 1000, 'US gallon': 3.785411784, 'US quart': .946352946, 'US cup': .2365882365, 'US fluid ounce': .0295735295625, 'Imperial gallon': 4.54609, 'US tablespoon': .01478676478125 },
  Data: { Byte: 1, Bit: .125, KB: 1000, MB: 1e6, GB: 1e9, TB: 1e12, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4 },
  Time: { Second: 1, Millisecond: .001, Minute: 60, Hour: 3600, Day: 86400, Week: 604800 },
  Pressure: { Pascal: 1, Kilopascal: 1000, Bar: 100000, Atmosphere: 101325, PSI: 6894.757293168361 },
  Energy: { Joule: 1, Kilojoule: 1000, Calorie: 4.184, Kilocalorie: 4184, 'Watt-hour': 3600, 'Kilowatt-hour': 3600000 },
};
for (const [id, category, about] of [
  ['unit-converter', null, 'Convert length, weight, temperature, speed, area, volume, data, time, pressure and energy units.'],
  ['length-converter', 'Length', 'Convert meters, kilometers, centimeters, inches, feet, yards and miles.'],
  ['weight-converter', 'Weight', 'Convert kilograms, grams, pounds, ounces, stones and metric tons.'],
  ['temperature-converter', 'Temperature', 'Convert degrees between Celsius, Fahrenheit and Kelvin.'],
  ['speed-converter', 'Speed', 'Convert km/h, mph, knots, meters per second and feet per second.'],
  ['area-converter', 'Area', 'Convert square meters, square feet, acres, hectares and square miles.'],
  ['volume-converter', 'Volume', 'Convert liters, milliliters, gallons, quarts, cups, fluid ounces and cubic meters.'],
  ['bytes-converter', 'Data', 'Convert data sizes between bits, bytes, KB, MB, GB, TB and KiB, MiB, GiB, TiB.'],
]) {
  const list = category ? Object.keys(units[category]) : Object.entries(units).flatMap(([group, values]) => Object.keys(values).map(unit => [group + '/' + unit, group + ' · ' + unit]));
  const defaults = category ? [list[0], list[1]] : [list[0][0], list[1][0]];
  calc(id, about, [num('value', 'Value', 1), choice('from', 'From', list, defaults[0]), choice('to', 'To', list, defaults[1])], ({ value, from, to }) => {
    const [source, a] = category ? [category, from] : from.split('/');
    const [target, b] = category ? [category, to] : to.split('/');
    if (source !== target) throw new Error('Choose units from the same category.');
    const celsius = a === 'Fahrenheit' ? (value - 32) * 5 / 9 : a === 'Kelvin' ? value - 273.15 : value;
    if (source === 'Temperature' && celsius < -273.15 - 1e-9) throw new Error('This is below absolute zero, the lowest possible temperature.');
    const result = source !== 'Temperature' ? value * units[source][a] / units[source][b] : b === 'Fahrenheit' ? celsius * 9 / 5 + 32 : b === 'Kelvin' ? celsius + 273.15 : celsius;
    return { [b]: result };
  });
}

calc('percentage-calculator', 'Find a percentage of a value, or the share one value represents.', [['of', 'Whole', 250], ['part', 'Percentage or part', 15]], ({ of, part }) => ({ 'Percentage of whole': of * part / 100, 'Part as a percentage': () => percent(divide(100 * part, 'Whole', of)) }));
calc('percentage-change', 'Calculate the increase or decrease from one value to another, as an amount and in percent.', [['from', 'Original', 100], ['to', 'New', 125]], ({ from, to }) => ({ Change: to - from, 'Percent change': () => percent(divide(100 * (to - from), 'Original', Math.abs(from))) }));
const gcd = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b) [a, b] = [b, a % b]; return a; };
calc('ratio-calculator', 'Simplify a ratio of two whole numbers to its lowest terms and show it as a decimal.', [['a', 'First part', 16], ['b', 'Second part', 9]], ({ a, b }) => {
  if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b)) throw new Error('Use whole numbers.');
  const factor = gcd(a, b);
  return { ...(factor && { Ratio: `${a / factor}:${b / factor}` }), Decimal: () => divide(a, 'Second part', b) };
});
calc('aspect-ratio', 'Find the ratio of a width and height, such as 16:9, and the new height for another width.', [['width', 'Original width', 1920, 1], ['height', 'Original height', 1080, 1], ['target', 'New width', 1280, 1]], ({ width, height, target }) => {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) throw new Error('Use whole-number source dimensions.');
  const factor = gcd(width, height);
  return { Ratio: `${width / factor}:${height / factor}`, 'New height': target * height / width };
});
calc('proportion-calculator', 'Solve a proportion A/B = C/X for the missing value (rule of three, cross multiplication).', [['a', 'A', 4], ['b', 'B', 10], ['c', 'C', 8]], ({ a, b, c }) => {
  nonzero({ A: a, B: b });
  return { X: b * c / a };
});
calc('dpi-calculator', 'Calculate the print size in inches and centimeters from pixels and DPI.', [['width', 'Pixel width', 3000, 1], ['height', 'Pixel height', 2400, 1], ['ppi', 'Dots per inch', 300, 1]], ({ width, height, ppi }) => ({ 'Width (in)': width / ppi, 'Height (in)': height / ppi, 'Width (cm)': width / ppi * 2.54, 'Height (cm)': height / ppi * 2.54 }));
calc('resolution-calculator', 'Calculate pixel count, megapixels and aspect ratio.', [['width', 'Width', 1920, 1], ['height', 'Height', 1080, 1]], ({ width, height }) => ({ Pixels: width * height, Megapixels: width * height / 1e6, 'Aspect ratio': width / height }));
// `px` holds the value to convert, in the chosen unit.
calc('px-to-rem', 'Convert between pixels, rem and em.', [choice('unit', 'The value is in', ['px', 'rem', 'em']), ['px', 'Value', 24], ['base', 'Root font size (px)', 16, 1], ['parent', 'Parent font size for em (px)', 16, 1]], ({ unit, px: value, base, parent = 16 }) => {
  const pixels = value * (unit === 'rem' ? base : unit === 'em' ? parent : 1);
  return { Pixels: pixels, REM: pixels / base, EM: pixels / parent };
});
tools['px-to-rem'].upgrade = values => ({ unit: 'px', parent: 16, ...values });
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
// The total of n payments of 1 that each earn the rate r per period afterwards.
const annuity = (r, n) => r ? Math.expm1(n * Math.log1p(r)) / r : n;
calc('compound-interest', 'Estimate balance growth with compound interest and periodic contributions.', [principal, rate, years, amount('contribution', 'Monthly contribution', 100), ['frequency', 'Compounds per year', 12, 1, 365]], ({ principal, rate, years, contribution, frequency }) => {
  const annual = rate / 100;
  const aligned = Math.expm1(frequency / 12 * Math.log1p(annual / frequency));
  const total = interest(principal, annual / frequency, years * frequency) + contribution * annuity(aligned, years * 12);
  const deposits = principal + contribution * years * 12;
  return { 'Final balance': total, 'Total deposits': deposits, Interest: total - deposits };
});
calc('simple-interest', 'Estimate interest without compounding.', [principal, rate, years], ({ principal, rate, years }) => ({ Interest: principal * rate / 100 * years, Balance: principal * (1 + rate / 100 * years) }));
calc('cagr-calculator', 'Calculate the compound annual growth rate between a starting and an ending value.', [amount('first', 'Starting value', 1000), amount('last', 'Ending value', 1800), years], ({ first, last, years }) => ({ CAGR: percent(100 * (divide(last, 'Starting value', first) ** (1 / years) - 1)) }));
calc('sip-calculator', 'Estimate the future value of a monthly investment plan.', [amount('monthly', 'Monthly contribution', 100), rate, years], ({ monthly, rate, years }) => {
  const r = rate / 1200, n = years * 12;
  const total = monthly * annuity(r, n);
  return { Contributions: monthly * n, 'Final balance': total, Growth: total - monthly * n };
});
calc('inflation-calculator', 'Estimate what a price will be after years of inflation and what the money will still buy.', [principal, rate, years], ({ principal, rate, years }) => ({ 'Future price': interest(principal, rate / 100, years), 'Present purchasing power': principal / (1 + rate / 100) ** years }));
calc('savings-goal', 'Calculate how much to put aside each month to reach a savings goal in time.', [amount('target', 'Goal', 10000), principal, rate, years], ({ target, principal, rate, years }) => {
  const r = rate / 1200, n = years * 12;
  const remaining = Math.max(0, target - interest(principal, r, n));
  return { 'Monthly deposit': remaining / annuity(r, n) };
});
calc('rule-of-72', 'Estimate how many years money takes to double at an interest rate, next to the exact time.', [['rate', 'Annual rate (%)', 6, .001]], ({ rate }) => ({ 'Rule of 72 (years)': 72 / rate, 'Exact (years)': Math.log(2) / Math.log1p(rate / 100) }));
for (const [id, about] of Object.entries({
  'loan-calculator': 'Calculate the monthly payment, total interest and total cost of a fixed-rate loan.',
  'emi-calculator': 'Calculate the equated monthly instalment (EMI) of a loan, its interest and total cost.',
  'mortgage-calculator': 'Calculate the monthly payment and interest of a home loan from the property price and down payment.',
})) {
  calc(id, about, [amount('principal', id === 'mortgage-calculator' ? 'Property price' : 'Loan amount', id === 'mortgage-calculator' ? 360000 : 20000), ...(id === 'mortgage-calculator' ? [amount('down', 'Down payment', 72000)] : []), rate, years], ({ principal, rate, years, down = 0 }) => {
    if (down > principal) throw new Error('The down payment is larger than the property price.');
    const loan = principal - down, r = rate / 1200, n = Math.max(1, Math.round(years * 12));
    const payment = r ? loan * r / -Math.expm1(-n * Math.log1p(r)) : loan / n;
    return { 'Monthly payment': payment, 'Total payments': n * payment, 'Total interest': n * payment - loan, Months: n };
  });
}
calc('discount-calculator', 'Calculate the sale price after a percentage discount and how much you save.', [amount('price', 'Original price', 100), ['rate', 'Discount (%)', 15, 0, 100]], ({ price, rate }) => ({ 'Final price': price * (1 - rate / 100), Savings: price * rate / 100 }));
calc('tip-calculator', 'Calculate a tip and divide a bill among people.', [amount('price', 'Bill', 80), ['rate', 'Tip (%)', 18, 0], ['people', 'People', 2, 1]], ({ price, rate, people }) => {
  if (!Number.isSafeInteger(people)) throw new Error('Enter a whole number of people.');
  return { Tip: price * rate / 100, Total: price * (1 + rate / 100), 'Per person': price * (1 + rate / 100) / people };
});
calc('split-bill', 'Divide a restaurant bill or another total among a group and show the remainder in cents.', [amount('price', 'Total', 100), ['people', 'People', 3, 1]], ({ price, people }) => {
  if (!Number.isSafeInteger(people)) throw new Error('Enter a whole number of people.');
  const cents = Math.round(price * 100);
  return { 'Base share': Math.floor(cents / people) / 100, 'People paying one extra cent': cents % people };
});
calc('unit-price', 'Compare two products by price per unit and show which one is cheaper.', [amount('a', 'First price', 7), ['aCount', 'First quantity', 4, .000001], amount('b', 'Second price', 12), ['bCount', 'Second quantity', 8, .000001]], ({ a, aCount, b, bCount }) => {
  const first = tidyNumber(a / aCount), second = tidyNumber(b / bCount);
  return { 'First per unit': first, 'Second per unit': second, Lower: first === second ? 'Equal' : first < second ? 'First' : 'Second' };
});
calc('vat-calculator', 'Add VAT, GST or sales tax to a price, or take the tax out of a price that includes it.', [amount('price', 'Price', 100), ['rate', 'VAT (%)', 20, 0]], ({ price, rate }) => ({ 'Tax added': price * rate / 100, 'Gross from net': price * (1 + rate / 100), 'Net from gross': price / (1 + rate / 100) }));
calc('fuel-cost-calculator', 'Estimate fuel consumption and trip cost.', [amount('distance', 'Distance (km)', 200), amount('economy', 'Liters per 100 km', 7.5), amount('price', 'Price per liter', 1.6)], ({ distance, economy, price }) => ({ Liters: distance * economy / 100, Cost: distance * economy * price / 100 }));
calc('electricity-cost-calculator', 'Estimate the energy use in kWh and the electricity cost of an appliance.', [amount('watts', 'Watts', 150), ['hours', 'Hours per day', 8, 0, 24], amount('days', 'Days', 30), amount('price', 'Price per kWh', .17)], ({ watts, hours, days, price }) => ({ kWh: watts * hours * days / 1000, Cost: watts * hours * days * price / 1000 }));

const listField = text('input', 'Numbers', '10, 20, 30, 40');
tools['average-calculator'] = tool('Calculate the average (mean), median, minimum and maximum of a list of numbers.', [listField], ({ input }) => {
  const { numbers: list, note } = readNumberList(input, { long: true });
  const result = statistics(list);
  return { ...stats({ Count: list.length, Mean: result.mean, Median: result.percentile(50), Minimum: result.sorted[0], Maximum: result.sorted.at(-1) }), note };
}, { live: true, auto: true });
tools['weighted-average'] = tool('Calculate a weighted mean from matching values and weights.', [listField, text('weights', 'Weights', '1, 1, 2, 1')], ({ input, weights }) => {
  const first = readNumberList(input), second = readNumberList(weights), values = first.numbers, factors = second.numbers;
  const note = [first.note && `Numbers: ${first.note}`, second.note && `Weights: ${second.note}`].filter(Boolean).join(' ') || undefined;
  if (values.length !== factors.length) throw new Error(['Use the same number of values and weights.', note].filter(Boolean).join(' '));
  const total = sumNumbers(factors);
  if (Math.abs(total) <= extent(factors.map(Math.abs))[1] * 1e-14) throw new Error('The weights add up to zero, so there is no average.');
  return { ...stats({ 'Weighted average': sumNumbers(values.map((value, i) => value * factors[i])) / total }), note };
}, { live: true, auto: true });
const integer = (id, label, value, min, max) => number(id, label, value, { min, max });
tools['prime-checker'] = tool('Check whether a whole number is prime and show its smallest factor.', [integer('value', 'Whole number', 97, 0, 1e12)], ({ value }) => {
  let factor = value < 2 ? value : 0;
  for (let i = 2; factor === 0 && i * i <= value; i++) if (value % i === 0) factor = i;
  return stats({ Number: value, Prime: value >= 2 && factor === 0 ? 'Yes' : 'No', 'Smallest factor': factor >= 2 ? factor : '—' });
}, { auto: true, live: true });
tools['gcd-lcm'] = tool('Calculate the greatest common divisor (GCF, HCF) and least common multiple of two whole numbers exactly.', [field('a', 'First integer', '48'), field('b', 'Second integer', '18')], ({ a, b }) => {
  if (![a, b].every(value => /^\s*[+-]?\d+\s*$/.test(value))) throw new Error('Enter two whole numbers without separators.');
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
calc('exponent-calculator', 'Raise a number to a power, or take a root of it.', [choice('mode', 'Calculate', ['Power', 'Root']), ['base', 'Number', 2], ['power', 'Exponent, or degree of the root', 10]], ({ mode, base, power }) => {
  if (mode === 'Root') return { Result: root(base, power) };
  const result = base ** power;
  // Whole numbers above 2^53 with all their digits, as long as they are not shown as 1e+21 anyway.
  const exact = Number.isSafeInteger(base) && Number.isSafeInteger(power) && power >= 0 && Math.abs(result) < 1e21;
  return { Result: exact && !Number.isSafeInteger(result) ? BigInt(base) ** BigInt(power) : result };
});
tools['exponent-calculator'].upgrade = values => ({ mode: 'Power', ...values });
function root(value, degree) {
  if (degree === 0) throw new Error('The degree of a root must not be 0.');
  if (value < 0 && Math.abs(degree % 2) !== 1) throw new Error('A negative number has a real root only for an odd whole degree.');
  const size = degree === 2 ? Math.sqrt(value) : degree === 3 ? Math.cbrt(value) : Math.abs(value) ** (1 / degree);
  return value < 0 && degree !== 3 ? -size : size;
}
calc('logarithm-calculator', 'Find the logarithm of a positive value in any positive base other than one.', [['value', 'Number', 1000], ['base', 'Base', 10]], ({ value, base }) => {
  // Without a minimum on the fields, because that could only be a number that is itself allowed.
  for (const [label, entered] of [['Number', value], ['Base', base]]) if (!(entered > 0)) throw new Error(`${label}: enter a value above 0. Other numbers have no real logarithm.`);
  if (base === 1) throw new Error('The base must not be 1.');
  return { Logarithm: Math.log(value) / Math.log(base) };
});
calc('modulo-calculator', 'Calculate the remainder of a division, and the modulo that is never negative.', [['a', 'Dividend', -17], ['b', 'Divisor', 5]], ({ a, b }) => {
  nonzero({ Divisor: b });
  // In whole units, because 0.3 % 0.1 is 0.09999999999999998.
  const { units: [first, second], places } = decimalUnits(a, b);
  const size = second < 0n ? -second : second, rest = first % size;
  return { Remainder: fromUnits(rest, places), Modulo: fromUnits(rest < 0n ? rest + size : rest, places) };
});
calc('quadratic-solver', 'Solve a quadratic equation ax² + bx + c = 0 for its roots, including complex ones.', [['a', 'A', 1], ['b', 'B', -5], ['c', 'C', 6]], ({ a, b, c }) => {
  nonzero({ A: a });
  // The discriminant is calculated exactly, so that a double root is recognised.
  const { units: [A, B, C], places } = decimalUnits(a, b, c);
  const discriminant = B * B - 4n * A * C, d = fromUnits(discriminant, 2 * places);
  if (discriminant < 0n) return { Discriminant: d, Roots: `${tidyNumber(-b / (2 * a) || 0)} ± ${tidyNumber(Math.sqrt(-d) / Math.abs(2 * a))}i` };
  // Adding two numbers of the same sign first keeps all digits of the smaller root.
  const half = b < 0 ? (-b + Math.sqrt(d)) / 2 : (-b - Math.sqrt(d)) / 2;
  const roots = half ? [half / a, c / half] : [0, 0];
  if (b >= 0) roots.reverse();
  return { Discriminant: d, 'First root': roots[0] || 0, 'Second root': roots[1] || 0 };
});
const gcdBig = (a, b) => { while (b) [a, b] = [b, a % b]; return a < 0n ? -a : a; };
// Divides whole numbers of any length with the precision of an ordinary number.
function quotient(a, b) {
  const digits = 20 + String(b).length - String(a).length;
  return fromUnits(digits > 0 ? a * 10n ** BigInt(digits) / b : a / b / 10n ** BigInt(-digits), digits);
}
tools['fraction-calculator'] = tool('Add, subtract, multiply or divide fractions and reduce the result.', [field('a', 'First fraction', '1/2'), choice('op', 'Operation', ['+', '−', '×', '÷']), field('b', 'Second fraction', '2/3')], ({ a, op, b }) => {
  const split = value => {
    if (!/^[+-]?\d+(?:\s*\/\s*[+-]?\d+)?$/.test(value.trim())) throw new Error('Enter fractions like 3/4.');
    const [n, d = 1n] = value.split('/').map(BigInt);
    if (!d) throw new Error('The number under the line must not be zero.');
    return [n, d];
  };
  const [n, d] = split(a), [m, e] = split(b);
  if (op === '÷' && !m) throw new Error('Dividing by zero is not possible.');
  let numerator = op === '×' ? n * m : op === '÷' ? n * e : n * e + (op === '−' ? -m : m) * d;
  let denominator = op === '÷' ? d * m : d * e;
  const factor = gcdBig(numerator, denominator);
  numerator /= factor;
  denominator /= factor;
  if (denominator < 0n) { numerator = -numerator; denominator = -denominator; }
  const decimal = quotient(numerator, denominator);
  return stats({ Fraction: `${numerator}/${denominator}`, Decimal: Number.isFinite(decimal) ? decimal : '—' });
}, { auto: true, live: true });
for (const [id, about] of Object.entries({
  'scientific-calculator': 'Calculate with powers, roots, logarithms, brackets and sine, cosine or tangent.',
  'scientific-calculator-pro': 'Work out a long typed formula with functions such as sqrt, log, sin and atan2.',
})) {
  tools[id] = tool(about, [text('input', 'Expression', 'sqrt(64) + sin(PI / 2)'), toggle('degrees', 'Use degrees for trigonometry')], async ({ input, degrees }) => {
    const { calculate, showResults } = await import('../shared/expressions.js');
    const { results, notes } = calculate(input, { degrees });
    return results.length > 1 ? showResults(results, notes) : { ...stats({ Result: String(results[0].value) }), ...notes.length ? { note: notes.join(' ') } : {} };
  });
}

const dateField = (id, label, value) => field(id, label, value, 'date');
const dayMs = 86400000;
const dateOnly = (value, label) => {
  const date = new Date(value + 'T00:00:00Z');
  if (Number.isNaN(+date) || date.toISOString().slice(0, 10) !== value) throw new Error(`${label}: enter a valid calendar date, such as 2026-01-31.`);
  return date;
};
// Reads dates such as 2026-12-25, several to a line if wanted and with names beside them. Returns their times in UTC.
function readHolidays(input) {
  const found = [], isoDate = /(?<!\d)(\d{4})-(\d\d?)-(\d\d?)(?!\d)/g;
  input.split(/\r\n?|\n/).forEach((text, i) => {
    if (!text.trim()) return;
    const wrong = message => new Error(`Holiday dates, line ${i + 1}: ${message}`);
    const beside = text.replace(isoDate, '\n').split('\n');
    if (beside.slice(1, -1).some(between => /^\s*(?:[-–—/~]|\.{2,}|…|to|until|till|through)\s*$/i.test(between))) throw wrong('write each day of a range as a date of its own.');
    // A date in another form is no name of a holiday, and would not be counted.
    const other = beside.map(name => /\d+[-/.]\d+(?:[-/.]\d+)?|\d{6,}|\d{1,2}(?:\.|st|nd|rd|th)? \p{L}+\.?,? \d{4}|\p{L}+\.? \d{1,2}(?:st|nd|rd|th)?,? \d{4}/u.exec(name)?.[0]).find(Boolean);
    if (other || beside.length < 2) throw wrong(`"${(other || text.trim()).slice(0, 60)}" is not a date such as 2026-12-25.`);
    for (const [typed, ...parts] of text.matchAll(isoDate)) {
      const [year, month, day] = parts, date = new Date(`${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}T00:00:00Z`);
      if (Number.isNaN(+date) || date.getUTCDate() !== Number(day)) throw wrong(`${typed} is not in the calendar.`);
      found.push(+date);
    }
  });
  return found;
}
const dateRange = [dateField('start', 'Start date', '2026-01-01'), todayField('end', 'End date')];
tools['date-difference'] = tool('Count the days and weeks between two dates.', dateRange, ({ start, end }) => {
  const diff = (dateOnly(end, 'End date') - dateOnly(start, 'Start date')) / dayMs;
  return stats({ Days: diff, Weeks: diff / 7 });
}, { auto: true, live: true });
tools['working-days'] = tool('Count the business days between two dates, without weekends and optionally without holidays.', [...dateRange, text('holidays', 'Holiday dates, one per line', '', '2026-12-25 Christmas')], ({ start, end, holidays }) => {
  let cursor = +dateOnly(start, 'Start date'), limit = +dateOnly(end, 'End date');
  if (cursor > limit || (limit - cursor) / dayMs > 100000) throw new Error('Enter an ordered date range under 100,000 days.');
  const skip = new Set(readHolidays(holidays));
  let count = 0;
  for (; cursor <= limit; cursor += dayMs) {
    const weekday = new Date(cursor).getUTCDay();
    if (weekday !== 0 && weekday !== 6 && !skip.has(cursor)) count++;
  }
  return stats({ Weekdays: count });
});
tools['add-days'] = tool('Find the date a number of days after or before a given date.', [todayField('start', 'Start date'), integer('days', 'Days', 30, -100000, 100000)], ({ start, days }) => {
  const date = new Date(+dateOnly(start, 'Start date') + days * dayMs).toISOString();
  if (!/^\d/.test(date)) throw new Error('The result is outside the years 0 to 9999.');
  return stats({ Date: date.slice(0, 10) });
}, { auto: true, live: true });
tools['week-number'] = tool('Find the ISO week number and week-year for a calendar date.', [todayField('start', 'Date')], ({ start }) => {
  const date = dateOnly(start, 'Date');
  date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
  const year = date.getUTCFullYear();
  return stats({ Year: year, Week: Math.ceil(((date - Date.UTC(year, 0, 1)) / dayMs + 1) / 7) });
}, { auto: true, live: true });
tools['age-calculator'] = tool('Calculate how old someone is in years and days from the date of birth.', [dateField('start', 'Birth date', '1990-01-01'), todayField('end', 'As of')], ({ start, end }) => {
  const birth = dateOnly(start, 'Birth date'), when = dateOnly(end, 'As of');
  if (when < birth) throw new Error('The ending date precedes the birth date.');
  let years = when.getUTCFullYear() - birth.getUTCFullYear();
  if (end.slice(5) < start.slice(5)) years--;
  return stats({ 'Completed years': years, 'Total days': (when - birth) / dayMs });
}, { auto: true, live: true });
tools['relative-time'] = tool('Say how long ago or how far ahead a date is, such as “3 days ago”.', [freshField('date', 'Date and time (ISO)', () => localDate() + 'T12:00:00Z')], ({ date }) => {
  const { date: instant, note } = readInstant(date), now = new Date(), seconds = (instant - now) / 1000;
  const units = [['year', 31557600], ['month', 2629800], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
  // 23.8 hours round to 24, which is one day.
  let [unit, divisor] = units.find(([, scale], i) => Math.round(Math.abs(seconds) / (units[i + 1]?.[1] ?? 1)) * (units[i + 1]?.[1] ?? 1) >= scale) || ['second', 1];
  // How many days, months and years lie between the two on the calendar of this device. Only they can be called
  // "yesterday" or "last year": 36 hours ago may be the day before yesterday, and 350 days ago the same year.
  const local = moment => ({ day: Math.floor((moment - moment.getTimezoneOffset() * 60000) / dayMs), month: moment.getFullYear() * 12 + moment.getMonth(), year: moment.getFullYear() });
  const [from, to] = [now, instant].map(local), apart = { day: to.day - from.day, month: to.month - from.month, year: to.year - from.year };
  if (unit === 'year' && !apart.year) [unit, divisor] = units[1];
  if (unit === 'day' && !apart.day) [unit, divisor] = units[3];
  const count = unit === 'day' ? apart.day : Math.sign(seconds) * Math.round(Math.abs(seconds) / divisor);
  const text = new Intl.RelativeTimeFormat('en', { numeric: unit in apart && apart[unit] !== count ? 'always' : 'auto' }).format(count, unit);
  return note ? { text, note } : text;
});
// Reads a date and time as Date does, but no day that is not in the calendar and no other text. Returns the instant and
// a `note` that names the time zone if the text has none.
const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const zoneHours = { EDT: -4, EST: -5, CDT: -5, CST: -6, MDT: -6, MST: -7, PDT: -7, PST: -8 };
function readInstant(input) {
  const wanted = 'such as 2026-01-31T12:00:00-06:00.', text = input.trim().replace(/\s+/g, ' ').replaceAll('\u2212', '-');
  const month = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?', weekday = '^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,? )?';
  const forms = [
    [/^([-+]\d{6}|\d{4})([-/.])(\d\d?)\2(\d\d?)(?!\d)/, ([, y,, m, d]) => [y, m, d]],
    [/^(\d\d?)\/(\d\d?)\/(\d{4})(?!\d)/, ([, m, d, y]) => [y, m, d]],
    [new RegExp(`${weekday}(\\d\\d?) ${month},? (\\d{4})(?!\\d)`, 'i'), ([, d, m, y]) => [y, monthNames.indexOf(m.toLowerCase()) + 1, d]],
    [new RegExp(`${weekday}${month} (\\d\\d?),? (\\d{4})(?!\\d)`, 'i'), ([, m, d, y]) => [y, monthNames.indexOf(m.toLowerCase()) + 1, d]],
  ];
  let found, read;
  for (const [pattern, order] of forms) if ((found = pattern.exec(text))) { read = order(found).map(Number); break; }
  if (!read) throw new Error(text ? `"${text.slice(0, 60)}" is not a date and time. Write it ${wanted}` : `Enter a date and time ${wanted}`);
  const [year, monthNumber, day] = read, typed = found[0].replace(/^[a-z]+,? (?=.*[a-z])/i, '');
  const rest = /^(?:(?:T|,? | at )(\d\d?)(?::(\d\d))?(?::(\d\d)(?:[.,](\d+))?)? ?([ap]m)?)? ?(Z|(?:UTC|GMT)? ?[-+]\d\d?(?::?\d\d)?|UTC|GMT|[ECMP][SD]T)?(?: ?\([^()]*\))?$/i.exec(text.slice(found[0].length));
  if (!rest || rest[1] && !rest[2] && !rest[5]) throw new Error(`"${text.slice(found[0].length).trim().slice(0, 60)}" behind the date is not a time with an offset. Write it ${wanted}`);
  const [, hours, minutes = 0, seconds = 0, fraction = '', half, zone] = rest;
  const last = new Date(Date.UTC(2000 + year % 400, monthNumber, 0)).getUTCDate();
  if (monthNumber < 1 || monthNumber > 12) throw new Error(`${typed} is not a date: there is no month ${monthNumber}.`);
  if (day < 1 || day > last) throw new Error(`${typed} is not in the calendar: that month has ${last} days.`);
  const clock = half ? Number(hours) % 12 + 12 * /p/i.test(half) : Number(hours || 0);
  if (clock > 24 || half && (hours < 1 || hours > 12) || minutes > 59 || seconds > 59 || clock === 24 && (Number(minutes) || Number(seconds) || Number(fraction))) throw new Error(`"${rest[0].trim().replace(/^T/i, '')}" is not a time of day.`);
  const parts = [[year, monthNumber - 1, day], [clock, Number(minutes), Number(seconds), Number(fraction.slice(0, 3).padEnd(3, '0'))]];
  const date = new Date(0);
  const slashes = /^\d\d?\//.test(found[0]) && day < 13 && day !== monthNumber ? `${typed} was read as month/day/year.` : '';
  // As in ISO 8601 for programs: a date alone, written with hyphens, is midnight UTC.
  if (!zone && (hours !== undefined || !/^[-+]?\d+-/.test(found[0]) || found[3]?.length < 2 || found[4]?.length < 2)) {
    date.setFullYear(...parts[0]); date.setHours(...parts[1]);
    const moved = clock < 24 && (date.getHours() !== clock || date.getMinutes() !== Number(minutes));
    const time = value => String(value).padStart(2, '0');
    return { date: checkedDate(date), note: [slashes, `The text has no offset, so it was read in the time zone of this device, ${currentZone(Intl.DateTimeFormat().resolvedOptions().timeZone)}.`,
      moved ? `The clocks were put forward at that time there, so it stands for ${time(date.getHours())}:${time(date.getMinutes())}.` : ''].filter(Boolean).join(' ') };
  }
  date.setUTCFullYear(...parts[0]); date.setUTCHours(...parts[1]);
  if (!zone) return { date: checkedDate(date), note: 'The text has no time and no offset, so it was read as 00:00 UTC.' };
  const offset = /([-+])(\d\d?):?(\d\d)?$/.exec(zone), named = zoneHours[zone.toUpperCase()] || 0;
  if (offset && (offset[2] > 23 || offset[3] > 59)) throw new Error(`"${zone}" is not an offset. Write it as in -06:00.`);
  const shift = offset ? (offset[1] === '-' ? -1 : 1) * (offset[2] * 60 + Number(offset[3] || 0)) : named * 60;
  return { date: checkedDate(new Date(date - shift * 60000)), note: slashes || undefined };
}
function checkedDate(date) {
  if (!Number.isFinite(+date)) throw new Error('The date is outside the years that can be shown.');
  return date;
}
tools['timezone-converter'] = tool('Convert a date and time with its UTC offset to the local time of another time zone.', [field('input', 'ISO date with offset', '2026-01-01T12:00:00-06:00'), choice('zone', 'Destination zone', zoneNames(), 'America/Chicago')], ({ input, zone }) => {
  const { date, note } = readInstant(input);
  return { ...stats({ UTC: date.toISOString(), [zone]: new Intl.DateTimeFormat('en-GB', { timeZone: zone, dateStyle: 'full', timeStyle: 'long' }).format(date) }), ...note && { note } };
}, { upgrade: upgradeZones('zone') });
function parseClock(value) {
  if (!/^\d+(?::\d{1,2}){1,2}$/.test(value.trim())) throw new Error('Enter durations like 1:25:00 or 5:30.');
  const parts = value.split(':').map(Number).reverse();
  if (parts.slice(0, -1).some(value => value > 59)) throw new Error('Minutes and seconds must be below 60.');
  return parts.reduce((total, value, i) => total + value * 60 ** i, 0);
}
const clock = seconds => (seconds < 0 ? '−' : '') + [Math.floor(Math.abs(seconds) / 3600), Math.floor(Math.abs(seconds) / 60) % 60, Math.floor(Math.abs(seconds)) % 60].map(value => String(value).padStart(2, '0')).join(':');
for (const [id, about] of Object.entries({
  'time-calculator': 'Add two times in hours, minutes and seconds, or subtract one from the other.',
  'duration-calculator': 'Subtract or add two durations and get the result in h:mm:ss, seconds and decimal hours.',
})) tools[id] = tool(about, [field('a', 'First duration', '1:15:00'), choice('op', 'Operation', ['Add', 'Subtract'], id === 'duration-calculator' ? 'Subtract' : 'Add'), field('b', 'Second duration', '0:22:30')], ({ a, op, b }) => {
  const seconds = parseClock(a) + parseClock(b) * (op === 'Add' ? 1 : -1);
  return stats({ Duration: clock(seconds), Seconds: seconds, Hours: seconds / 3600 });
}, { auto: true, live: true });
tools['pace-calculator'] = tool('Calculate pace and speed from elapsed time and distance.', [field('time', 'Elapsed (h:mm:ss)', '0:25:00'), num('distance', 'Distance (km)', 5, .000001)], ({ time, distance }) => {
  const seconds = parseClock(time);
  if (!seconds) throw new Error('Enter an elapsed time above zero.');
  return stats({ 'Pace per km': clock(Math.round(seconds / distance)), 'Pace per mile': clock(Math.round(seconds / distance * 1.609344)), 'Speed (km/h)': 3600 * distance / seconds });
}, { auto: true, live: true });
calc('bmi-calculator', 'Calculate the body mass index from weight in kilograms and height in centimeters.', [['weight', 'Weight (kg)', 70, 1], ['height', 'Height (cm)', 175, 1]], ({ weight, height }) => ({ BMI: weight / (height / 100) ** 2 }));
calc('calorie-calculator', 'Estimate the calories you need per day (BMR and TDEE) from weight, height, age and activity.', [['weight', 'Weight (kg)', 70, 1], ['height', 'Height (cm)', 175, 1], ['age', 'Age (years)', 30, 18], choice('formula', 'Equation constant', [['-161', 'Female (−161)'], ['5', 'Male (+5)']]), ['activity', 'Activity multiplier', 1.2, 1, 3]], ({ weight, height, age, formula, activity }) => {
  const base = weight * 10 + height * 6.25 - age * 5 + Number(formula);
  return { 'Resting kcal/day': Math.round(base), 'Estimated kcal/day': Math.round(base * activity) };
});
for (const [id, widget, description] of [
  ['world-clock', 'world-clock', 'Show the current time and date in a chosen time zone.'],
  ['stopwatch', 'stopwatch', 'Measure elapsed time and capture lap times.'],
  ['timer', 'timer', 'Set a number of minutes, then start, pause and reset the countdown.'],
  ['countdown-timer', 'countdown-timer', 'Count down to zero from a number of minutes that you choose.'],
  ['pomodoro-timer', 'pomodoro-timer', 'Work in focused 25-minute sessions with 5-minute breaks.'],
  ['metronome', 'metronome', 'Play an adjustable tempo click.'],
]) tools[id] = tool(description, [], null, { widget });

tools['random-number'] = tool('Draw uniformly random whole numbers from an inclusive range.', [integer('min', 'Minimum', 1, -2e9, 2e9), integer('max', 'Maximum', 100, -2e9, 2e9), integer('count', 'Quantity', 5, 1, 1000)], ({ min, max, count }) => {
  if (max < min) throw new Error('Set the maximum at or above the minimum.');
  return Array.from({ length: count }, () => min + randomInt(max - min + 1)).join('\n');
});
tools['random-color'] = tool('Generate random HEX colors.', [integer('count', 'Quantity', 6, 1, 100)], ({ count }) => {
  const swatches = Array.from({ length: count }, () => '#' + randomInt(16777216).toString(16).padStart(6, '0'));
  return { swatches, text: swatches.join('\n') };
});
tools['random-name'] = tool('Pick names from a sample pool or your own list.', [text('input', 'Name list', mockNames.join('\n')), integer('count', 'Quantity', 3, 1, 300)], ({ input, count }) => {
  const names = input.split('\n').map(value => value.trim()).filter(Boolean);
  if (!names.length) throw new Error('Add at least one name to the list.');
  return Array.from({ length: count }, () => names[randomInt(names.length)]).join('\n');
});
tools['random-picker'] = tool('Draw one or more random winners or items from a list, with or without repeats.', [text('input', 'Items, one per line'), integer('count', 'Picks', 1, 1, 1000), toggle('unique', 'Pick without replacement', true)], ({ input, count, unique }) => {
  const list = input.split('\n').map(value => value.trim()).filter(Boolean);
  if (!list.length || unique && count > list.length) throw new Error('Add enough items for the number of picks.');
  return Array.from({ length: count }, () => unique ? list.splice(randomInt(list.length), 1)[0] : list[randomInt(list.length)]).join('\n');
});
tools['dice-roller'] = tool('Roll dice with any number of sides, or flip coins.', [choice('kind', 'Throw', ['Dice', 'Coins']), integer('sides', 'Sides of a die', 6, 2, 1000000), integer('count', 'How many', 2, 1, 1000)], ({ kind, sides, count }) => {
  if (kind === 'Coins') {
    const flips = Array.from({ length: count }, () => randomInt(2) ? 'Heads' : 'Tails');
    const heads = flips.filter(side => side === 'Heads').length;
    return { stats: { Heads: heads, Tails: count - heads }, text: flips.join(', ') };
  }
  const rolls = Array.from({ length: count }, () => randomInt(sides) + 1);
  return { stats: { Total: rolls.reduce((sum, value) => sum + value, 0), Rolls: count }, text: rolls.join(', ') };
}, { upgrade: values => ({ kind: 'Dice', ...values }) });
tools['number-base-converter'] = tool('Convert whole numbers between binary, octal, decimal, hexadecimal and any base from 2 to 36.', [field('input', 'Number', '255'), integer('from', 'Source base', 10, 2, 36), integer('to', 'Output base', 16, 2, 36)], ({ input, from, to }) => {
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
tools['roman-numerals'] = tool('Convert numbers from 1 to 3999 to Roman numerals and back.', [field('input', 'Number or Roman numeral', '2026')], ({ input }) => {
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
for (const [id, about] of Object.entries({
  'number-to-words': 'Spell out a number in English words, such as “one hundred twenty-three point five”.',
  'amount-in-words': 'Spell out a dollar, euro or pound amount in English, as written on a cheque.',
})) tools[id] = tool(about, [field('input', 'Amount', '1234.56'), ...(id === 'amount-in-words' ? [choice('currency', 'Currency', ['USD', 'EUR', 'GBP'])] : [])], ({ input, currency }) => {
  const value = input.trim();
  if (!/^[+-]?\d+(?:\.\d+)?$/.test(value)) throw new Error('Use digits and a decimal point.');
  const names = { USD: ['dollar', 'cent'], EUR: ['euro', 'cent'], GBP: ['pound', 'penny'] }[currency];
  let [whole, decimals] = value.replace(/^[+-]/, '').split('.');
  let note;
  if (names) {
    // Amounts have two decimals. More are rounded, which can carry into the whole part: 19.999 is 20.00.
    const extra = decimals?.slice(2) ?? '';
    let cents = BigInt(whole + (decimals ?? '').slice(0, 2).padEnd(2, '0'));
    if (extra >= '5') cents++;
    const rounded = String(cents).padStart(3, '0');
    [whole, decimals] = [rounded.slice(0, -2), rounded.slice(-2)];
    if (/[1-9]/.test(extra)) note = `Rounded to ${whole}.${decimals}.`;
  }
  const amount = Number(whole);
  if (!Number.isSafeInteger(amount)) throw new Error('Enter a whole portion below 9 quadrillion.');
  const minor = Number(decimals);
  const words = (value.startsWith('-') && !(names && !amount && !minor) ? 'minus ' : '') + spell(amount) + (names ? ` ${names[0]}${amount === 1 ? '' : 's'} and ${spell(minor)} ${currency === 'GBP' && minor !== 1 ? 'pence' : names[1] + (minor === 1 ? '' : 's')}` : decimals ? ' point ' + [...decimals].map(digit => basic[Number(digit)]).join(' ') : '');
  return note ? { text: words, note } : words;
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
tools['wifi-qr'] = tool('Generate a QR code that lets guests join a Wi-Fi network without typing the password.', [field('ssid', 'Network name'), field('pass', 'Network password', '', 'password'), choice('auth', 'Authentication', ['WPA', 'WEP', ['nopass', 'No password']]), toggle('hidden', 'Hidden network'), ...qrOptions], async ({ ssid, pass, auth, hidden, level, width }) => {
  if (!ssid.trim()) throw new Error('Enter the network name.');
  const open = auth === 'nopass';
  if (!open && !pass) throw new Error(`Enter the network password. A ${auth} network has one, and nobody could join with this code. For an open network, set Authentication to No password.`);
  const result = await qrResult(`WIFI:T:${auth};S:${wifiEscape(ssid)};P:${open ? '' : wifiEscape(pass)};H:${hidden};;`, level, width);
  return open && pass ? { ...result, note: 'The password is not in the code, because Authentication is set to No password.' } : result;
}, { secret: true });
// vCard 3.0 has no escapes for colons and quotes, unlike the Wi-Fi code above.
const cardEscape = value => value.replace(/\r\n?/g, '\n').replace(/[\\;,]/g, '\\$&').replaceAll('\n', '\\n');
const TITLE = /^(?:(?:dr|prof|mr|mrs|ms|mx)\.?|(?:rev|hon|ing|mag|dipl\.-ing)\.|miss|sir|dame|herr|frau)$/i;
const DEGREE = /^(?:jr|sr|ii|iii|iv|esq|ph\.?d|m\.?d|mba|dds|cpa|rn|pe|b\.?sc|m\.?sc|b\.?a|m\.?a|ll\.?[bm])\.?$/i, SURE_DEGREE = /^(?:[JjSs][Rr]\.?|II|III|IV|Esq\.?|Ph\.?D\.?|M\.?D\.?)$/;
// These degrees are first names as well: Nguyen, Ma.
const DEGREE_OR_NAME = /^(?:ba|ma|pe|md|ii|iv)\.?$/i;
// Words that belong to the last name behind them. The first ones do so in capitals as well: Vincent Van Gogh.
const PARTICLE = /^(?:[Vv][ao]n|[Dd](?:e|el|ella|i|a|u)|[Ll][ae]|vom|zu|zum|zur|des|der|den|dei|degli|dal|dos|das|do|ter|ten|te|lo|las|los|af|av|bin|bint|binti|ibn|al|el|y|e)$/;
const COMPANY = /(?:^|[\s,&])(?:Inc|Ltd|LTD|L\.?L\.?C|LLP|PLC|plc|Corp|Co\.|GmbH|mbH|AG|KG|OHG|SE|UG|e\.\s?V|S\.?A|S\.?A\.?S|S\.?r\.?l|SRL|S\.?p\.?A|B\.?V|N\.?V|AB|AS|A\/S|ApS|Oy|Limited|Incorporated|Corporation|Company|Foundation)\.?$/;
// Chinese, Japanese and Korean names are written without spaces, mostly with the last name first.
const UNSPACED = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}ーｰ]+$/u;
// The dot between the parts of a foreign name in Chinese and Japanese: ガブリエル・ガルシア・マルケス.
const DOTS = /[·・‧•･]/g;
// Puts letters together that are stored in parts, as in file names of macOS. NFC alone would also replace the variants of
// Chinese characters that some names are written with.
const composed = value => value.replace(/[^\uf900-\ufaff\u{2f800}-\u{2fa1f}]+/gu, part => part.normalize('NFC'));
const nameWords = value => value.split(/[\s,]+/).filter(Boolean);
// Lower case, with dotted and dotless i as one letter: the capital İ becomes two characters in lower case.
const wordKey = word => word.normalize('NFC').toLowerCase().replace(/i\u0307|ı/g, 'i').replace(DOTS, '·');
// Both names are composed(). A full name without the last name that the user gave, or null where it is not a part of the name.
function withoutLast(name, last) {
  const words = nameWords(name), keys = words.map(wordKey), family = nameWords(last).map(wordKey);
  const at = keys.findIndex((_, i) => family.every((word, j) => word === keys[i + j]));
  if (at >= 0) return [...words.slice(0, at), ...words.slice(at + family.length)].join(' ');
  if (!UNSPACED.test(last.replace(DOTS, ''))) return null;
  const key = wordKey(last), size = [...last].length;
  const front = keys.findIndex(word => word.startsWith(key)), place = front >= 0 ? front : keys.findIndex(word => word.endsWith(key));
  if (place < 0) return null;
  const letters = [...words[place]];
  words[place] = (front >= 0 ? letters.slice(size) : letters.slice(0, -size)).join('').replace(/^[·・‧•･]|[·・‧•･]$/g, '');
  return words.join(' ');
}
// The parts of a full name for the line N of a vCard. `last` is the last name where the user gave it.
function nameParts(name, last = '') {
  if (last && withoutLast(name, last) === '') return { family: last.replace(/\s+/g, ' '), given: '', title: '', degree: [] };
  const [first, ...behind] = name.split(',').map(part => part.trim()).filter(Boolean), title = [], degree = [];
  const words = first.split(/\s+/), isLast = word => wordKey(word) === wordKey(last);
  while (words.length > 1 && TITLE.test(words[0]) && !isLast(words[0])) title.push(words.shift());
  // Behind a comma Ma can be the last name (Jack, Ma), the first name (Nguyen, Ma) or a degree (Jack Ma, MA).
  const front = last ? withoutLast(words.join(' '), last) : '';
  const isName = word => front === null ? isLast(word) : behind.length === 1 && (!last || !front) && DEGREE_OR_NAME.test(word)
    && (/^[A-Z][a-z]/.test(word) || words.length === 1 && !title.length && !degree.length && !SURE_DEGREE.test(word));
  while (behind.length && DEGREE.test(behind.at(-1)) && !isName(behind.at(-1))) degree.unshift(behind.pop());
  if (!behind.length) while (words.length > 1 && SURE_DEGREE.test(words.at(-1))) degree.unshift(words.pop());
  let given, family = last.replace(/\s+/g, ' ');
  if (family) {
    const all = [...words, ...behind].join(' ');
    given = withoutLast(all, last) ?? all;
  } else if (behind.length) { // Lovelace, Ada
    family = words.join(' ');
    given = behind.join(' ');
  } else {
    let start = words.length - 1;
    while (start > 1 && PARTICLE.test(words[start - 1])) start -= /^[ye]$/.test(words[start - 1]) && start > 2 ? 2 : 1;
    if (start === 1 && /^[a-z]/.test(words[0]) && PARTICLE.test(words[0])) start = 0; // van Gogh
    // A single word is a first name, but behind a title it is the last name: Dr. Smith.
    if (words.length === 1 && !title.length) start = 1;
    given = words.slice(0, start).join(' ');
    family = words.slice(start).join(' ');
  }
  return { family, given, title: title.join(' '), degree };
}
tools['vcard-qr'] = tool('Generate a QR code that saves a name, phone, email and company as a contact.', [field('name', 'Full name'), field('last', 'Last name, if it is not the last word'), field('email', 'Email'), field('phone', 'Phone'), field('org', 'Organization'), ...qrOptions], async ({ name, last = '', email, phone, org, level, width }) => {
  [name, last, email, phone, org] = [name, last, email, phone, org].map(value => composed(value ?? '').trim());
  [name, last] = [name, last].map(value => value.replace(/^[\s,]+|(?<![\s,])[\s,]+$/g, ''));
  if (!name && !last && !org) throw new Error('Enter a name for the card.');
  const company = !last && (!name || name.toLowerCase() === org.toLowerCase() || COMPANY.test(name));
  const parts = company ? null : nameParts(name || last, last), known = !last || withoutLast(name || last, last) !== null;
  // A Chinese, Japanese or Korean last name stands in front. One in Katakana only is foreign and stands behind.
  const joined = UNSPACED.test(name) && UNSPACED.test(last) && !/^[\p{Script=Katakana}ー]+$/u.test(last) ? last + name : `${name} ${last}`;
  // RFC 2426: last name; first name; more names; titles in front; degrees behind. A comma separates several values of a part.
  const lines = ['BEGIN:VCARD', 'VERSION:3.0', company ? 'N:;;;;' : `N:${[parts.family, parts.given, '', parts.title].map(cardEscape).join(';')};${parts.degree.map(cardEscape).join(',')}`,
    `FN:${cardEscape(company ? name || org : known ? name || last : joined)}`,
    ...org || company ? [`ORG:${cardEscape(org || name)}`] : [], ...company ? ['X-ABSHOWAS:COMPANY'] : [],
    ...phone ? [`TEL:${cardEscape(phone)}`] : [], ...email ? [`EMAIL:${cardEscape(email)}`] : [], 'END:VCARD', ''];
  const saved = company ? 'The card is saved as an organization.' : `The card is saved with ${[parts.given && `the first name ${parts.given}`, parts.family && `the last name ${parts.family}`].filter(Boolean).join(' and ')}.${parts.degree.length ? ` Behind the name: ${parts.degree.join(', ').replace(/\.$/, '')}.` : ''}`;
  return { ...await qrResult(lines.join('\r\n'), level, width), note: saved };
});
tools['qr-scanner'] = tool('Read a QR code from a local image.', [files('image/*')], async ({ files }) => {
  const file = requireFile(files, 'QR image');
  const { BrowserQRCodeReader } = await import('@zxing/browser');
  const img = await imageOf(file);
  try {
    const canvas = imageCanvas(img);
    try { return new BrowserQRCodeReader().decodeFromCanvas(canvas).getText(); } catch { /* readCodes() reads some more */ }
    const { readCodes } = await import('../shared/barcodes.js');
    const code = (await readCodes(canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height))).find(({ format }) => format === 'qr_code');
    if (!code) throw new Error('No QR code was found in the image.');
    return code.rawValue;
  }
  finally { img.close?.(); }
});
const symbologies = [['code128', 'Code 128'], ['code39', 'Code 39'], ['ean13', 'EAN-13'], ['upca', 'UPC-A']];
// The value as the code holds it. Says in plain words what does not fit into it.
function barcodeValue(input, type) {
  const value = input.trim().normalize('NFC');
  const refused = pattern => [...new Set(value.match(pattern))].slice(0, 5).map(character => /[\s\p{C}]/u.test(character) ? 'an invisible character' : character).join(' ');
  if (type === 'code128') {
    const unknown = refused(/[^\0-\xff]/gu);
    if (unknown) throw new Error(`Code 128 has no sign for ${unknown}. It holds Latin letters, digits and common signs. For other text use the QR Code Generator.`);
    return value;
  }
  if (type === 'code39') {
    const unknown = refused(/[^A-Z\d .$/+%-]/gu);
    if (unknown) throw new Error(`Code 39 has no sign for ${unknown}. It holds only capital letters, digits, spaces and - . $ / + %. ${value.toUpperCase() !== value ? 'Write the letters as capitals, or use' : 'Use'} Code 128.`);
    return value;
  }
  const [name, size] = type === 'ean13' ? ['EAN-13', 12] : ['UPC-A', 11], fits = text => text.length === size || text.length === size + 1;
  // Magazines and books have an extra code of 2 or 5 digits behind the number.
  const [, main, extra] = /^(.*\d) (\d{2}|\d{5})$/.exec(value) || [], plain = text => text.replace(/[\s-]/g, '');
  const [digits, more] = extra && fits(plain(main)) ? [plain(main), ' ' + extra] : [plain(value), ''];
  if (!/^\d*$/.test(digits)) throw new Error(`${name} holds only digits.`);
  if (!fits(digits)) throw new Error(`${name} has ${size} digits, or ${size + 1} with the check digit. This value has ${digits.length}.`);
  const sum = [...digits.slice(0, size)].reverse().reduce((total, digit, i) => total + digit * (i % 2 ? 1 : 3), 0), check = String((10 - sum % 10) % 10);
  if (digits.length > size && digits[size] !== check) throw new Error(`The last digit of this ${name} number is wrong: for ${digits.slice(0, size)} the check digit is ${check}, not ${digits[size]}. Look for a mistyped digit.`);
  return digits + more;
}
for (const [id, mode, about] of [
  ['barcode-generator', 'code128', 'Generate a barcode as SVG in Code 128, Code 39, EAN-13 or UPC-A.'],
  ['ean-barcode', 'ean13', 'Generate an EAN-13 barcode for a retail product or a book, with its check digit, as SVG.'],
  ['upc-barcode', 'upca', 'Generate a UPC-A barcode for a product sold in North America, with its check digit, as SVG.'],
]) {
  tools[id] = tool(about, [field('input', 'Value', mode === 'ean13' ? '590123412345' : mode === 'upca' ? '03600029145' : 'LOCALKIT'), choice('type', 'Symbology', symbologies, mode), toggle('caption', 'Print human-readable text', true)], async ({ input, type, caption }) => {
    if (!input.trim()) throw new Error('Enter a barcode value.');
    const value = barcodeValue(input, type), special = /[^\0-\x7f]/.test(value);
    const { default: bwip } = await import('bwip-js');
    let svg;
    // EAN and UPC have places of their own for the digits, clear of the long bars and above the bars of an extra code.
    // Readers take the upper half of Code 128 as Latin-1. Without `binarytext` the package writes two UTF-8 bytes there.
    try { svg = bwip.toSVG({ bcid: type, text: value, binarytext: true, scale: 3, height: 15, includetext: caption, ...type.startsWith('code') && { textxalign: 'center' }, backgroundcolor: 'ffffff', padding: 8, ...caption && special ? { alttext: ' ' } : {} }); }
    catch { throw new Error(`This value cannot be written as ${symbologies.find(([key]) => key === type)[1]}. Try a shorter one.`); }
    if (caption && special) {
      // The font of the package has no letters such as ü and leaves them out.
      const [, across, down] = /viewBox="0 0 ([\d.]+) ([\d.]+)"/.exec(svg), printed = value.replace(/[\0-\x1f\x7f-\x9f]/g, ' ').replace(/&/g, '&amp;').replace(/</g, '&lt;');
      svg = svg.replace('</svg>', `<text xml:space="preserve" x="${across / 2}" y="${down - 20}" text-anchor="middle" font-family="monospace" font-size="26" fill="#000">${printed}</text></svg>`);
    }
    return { files: [download(type + '.svg', svg, 'image/svg+xml')], ...special ? { note: `Not every scanner reads letters such as ${/[^\0-\x7f]/.exec(value)[0]}. Try yours before you print the code.` } : {} };
  });
}

tools['ics-generator'] = tool('Create an .ics event file for Google Calendar, Outlook or Apple Calendar, also repeating.', [field('title', 'Title', 'Team sync'), field('start', 'Start', '2026-01-15T09:00', 'datetime-local'), field('end', 'End', '2026-01-15T10:00', 'datetime-local'), field('location', 'Location'), text('description', 'Description', 'Weekly sync.'), toggle('allDay', 'All day'), choice('repeat', 'Repeat', ['None', 'Daily', 'Weekly', 'Monthly', 'Yearly'])], async ({ title, start, end, location, description, allDay, repeat }) => {
  await needIcs();
  const first = readLocal(start), last = readLocal(end);
  if (!first || !last || !allDay && (first.allDay || last.allDay)) throw new Error(allDay ? 'Enter valid start and end dates.' : 'Enter valid start and end times.');
  let times, zone;
  if (allDay) {
    times = [start.trim().slice(0, 10), end.trim().slice(0, 10)];
    if (times[1] < times[0]) throw new Error('The end date is before the start date.');
  } else {
    // An event that repeats keeps its local time after a clock change, so it names the time zone. A single one is a moment.
    times = repeat === 'None' ? [start, end].map(value => new Date(value.trim().replace(' ', 'T'))) : [start, end];
    zone = localZone();
    if (last.local <= first.local || times[1] <= times[0]) throw new Error('The end must be after the start.');
  }
  const ics = writeCalendar([{ title, start: times[0], end: times[1], zone, repeat: repeat === 'None' ? '' : repeat.toUpperCase(), location, description }]);
  const day = Number(start.trim().slice(8, 10));
  const notes = [
    ...(repeat !== 'None' && !allDay ? [`Repeats at ${start.trim().slice(11, 16)} in the time zone ${zone}, also after clock changes.`] : []),
    ...(repeat === 'Monthly' && day > 28 ? [`Calendar programs skip months without a day ${day}.`] : []),
    ...(repeat === 'Yearly' && start.trim().slice(5, 10) === '02-29' ? ['Calendar programs show this event in leap years only.'] : []),
  ];
  return { text: ics, files: [download('event.ics', ics, 'text/calendar')], ...(notes.length ? { note: notes.join(' ') } : {}) };
});
tools['ics-parser'] = tool('Open an .ics calendar file and list its events with time, place and repetition.', [text('input', 'iCalendar text', 'BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:1@localkit\r\nSUMMARY:Team sync\r\nDTSTART:20260115T090000Z\r\nDTEND:20260115T100000Z\r\nLOCATION:Room 1\r\nEND:VEVENT\r\nEND:VCALENDAR'), files('.ics', false, 'Open .ics file')], withFileText(async ({ input }) => {
  await needIcs();
  const events = readCalendar(input);
  if (!events.length) throw new Error('No VEVENT entries were found.');
  const time = at => at ? at.value + (at.zone ? ` (${at.zone})` : '') : '—';
  const rows = events.map(event => [event.title || '(untitled)', time(event.start), time(event.end), event.location || '—', event.repeat || '—']);
  const line = value => value.split('\n').map(part => part.trim()).filter(Boolean).join(' ');
  return { stats: { Events: rows.length }, table: { headers: ['Title', 'Start', 'End', 'Location', 'Repeat'], rows }, text: rows.map(row => `${row[1]}  ${line(row[0])}${row[3] !== '—' ? ' @ ' + line(row[3]) : ''}`).join('\n') };
}));
tools['meeting-window-finder'] = tool('Find when the working hours of three time zones overlap on a date in the first zone, for a call or meeting.', [choice('zoneA', 'Zone 1', zoneNames(), 'Europe/London'), choice('zoneB', 'Zone 2', zoneNames(), 'America/New_York'), choice('zoneC', 'Zone 3', zoneNames(), 'Asia/Tokyo'), todayField('date', 'Date in zone 1'), number('startHour', 'Workday starts (local hour, 8.5 for 8:30)', 9, { min: 0, max: 23.75, step: 0.25 }), number('endHour', 'Workday ends (local hour)', 17, { min: 0.25, max: 24, step: 0.25 })], async ({ zoneA, zoneB, zoneC, date, startHour, endHour }) => {
  await needIcs();
  const zones = [zoneA, zoneB, zoneC];
  const from = Number(startHour), to = Number(endHour);
  if (to <= from) throw new Error('Set the end of the workday after its start.');
  const base = +dateOnly(date, 'Date in zone 1'), step = 900000;
  // The date counts in zone 1. In the other zones the same moment may fall on the day before or after.
  const fits = instant => zones.every((zone, i) => {
    const local = toLocal(instant, zone) - base, hour = (local % dayMs + dayMs) % dayMs / 3600000;
    return hour >= from && hour < to && (i > 0 || local >= 0 && local < dayMs);
  });
  const windows = [];
  for (let instant = base - dayMs; instant < base + 2 * dayMs; instant += step) {
    if (!fits(instant)) continue;
    if (windows.at(-1)?.[1] === instant) windows.at(-1)[1] += step; else windows.push([instant, instant + step]);
  }
  const format = ([from, to], zone) => {
    const [start, end] = [toLocal(from, zone), toLocal(to - step, zone) + step];
    const clock = local => new Date(local).toISOString().slice(11, 16), days = Math.floor((start - base) / dayMs);
    return `${clock(start)}–${end % dayMs ? clock(end) : '24:00'}${days ? ` (${days > 0 ? '+' : '−'}${Math.abs(days)} day${Math.abs(days) > 1 ? 's' : ''})` : ''}`;
  };
  const rows = windows.map(window => [format(window, 'UTC') + ' UTC', ...zones.map(zone => format(window, zone))]);
  const text = rows.length ? rows.map(row => row.join(' · ')).join('\n') : `No overlapping window on ${date} with ${[from, to].map(hour => `${Math.floor(hour)}:${String(Math.round(hour % 1 * 60)).padStart(2, '0')}`).join('-')} in all three zones.`;
  return { stats: { Windows: rows.length }, table: rows.length ? { headers: ['Window (UTC)', zoneA, zoneB, zoneC], rows } : undefined, text };
}, { upgrade: upgradeZones('zoneA', 'zoneB', 'zoneC') });
tools['race-splits-generator'] = tool('Generate per-kilometer or per-mile split times for a target finish.', [num('distance', 'Distance (km)', 42.195, .000001), num('minutes', 'Target time (minutes)', 210, .000001), choice('unit', 'Split unit', ['Kilometers', 'Miles'])], ({ distance, minutes, unit }) => {
  const totalSeconds = Number(minutes) * 60;
  const stepKm = unit === 'Miles' ? 1.609344 : 1;
  if (!(distance > 0 && minutes > 0)) throw new Error('Enter a distance and a target time above zero.');
  if (distance / stepKm > 10000) throw new Error('Enter a distance with at most 10,000 splits.');
  const formatClock = seconds => {
    const total = Math.round(seconds);
    const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
    return (h ? h + ':' : '') + String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  };
  const rows = [];
  for (let km = stepKm; km < Number(distance) - 1e-9; km += stepKm) {
    rows.push([unit === 'Miles' ? Math.round(km / stepKm * 10) / 10 + ' mi' : Math.round(km) + ' km', formatClock(totalSeconds * km / Number(distance)), formatClock(totalSeconds * stepKm / Number(distance))]);
  }
  rows.push(['Finish', formatClock(totalSeconds), '—']);
  const csv = 'Point,Clock,Pace\n' + rows.map(row => row.join(',')).join('\n') + '\n';
  return { stats: { Splits: rows.length, ['Pace per ' + (unit === 'Miles' ? 'mile' : 'km')]: formatClock(totalSeconds * stepKm / Number(distance)) }, table: { headers: ['Point', 'Clock', 'Split time'], rows }, files: [download('race-splits.csv', csv, 'text/csv')] };
});
tools['sleep-calculator'] = tool('Suggest bedtimes or wake times from 90-minute sleep cycles.', [choice('mode', 'Anchor', ['Wake up at', 'Go to bed at']), field('time', 'Time (HH:MM)', '07:00'), num('fallAsleep', 'Minutes to fall asleep', 15, 0)], ({ mode, time, fallAsleep }) => {
  const match = time.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!match || match[1] > 23 || match[2] > 59) throw new Error('Enter the time as HH:MM, from 00:00 to 23:59.');
  const base = Number(match[1]) * 60 + Number(match[2]);
  const rows = [];
  for (const cycles of [6, 5, 4, 3, 2]) {
    const sleepMinutes = cycles * 90;
    const target = mode === 'Wake up at' ? base - sleepMinutes - Number(fallAsleep) : base + Number(fallAsleep) + sleepMinutes;
    const normalized = ((Math.round(target) % 1440) + 1440) % 1440;
    rows.push([cycles + ' cycles (' + (sleepMinutes / 60).toFixed(1) + ' h)', `${String(Math.floor(normalized / 60)).padStart(2, '0')}:${String(normalized % 60).padStart(2, '0')}`]);
  }
  return { stats: { Anchor: mode + ' ' + time }, table: { headers: ['Sleep', mode === 'Wake up at' ? 'Go to bed' : 'Wake up'], rows }, note: 'Cycles are a simplification. Individual sleep varies widely.' };
});
const awgResistance = { 18: 20.95, 16: 13.17, 14: 8.28, 12: 5.21, 10: 3.28, 8: 2.06, 6: 1.30, 4: 0.82, 2: 0.52 };
tools['voltage-drop-calculator'] = tool('Estimate the voltage drop of a copper wire run and find a gauge that keeps it within 3%.', [num('length', 'One-way length (m)', 25, 0), choice('gauge', 'Wire gauge (AWG)', Object.keys(awgResistance).map(String), '12'), num('amps', 'Load (amps)', 10, 0), choice('system', 'System voltage', ['12 V', '24 V', '120 V', '230 V'])], ({ length, gauge, amps, system }) => {
  const volts = Number(system.split(' ')[0]);
  const dropOf = size => 2 * Number(length) * (awgResistance[size] / 1000) * Number(amps);
  const drop = dropOf(gauge);
  const percent = drop / volts * 100;
  // Object keys that are numbers come in rising order, and a higher AWG number is a thinner wire.
  const thinnest = Object.keys(awgResistance).reverse().find(size => dropOf(size) / volts <= .03);
  const result = stats({ 'Voltage drop (V)': Math.round(drop * 1000) / 1000, 'Drop (%)': Math.round(percent * 100) / 100, Verdict: percent <= 3 ? 'Within 3% (good practice)' : percent <= 5 ? 'Over 3%; acceptable in some designs' : 'Over 5%; choose thicker wire', 'Wire (AWG)': gauge, 'Thinnest wire within 3% (AWG)': thinnest ?? 'None up to 2 AWG' });
  return { ...result, note: 'This counts voltage drop only. Check as well that the wire is rated for the current.' };
});
tools['bandwidth-calculator'] = tool('Convert bitrate and duration into file size and download times.', [num('bitrate', 'Bitrate (Mbps)', 25, 0), num('minutes', 'Duration (minutes)', 90, 0)], ({ bitrate, minutes }) => {
  const megabytes = Number(bitrate) * 60 * Number(minutes) / 8, round = value => Math.round(value * 1000) / 1000;
  const rows = [10, 25, 50, 100, 500, 1000].map(speed => {
    const seconds = megabytes * 8 / speed;
    return [speed + ' Mbps', seconds >= 3600 ? Math.round(seconds / 3600 * 10) / 10 + ' h' : Math.round(seconds) + ' s'];
  });
  return { ...stats({ 'File size (MB)': round(megabytes), 'File size (GB)': round(megabytes / 1000), 'File size (GiB)': round(megabytes * 1e6 / 1024 ** 3) }), table: { headers: ['Connection', 'Download time'], rows } };
});
const cookingDensities = { 'Flour (plain)': 0.593, 'Sugar (granulated)': 0.85, Butter: 0.961, Water: 1, Rice: 0.85, 'Cocoa powder': 0.5, Honey: 1.42, 'Olive oil': 0.917, 'Milk': 1.03 };
tools['cooking-converter'] = tool('Convert cups, spoons, milliliters, grams and ounces of flour, sugar, butter and other ingredients.', [choice('ingredient', 'Ingredient', Object.keys(cookingDensities)), num('amount', 'Amount', 2, 0), choice('from', 'From unit', ['cups', 'tablespoons', 'teaspoons', 'milliliters', 'grams', 'ounces'])], ({ ingredient, amount, from }) => {
  const density = cookingDensities[ingredient];
  const milliliters = ({ cups: 236.588, tablespoons: 14.787, teaspoons: 4.929, milliliters: 1 })[from];
  const grams = milliliters ? Number(amount) * milliliters * density : from === 'grams' ? Number(amount) : Number(amount) * 28.35;
  const ml = grams / density;
  return stats({ Grams: Math.round(grams), Milliliters: Math.round(ml), Cups: Math.round(ml / 236.588 * 100) / 100, Tablespoons: Math.round(ml / 14.787 * 10) / 10, Ounces: Math.round(grams / 28.35 * 100) / 100, Ingredient: ingredient });
});
const shoeSizes = [
  ['5.5', '5', '38', '23.6'], ['6', '5.5', '38.5', '24.0'], ['6.5', '6', '39', '24.5'], ['7', '6', '40', '25.0'], ['7.5', '6.5', '40.5', '25.4'], ['8', '7', '41', '25.7'],
  ['8.5', '7.5', '42', '26.0'], ['9', '8', '42.5', '26.4'], ['9.5', '8.5', '43', '26.7'], ['10', '9', '44', '27.1'], ['10.5', '9.5', '44.5', '27.4'], ['11', '10', '45', '27.7'],
  ['11.5', '10.5', '45.5', '28.0'], ['12', '11', '46', '28.3'], ['12.5', '11.5', '47', '28.8'], ['13', '12', '47.5', '29.2'],
];
const clothingSizes = [
  ['XS', 'XS', '44', '33-35'], ['S', 'S', '46', '35-38'], ['M', 'M', '48-50', '38-41'], ['L', 'L', '52-54', '41-44'],
  ['XL', 'XL', '56', '44-48'], ['2XL', '2XL', '58-60', '48-52'], ['3XL', '3XL', '62-64', '52-56'],
];
for (const id of ['shoe-size-converter', 'clothing-size-converter']) {
  const isShoe = id.startsWith('shoe');
  tools[id] = tool(isShoe ? 'Convert men\'s shoe sizes between US, UK, EU and foot length in centimeters.' : 'Convert men\'s clothing sizes between US, UK and EU, with the chest measurement in inches.', [
    choice('from', 'From system', isShoe ? ['US', 'UK', 'EU', 'CM'] : ['US', 'UK', 'EU']),
    field('size', 'Size', isShoe ? '7' : 'M'),
  ], ({ from, size }) => {
    if (isShoe) {
      const column = { US: 0, UK: 1, EU: 2, CM: 3 }[from];
      const wanted = isBlank(size) ? NaN : Number(size.trim().replace(',', '.').replace(/\s*½$/, '.5'));
      const apart = entry => Math.abs(Number(entry[column]) - wanted), [nearest] = extent(shoeSizes.map(apart));
      if (!(nearest < 0.251)) {
        const [first, last] = extent(shoeSizes.map(entry => Number(entry[column])));
        throw new Error(`No ${from} size "${size}" in the table. Men's sizes are shown${wanted >= first && wanted <= last ? '' : `, ${from} ${first} to ${last}`}.`);
      }
      // One size can stand for two in another system: UK 6 is US 6.5 or 7.
      const rows = shoeSizes.filter(entry => apart(entry) - nearest < 1e-9);
      const [US, UK, EU, CM] = rows[0].map((_, i) => [...new Set(rows.map(row => row[i]))].join(' or '));
      return { stats: { US, UK, EU, CM }, table: { headers: ['US', 'UK', 'EU', 'CM'], rows } };
    }
    const column = { US: 0, UK: 1, EU: 2 }[from];
    const wanted = size.trim().toUpperCase().replace(/^X{2,}L$/, letters => letters.length - 1 + 'XL');
    const row = clothingSizes.find(entry => entry[column].toUpperCase() === wanted || entry[column].split('-').includes(wanted));
    if (!row) throw new Error(`No ${from} size "${size}" in the table. Men's sizes are shown.`);
    return { stats: { US: row[0], UK: row[1], EU: row[2], Chest: row[3] + ' in' }, table: { headers: ['US', 'UK', 'EU', 'Chest'], rows: [row] } };
  });
}
tools['qr-label-sheet'] = tool('Print many QR codes at once as a PDF sheet of labels, one for each line of a list.', [text('input', 'Values, one per line', 'https://example.local/a\nhttps://example.local/b'), field('caption', 'Label under each QR (optional)'), integer('columns', 'Columns per row', 4, 1, 8), field('footerText', 'Footer text (optional)')], async ({ input, caption, columns, footerText }) => {
  await needPdfText();
  const { default: QRCode } = await import('qrcode');
  const { PDFDocument, rgb } = await import('pdf-lib');
  const values = input.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!values.length) throw new Error('Enter at least one value per line.');
  const doc = await PDFDocument.create();
  const type = await pdfText(doc, { regular: [caption, footerText] });
  const { regular } = type;
  const cols = Math.min(8, Math.max(1, Number(columns)));
  // All columns fit between the margins of the page. The codes get smaller where there are more than four.
  const cell = Math.min(140, (595 - 72) / cols), side = Math.min(110, cell - 12);
  const label = caption.trim() && regular.fit(caption.trim(), { width: cell - 12, height: 143 - side, size: 9, min: 5 });
  if (label === null) throw new Error('The text under each QR code is too long for a label. Shorten it.');
  const footer = footerText?.trim() && regular.fit(footerText.trim(), { width: 523, height: 30, size: 9, min: 6 });
  if (footer === null) throw new Error('The footer text is too long for the bottom of a page. Shorten it.');
  const rowsPerPage = 5;
  let page = null, index = 0;
  for (const value of values) {
    if (index % (cols * rowsPerPage) === 0) page = doc.addPage([595, 842]);
    const col = index % cols;
    const slot = index % (cols * rowsPerPage);
    const r = Math.floor(slot / cols);
    const dataUrl = await QRCode.toDataURL(value, { width: 280, margin: 1, errorCorrectionLevel: 'M' });
    const bytes = Uint8Array.from(atob(dataUrl.split(',')[1]), char => char.charCodeAt(0));
    const image = await doc.embedPng(bytes);
    const x = 36 + col * cell, y = 842 - 40 - side - r * 150;
    page.drawImage(image, { x, y, width: side, height: side });
    if (label) for (const [i, line] of label.lines.entries()) regular.draw(page, line, { x, y: y - 5 - label.size - i * label.leading, size: label.size, color: rgb(0.2, 0.2, 0.2) });
    index++;
  }
  if (footer) for (const page of doc.getPages()) for (const [i, line] of footer.lines.entries()) regular.draw(page, line, { x: 36, y: 24 + (footer.lines.length - 1 - i) * footer.leading, size: footer.size, color: rgb(0.4, 0.45, 0.4) });
  return { ...(type.missing.length ? { note: type.note() } : {}), stats: { Labels: values.length, Columns: cols }, files: [download('qr-labels.pdf', await doc.save(), 'application/pdf')] };
});
for (const [id, description, widget] of [
  ['emoji-picker', 'Search and copy emoji without leaving the page.', 'emoji-picker'],
  ['tap-tempo', 'Tap a tempo and read the BPM.', 'tap-tempo'],
  ['interval-timer', 'Time work and rest rounds for HIIT, Tabata and other training, with a tone at each change.', 'interval-timer'],
  ['countdown-board', 'Keep several named countdowns to future events on one board.', 'countdown-board'],
  ['scratchpad', 'A notepad for quick notes that saves itself in this browser and downloads as Markdown.', 'scratchpad'],
  ['whiteboard', 'Draw on a whiteboard and download the result as PNG.', 'whiteboard'],
  ['kanban-board', 'A local kanban board with drag-and-drop cards.', 'kanban-board'],
  ['piano-keyboard', 'Play a one-octave piano, record sequences, and copy them.', 'piano-keyboard'],
  ['barcode-scanner', 'Scan QR codes and barcodes with the camera or a still image.', 'barcode-scanner'],
  ['secure-notes', 'Passphrase-encrypted notes stored only in this browser.', 'secure-notes'],
  ['font-specimen', 'Preview a font file at any size and download a PNG specimen.', 'font-specimen'],
  ['clipboard-manager', 'Capture clipboard text and images into a local history.', 'clipboard-manager'],
  ['snippets', 'Save reusable text snippets and copy them anywhere.', 'snippets'],
  ['habit-tracker', 'Track daily habits with a 14-day grid and streaks.', 'habit-tracker'],
  ['budget-tracker', 'Track income and expenses with running totals.', 'budget-tracker'],
  ['noise-mixer', 'Play white, pink and brown noise and rain together, each at its own volume.', 'noise-mixer'],
  ['m3u-player', 'Play an M3U playlist with matching local audio files.', 'm3u-player'],
  ['eyedropper-picker', 'Pick colors from anywhere on screen and keep a swatch history.', 'eyedropper-picker'],
  ['serial-console', 'Talk to a USB serial device with Web Serial.', 'serial-console'],
  ['bubble-level', 'Check with the tilt sensor of a phone whether a surface is level, like a spirit level.', 'bubble-level'],
  ['camera-filters', 'Preview live camera filters and capture a framed photo.', 'camera-filters'],
  ['flashcards', 'Flip through flashcards made from term = definition lines.', 'flashcards'],
  ['typing-test', 'Measure typing speed and accuracy against a passage.', 'typing-test'],
  ['ear-trainer', 'Train interval recognition by ear.', 'ear-trainer'],
  ['chord-library', 'Look up guitar chord diagrams and piano notes.', 'chord-library'],
  ['logic-gates', 'See how logic gates combine two inputs, with truth tables.', 'logic-gates'],
  ['fake-terminal', 'A harmless simulated shell that runs in the tab.', 'fake-terminal'],
  ['snake-game', 'Play Snake with arrow keys, WASD, or on-screen buttons.', 'snake-game'],
  ['minesweeper', 'Play Minesweeper at three difficulties.', 'minesweeper'],
  ['game-2048', 'Play 2048: slide and merge numbered tiles.', 'game-2048'],
  ['subscriptions-tracker', 'Total your subscriptions cost per month and year.', 'subscriptions-tracker'],
  ['calendar-planner', 'A month calendar with a private note per day.', 'calendar-planner'],
  ['days-until', 'Count down the days until an event.', 'days-until'],
  ['bpm-key-finder', 'Tap a tempo or analyze a track for BPM and key.', 'bpm-key-finder'],
  ['colorblind-simulator', 'Show a picture beside a simulation of how people with color blindness see it.', 'colorblind-simulator'],
  ['image-editor', 'Layered image editor: painting, cloning, fills and gradients, shapes and text, selections, crop, adjustments and blend modes. Opens pictures and PSD files, exports PNG, JPEG, WebP or PSD.', 'image-editor'],
  ['gif-editor', 'Edit an animated GIF frame by frame: reorder, delete, retime, resize, and export.', 'gif-editor'],
  ['pdf-suite', 'Full PDF workspace: page thumbnails, reorder/rotate/crop, annotations, stamps, metadata, merge/split, export.', 'pdf-suite'],
  ['data-suite', 'Spreadsheet workbench: editable grid with formulas, pivot, charts, DuckDB SQL, and CSV/JSON/XLSX export.', 'data-suite'],
  ['video-suite', 'Timeline video editor: stack clips, trim, crop, rotate, text overlays, subtitles, and ffmpeg export.', 'video-suite'],
  ['audio-suite', 'Multitrack audio editor: waveform trims, gain/pan/EQ/fades, offline mixdown, WAV/MP3 export.', 'audio-suite'],
  ['text-suite', 'Text workbench: line-numbered editor, find/replace, transforms, markdown preview, diff, and save.', 'text-suite'],
  ['vector-suite', 'SVG editor: shapes, pen paths with node editing and text. Opens SVG files and exports SVG or PNG.', 'vector-suite'],
  ['document-suite', 'Build invoices, quotes, receipts and similar business documents with live totals and branding, as PDF.', 'document-suite'],
  ['social-suite', 'One design to every platform size, with safe-area guides, caption kit, and ZIP export.', 'social-suite'],
  ['vault-suite', 'One master password for password entries, TOTP codes, encrypted files, and signing keys.', 'vault-suite'],
]) tools[id] = tool(description, [], null, { widget, ...(['secure-notes', 'vault-suite'].includes(id) ? { secret: true } : {}) });
