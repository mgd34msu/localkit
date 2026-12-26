// The order in which Tailwind's own class sorter (prettier-plugin-tailwindcss) writes classes, and classes that set the
// same property. No page access.
//
// Classes that Tailwind does not know come first and keep their order. The others follow the CSS properties they set, and
// those with a variant such as hover: or md: come after all plain ones, in the order of the variants.

// The properties in Tailwind's order. Names such as "space-x" stand for classes that set a property of other elements.
// Classes with a property that is not listed, such as perspective or user-select, come after the others by name.
const PROPERTIES = `container-type pointer-events visibility position inset inset-inline inset-block inset-inline-start inset-inline-end top right
  bottom left isolation z-index order grid-column grid-column-start grid-column-end grid-row grid-row-start grid-row-end float clear container margin
  margin-inline margin-block margin-inline-start margin-inline-end margin-top margin-right margin-bottom margin-left box-sizing display field-sizing
  aspect-ratio height max-height min-height width max-width min-width flex flex-shrink flex-grow flex-basis table-layout caption-side border-collapse
  border-spacing border-spacing-x border-spacing-y transform-origin translate translate-x translate-y translate-z scale scale-x scale-y scale-z rotate
  rotate-x rotate-y rotate-z skew skew-x skew-y transform animation cursor touch-action pan-x pan-y pinch-zoom resize scroll-snap-type
  scroll-snap-strictness scroll-snap-align scroll-snap-stop scroll-margin scroll-margin-inline scroll-margin-block scroll-margin-inline-start
  scroll-margin-inline-end scroll-margin-top scroll-margin-right scroll-margin-bottom scroll-margin-left scroll-padding scroll-padding-inline
  scroll-padding-block scroll-padding-inline-start scroll-padding-inline-end scroll-padding-top scroll-padding-right scroll-padding-bottom
  scroll-padding-left list-style-position list-style-type list-style-image appearance columns break-before break-inside break-after grid-auto-columns
  grid-auto-flow grid-auto-rows grid-template-columns grid-template-rows flex-direction flex-wrap place-content place-items align-content align-items
  justify-content justify-items gap column-gap space-x space-x-reverse row-gap space-y space-y-reverse divide-x divide-y divide-x-reverse
  divide-y-reverse divide-style divide-color divide-opacity place-self align-self justify-self overflow overflow-x overflow-y overscroll-behavior
  overscroll-behavior-x overscroll-behavior-y scroll-behavior border-radius border-start-radius border-end-radius border-top-radius
  border-right-radius border-bottom-radius border-left-radius border-start-start-radius border-start-end-radius border-end-end-radius
  border-end-start-radius border-top-left-radius border-top-right-radius border-bottom-right-radius border-bottom-left-radius border-width
  border-inline-width border-block-width border-inline-start-width border-inline-end-width border-top-width border-right-width border-bottom-width
  border-left-width border-style border-color border-inline-color border-block-color border-inline-start-color border-inline-end-color border-top-color
  border-right-color border-bottom-color border-left-color
  border-opacity background-color bg-opacity background-image gradient-from gradient-from-position gradient-via
  gradient-via-position gradient-to gradient-to-position mask-image ${['top', 'right', 'bottom', 'left', 'linear', 'radial', 'conic']
    .flatMap(edge => [...edge === 'radial' ? ['shape', 'size'] : [], ...['linear', 'radial', 'conic'].includes(edge) ? ['position'] : [], 'from-color', 'from-position', 'to-color', 'to-position'].map(part => `mask-${edge}-${part}`)).join(' ')}
  box-decoration-break background-size background-attachment background-clip background-position background-repeat background-origin mask-composite
  mask-mode mask-type mask-size mask-clip mask-position mask-repeat mask-origin fill stroke stroke-width object-fit object-position padding padding-inline padding-block
  padding-inline-start padding-inline-end padding-top padding-right padding-bottom padding-left text-align text-indent vertical-align font-family
  font-size line-height font-weight letter-spacing text-wrap overflow-wrap word-break text-overflow hyphens white-space color text-opacity text-transform font-style
  font-stretch ordinal slashed-zero numeric-figure numeric-spacing numeric-fraction font-variant-numeric text-decoration-line text-decoration-color
  text-decoration-style text-decoration-thickness text-underline-offset font-smoothing placeholder-color placeholder-opacity caret-color accent-color color-scheme opacity
  background-blend-mode mix-blend-mode box-shadow shadow-color ring-width ring-color ring-opacity inset-shadow inset-shadow-color inset-ring-width inset-ring-color
  ring-offset-width ring-offset-color outline-width outline-offset outline-color blur brightness contrast drop-shadow drop-shadow-color grayscale hue-rotate invert
  saturate sepia filter backdrop-blur backdrop-brightness backdrop-contrast backdrop-grayscale backdrop-hue-rotate backdrop-invert backdrop-opacity
  backdrop-saturate backdrop-sepia backdrop-filter transition-property transition-behavior transition-delay transition-duration
  transition-timing-function will-change contain-size contain-layout contain-paint contain-style contain content forced-color-adjust`.split(/\s+/);
const place = new Map(PROPERTIES.map((name, i) => [name, i]));

const FREE = String.raw`(?:\[.+\]|\(.+\))`, NUMBER = String.raw`(?:\d+(?:\.\d+)?(?:\/\d+)?%?|px|auto|full|none|${FREE})`, ANY = '.+';
const SIDES = { '': '', x: '-inline', y: '-block', s: '-inline-start', e: '-inline-end', t: '-top', r: '-right', b: '-bottom', l: '-left' };
const CORNERS = { '': '', s: '-start', e: '-end', t: '-top', r: '-right', b: '-bottom', l: '-left', ss: '-start-start', se: '-start-end', ee: '-end-end', es: '-end-start', tl: '-top-left', tr: '-top-right', br: '-bottom-right', bl: '-bottom-left' };
const sides = (names, make) => Object.entries(names).map(([side, name]) => make(side, name));
const LENGTH = String.raw`\[(?:(?:length|percentage|number|absolute-size|relative-size):.+|(?:-?[\d.]|calc\(|clamp\(|min\(|max\().*)\]`;
// The size of a shadow, and not its color: md, lg/20, [0_1px_2px_#000], (--my-shadow)
const SHADOW = String.raw`(?:\d?xs|sm|md|lg|\d?xl|inner|none|\[(?:-?(?:inset|\.?\d)|var\(|[^(_]*_).*\]|\((?!color:).+\))(?:/[^]+)?`;
const STOP = String.raw`(?:[\d.]+%?|\[(?:[\d.]|calc\(|(?:length|percentage|position):).*\])`, MASK_SIDES = { t: ['top'], r: ['right'], b: ['bottom'], l: ['left'], x: ['right', 'left'], y: ['top', 'bottom'] };
const ALIGN = '(?:normal|center(?:-safe)?|start|end(?:-safe)?|between|around|evenly|baseline(?:-last)?|stretch|auto)';
// Each line is a pattern for the whole class and the properties it sets. The first pattern that fits decides. A name at the
// end is the family of classes that replace each other, where the properties of some of them differ: scale-50 and scale-none.
const RULES = [
  [`(bg|text|border|divide|ring|placeholder)-opacity-${NUMBER}`, '$1-opacity'], [`@container(?:-normal)?(?:/${ANY})?`, 'container-type'], ['pointer-events-(?:none|auto)', 'pointer-events'], ['visible|invisible|collapse', 'visibility'],
  ['static|fixed|absolute|relative|sticky', 'position'], ['sr-only|not-sr-only', 'position width height padding margin overflow white-space border-width'],
  [`inset-${NUMBER}`, 'inset'], [`inset-x-${NUMBER}`, 'inset-inline'], [`inset-y-${NUMBER}`, 'inset-block'], [`(?:inset-s|start)-${NUMBER}`, 'inset-inline-start'], [`(?:inset-e|end)-${NUMBER}`, 'inset-inline-end'],
  ...['top', 'right', 'bottom', 'left'].map(side => [`${side}-${NUMBER}`, side]),
  ['isolate|isolation-auto', 'isolation'], [`z-${NUMBER}`, 'z-index'], [`order-(?:first|last|${NUMBER})`, 'order'],
  ...[['col', 'column'], ['row', 'row']].flatMap(([name, line]) => [[`${name}-start-${NUMBER}`, `grid-${line}-start`], [`${name}-end-${NUMBER}`, `grid-${line}-end`], [`${name}-(?:span-${NUMBER}|${NUMBER})`, 'grid-' + line]]),
  ['float-(?:start|end|right|left|none)', 'float'], ['clear-(?:start|end|right|left|both|none)', 'clear'], ['container', 'container'],
  ...sides(SIDES, (side, name) => [`m${side}-${ANY}`, 'margin' + name]), ['box-(?:border|content)', 'box-sizing'], [`line-clamp-${NUMBER}`, 'overflow display line-clamp'],
  ['block|inline-block|inline|flex|inline-flex|table|inline-table|table-(?:caption|cell|column|column-group|footer-group|header-group|row-group|row)|flow-root|grid|inline-grid|contents|list-item|hidden', 'display'],
  ['field-sizing-(?:content|fixed)', 'field-sizing'], [`aspect-(?:auto|square|video|${NUMBER})`, 'aspect-ratio'], [`size-${NUMBER}|size-(?:min|max|fit|[dsl]v[wh])`, 'height width'],
  ...[['h', 'height'], ['w', 'width']].flatMap(([name, size]) => [[`max-${name}-${ANY}`, 'max-' + size], [`min-${name}-${ANY}`, 'min-' + size], [`${name}-${ANY}`, size]]),
  [`flex-(?:initial|${NUMBER})`, 'flex'], [`(?:flex-)?shrink(?:-${NUMBER})?`, 'flex-shrink'], [`(?:flex-)?grow(?:-${NUMBER})?`, 'flex-grow'], [`basis-${ANY}`, 'flex-basis'],
  ['table-(?:auto|fixed)', 'table-layout'], ['caption-(?:top|bottom)', 'caption-side'], ['border-(?:collapse|separate)', 'border-collapse'], [`border-spacing-([xy])-${NUMBER}`, 'border-spacing-$1'], [`border-spacing-${NUMBER}`, 'border-spacing'],
  [`origin-(?:center|(?:top|bottom)(?:-left|-right)?|left|right|${FREE})`, 'transform-origin'],
  // scale-50 sets the scale of every axis, so it comes before scale-x-75. rotate-45 has a property of its own.
  ...['translate', 'scale'].flatMap(name => [[`${name}-([xyz])-${NUMBER}`, `${name} ${name}-$1`], [`${name}-(?:none|3d)`, name], [`${name}-${NUMBER}`, `${name} ${name}-x ${name}-y`, name]]),
  ...['rotate', 'skew'].map(name => [`${name}-([xyz])-${NUMBER}`, `transform ${name}-$1`]), [`rotate-${NUMBER}`, 'rotate'], [`skew-${NUMBER}`, 'transform skew'],
  [`perspective-origin-${ANY}`, 'perspective-origin'], [`perspective-${ANY}`, 'perspective'], ['backface-(?:visible|hidden)', 'backface-visibility'], ['transform-(?:3d|flat)', 'transform-style'], ['transform-(?:border|content|fill|stroke|view)', 'transform-box'],
  [`transform(?:-gpu|-cpu|-none|-${FREE})?`, 'transform'], [`animate-${ANY}`, 'animation'], [`cursor-(?:${FREE}|[a-z-]+)`, 'cursor'],
  ['touch-pan-(?:x|left|right)', 'touch-action pan-x'], ['touch-pan-(?:y|up|down)', 'touch-action pan-y'], ['touch-pinch-zoom', 'touch-action pinch-zoom'], ['touch-(?:auto|none|manipulation)', 'touch-action'],
  ['select-(?:none|text|all|auto)', 'user-select'], ['resize(?:-none|-x|-y)?', 'resize'], ['snap-(?:none|x|y|both)', 'scroll-snap-type'], ['snap-(?:mandatory|proximity)', 'scroll-snap-strictness'], ['snap-(?:start|end|center|align-none)', 'scroll-snap-align'], ['snap-(?:normal|always)', 'scroll-snap-stop'],
  ...sides(SIDES, (side, name) => [`scroll-m${side}-${NUMBER}`, 'scroll-margin' + name]), ...sides(SIDES, (side, name) => [`scroll-p${side}-${NUMBER}`, 'scroll-padding' + name]),
  ['list-(?:inside|outside)', 'list-style-position'], [`list-image-${ANY}`, 'list-style-image'], [`list-(?:none|disc|decimal|${FREE})`, 'list-style-type'], ['appearance-(?:none|auto)', 'appearance'],
  [`columns-${ANY}`, 'columns'], ['break-(before|inside|after)-[a-z-]+', 'break-$1'],
  [`auto-cols-${ANY}`, 'grid-auto-columns'], ['grid-flow-(?:row|col|dense|row-dense|col-dense)', 'grid-auto-flow'], [`auto-rows-${ANY}`, 'grid-auto-rows'], [`grid-cols-${ANY}`, 'grid-template-columns'], [`grid-rows-${ANY}`, 'grid-template-rows'],
  ['flex-(?:row|col)(?:-reverse)?', 'flex-direction'], ['flex-(?:wrap|nowrap|wrap-reverse)', 'flex-wrap'],
  ...[['place-content', 'place-content'], ['place-items', 'place-items'], ['content', 'align-content'], ['items', 'align-items'], ['justify-items', 'justify-items'], ['place-self', 'place-self'], ['self', 'align-self'], ['justify-self', 'justify-self'], ['justify', 'justify-content']].map(([name, property]) => [`${name}-${ALIGN}`, property]),
  [`gap-x-${ANY}`, 'column-gap'], [`gap-y-${ANY}`, 'row-gap'], [`gap-${ANY}`, 'gap'], ['(space|divide)-([xy])-reverse', '$1-$2-reverse'], [`space-([xy])-${NUMBER}`, 'space-$1'], [`divide-([xy])(?:-${NUMBER})?`, 'divide-$1'],
  ['divide-(?:solid|dashed|dotted|double|none)', 'divide-style'], [`divide-${ANY}`, 'divide-color'],
  ['truncate', 'overflow text-overflow white-space'], ['overflow-(?:([xy])-)?(?:auto|hidden|clip|visible|scroll)', 'overflow-$1'], ['overscroll-(?:([xy])-)?(?:auto|contain|none)', 'overscroll-behavior-$1'], ['scroll-(?:auto|smooth)', 'scroll-behavior'],
  ...sides(CORNERS, (side, name) => [`rounded${side && '-' + side}(?:-(?:none|full|\\d?xs|sm|md|lg|\\d?xl|${FREE}))?`, `border${name}-radius`]),
  ...sides(SIDES, (side, name) => [`border${side && '-' + side}(?:-(?:\\d+|px|${LENGTH}))?`, `border${name}-width`]), ['border-(?:solid|dashed|dotted|double|hidden|none)', 'border-style'],
  ...sides(SIDES, (side, name) => side && [`border-${side}-${ANY}`, `border${name}-color`]).filter(Boolean), [`border-${ANY}`, 'border-color'],
  ['bg-(?:fixed|local|scroll)', 'background-attachment'], ['bg-clip-(?:border|padding|content|text)', 'background-clip'], ['bg-origin-(?:border|padding|content)', 'background-origin'], ['bg-(?:no-)?repeat(?:-x|-y|-round|-space)?', 'background-repeat'],
  [`bg-(?:auto|cover|contain|size-.+|\\[(?:length|size|bg-size):.+\\])`, 'background-size'], [`bg-(?:center|(?:top|bottom)(?:-left|-right)?|(?:left|right)(?:-top|-bottom)?|position-.+|\\[(?:position|percentage):.+\\])`, 'background-position'], [`bg-blend-${ANY}`, 'background-blend-mode'],
  [`-?bg-(?:none|(?:gradient|linear|radial|conic)(?:-.+)?|\\[(?:url\\(|image:|url:|[a-z-]*gradient\\().*\\])`, 'background-image'], [`bg-${ANY}`, 'background-color'],
  ['(from|via|to)-(?:\\d+(?:\\.\\d+)?%|\\[[\\d.]+%\\])', 'gradient-$1-position'], [`(from|via|to)-${ANY}`, 'gradient-$1'],
  ['mask-(?:add|subtract|intersect|exclude)', 'mask-composite'], ['mask-(?:alpha|luminance|match)', 'mask-mode'], ['mask-type-(?:alpha|luminance)', 'mask-type'], ['mask-no-clip|mask-clip-[a-z]+', 'mask-clip'], ['mask-origin-[a-z]+', 'mask-origin'], ['mask-(?:no-)?repeat(?:-x|-y|-round|-space)?', 'mask-repeat'],
  ['mask-(?:auto|cover|contain|size-.+|\\[(?:length|size|bg-size):.+\\])', 'mask-size'], ['mask-(?:center|(?:top|bottom)(?:-left|-right)?|(?:left|right)(?:-top|-bottom)?|position-.+|\\[(?:position|percentage):.+\\])', 'mask-position'],
  // Fades at several edges and of several kinds add up to one mask.
  ...Object.entries(MASK_SIDES).flatMap(([side, edges]) => [[`mask-${side}-(from|to)-${STOP}`, ...edges.map(edge => `mask-${edge}-$1-position`)], [`mask-${side}-(from|to)-${ANY}`, ...edges.map(edge => `mask-${edge}-$1-color`)]].map(([pattern, ...properties]) => [pattern, `mask-image mask-composite ${properties.join(' ')}`])),
  [`mask-(linear|radial|conic)-(from|to)-${STOP}`, 'mask-image mask-composite mask-$1-$2-position'], [`mask-(linear|radial|conic)-(from|to)-${ANY}`, 'mask-image mask-composite mask-$1-$2-color'],
  ['mask-(?:circle|ellipse)', 'mask-radial-shape'], ['mask-radial-(?:closest|farthest)-(?:side|corner)', 'mask-radial-size'], [`mask-radial-at-${ANY}`, 'mask-radial-position'], [`mask-radial-${FREE}`, 'mask-image mask-composite mask-radial-size', 'mask-radial-size'], [`mask-(linear|conic)-${ANY}`, 'mask-image mask-composite mask-$1-position'],
  [`mask-(?:none|${FREE})`, 'mask-image'], ['(?:box-)?decoration-(?:clone|slice)', 'box-decoration-break'],
  [`fill-${ANY}`, 'fill'], [`stroke-(?:\\d+|${LENGTH})`, 'stroke-width'], [`stroke-${ANY}`, 'stroke'], ['object-(?:contain|cover|fill|none|scale-down)', 'object-fit'], [`object-${ANY}`, 'object-position'],
  ...sides(SIDES, (side, name) => [`p${side}-${ANY}`, 'padding' + name]),
  ['text-(?:left|center|right|justify|start|end)', 'text-align'], [`indent-${NUMBER}`, 'text-indent'], [`align-(?:baseline|top|middle|bottom|text-top|text-bottom|sub|super|${FREE})`, 'vertical-align'],
  ['font-(?:thin|extralight|light|normal|medium|semibold|bold|extrabold|black|\\d+|\\[(?:number:|weight:)?\\d+\\])', 'font-weight'], [`font-stretch-${ANY}`, 'font-stretch'], [`font-${ANY}`, 'font-family'],
  [`text-(?:xs|sm|base|lg|\\d*xl|${LENGTH})(?:/.+)?`, 'font-size'], [`leading-${ANY}`, 'line-height'], [`tracking-${ANY}`, 'letter-spacing'], ['text-(?:wrap|nowrap|balance|pretty)', 'text-wrap'], ['wrap-(?:break-word|anywhere|normal)|break-words', 'overflow-wrap'],
  ['break-normal', 'overflow-wrap word-break'], ['break-(?:all|keep)', 'word-break'], ['text-(?:ellipsis|clip)', 'text-overflow'], ['hyphens-(?:none|manual|auto)', 'hyphens'], ['whitespace-[a-z-]+', 'white-space'],
  ['uppercase|lowercase|capitalize|normal-case', 'text-transform'], ['italic|not-italic', 'font-style'],
  ['normal-nums', 'font-variant-numeric'], ['(ordinal|slashed-zero)', '$1 font-variant-numeric'], ['(?:lining|oldstyle)-nums', 'numeric-figure font-variant-numeric'], ['(?:proportional|tabular)-nums', 'numeric-spacing font-variant-numeric'], ['(?:diagonal|stacked)-fractions', 'numeric-fraction font-variant-numeric'],
  ['underline|overline|line-through|no-underline', 'text-decoration-line'], ['decoration-(?:solid|double|dotted|dashed|wavy)', 'text-decoration-style'], [`decoration-(?:auto|from-font|\\d+|${LENGTH})`, 'text-decoration-thickness'], [`decoration-${ANY}`, 'text-decoration-color'], [`underline-offset-${NUMBER}`, 'text-underline-offset'], ['(?:subpixel-)?antialiased', 'font-smoothing'],
  [`text-shadow-${SHADOW}`, 'text-shadow'], [`text-shadow-${ANY}`, 'text-shadow-color'], [`text-${ANY}`, 'color'], [`(placeholder|caret|accent)-${ANY}`, '$1-color'], ['scheme-[a-z-]+', 'color-scheme'], [`opacity-${NUMBER}`, 'opacity'], [`mix-blend-${ANY}`, 'mix-blend-mode'],
  ...[['shadow', 'box-shadow', 'shadow-color'], ['inset-shadow', 'inset-shadow', 'inset-shadow-color']].flatMap(([name, shape, color]) => [[`${name}(?:-${SHADOW})?`, shape], [`${name}-${ANY}`, color]]),
  ['ring-inset', 'ring-inset'], [`(ring-offset|ring|inset-ring)(?:-(?:\\d+|${LENGTH}))?`, '$1-width'], [`(ring-offset|inset-ring|ring)-${ANY}`, '$1-color'],
  ['outline-(?:none|hidden|solid|dashed|dotted|double)', 'outline-style'], [`outline-offset-${NUMBER}`, 'outline-offset'], ['outline', 'outline-width outline-style'], [`outline-(?:\\d+|${LENGTH})`, 'outline-width'], [`outline-${ANY}`, 'outline-color'],
  [`drop-shadow(?:-${SHADOW})?`, 'drop-shadow filter'], [`drop-shadow-${ANY}`, 'drop-shadow-color filter'],
  [`(backdrop-)?(blur|brightness|contrast|drop-shadow|grayscale|hue-rotate|invert|opacity|saturate|sepia)(?:-${ANY})?`, '$1$2 $1filter'], ['(backdrop-)?filter(?:-none)?', '$1filter'],
  ['transition-(?:normal|discrete)', 'transition-behavior'], [`transition(?:-${ANY})?`, 'transition-property'], [`delay-${NUMBER}`, 'transition-delay'], [`duration-(?:initial|${NUMBER})`, 'transition-duration'], [`ease-${ANY}`, 'transition-timing-function'],
  [`will-change-${ANY}`, 'will-change'], ['contain-(?:inline-)?size', 'contain contain-size'], ['contain-(layout|paint|style)', 'contain contain-$1'], [`contain-(?:none|content|strict|${FREE})`, 'contain'], [`content-(?:none|${FREE})`, 'content'], ['forced-color-adjust-(?:auto|none)', 'forced-color-adjust'],
].map(([pattern, ...rule]) => [new RegExp(`^(?:${pattern})$`), ...rule]);
// Properties that several classes add to together. They do not name a family when the class sets another one.
const SHARED = ['transform', 'translate', 'scale', 'touch-action', 'filter', 'backdrop-filter', 'font-variant-numeric', 'mask-image', 'mask-composite', 'contain'];
// Marks for group-hover: and peer-focus:, without a style of their own. Tailwind puts them first, as classes it does not know.
const MARK = /^(?:group|peer)(?:\/.+)?$/;

/**
 * The properties that a class sets, without its variants, and the family of classes that replace it, or null for a class
 * that Tailwind does not have.
 */
function propertiesOf(utility) {
  const own = /^\[(--[^\s:]+|[a-z-]+):.+\]$/.exec(utility);
  if (own) return { properties: [own[1]], family: own[1] };
  for (const [pattern, names, family] of RULES) {
    const match = pattern.exec(utility);
    if (!match) continue;
    // Sides without a letter, as in overflow-hidden, leave a hyphen at the end.
    const properties = names.replace(/\$(\d)/g, (_, at) => match[at] ?? '').split(' ').map(name => name.replace(/-$/, ''));
    return { properties, family: family ?? properties.join(' ') };
  }
  return null;
}

// The variants in Tailwind's order. A line with a hyphen at the end stands for every variant that begins that way.
const VARIANTS = `* ** not- group- peer- first-letter first-line marker selection file placeholder backdrop details-content before after first last only odd
  even first-of-type last-of-type only-of-type visited target open default checked indeterminate placeholder-shown autofill optional required valid
  invalid user-valid user-invalid in-range out-of-range read-only empty focus-within hover focus focus-visible active enabled disabled inert in- has-
  aria- data- nth- nth-last- nth-of-type- nth-last-of-type- supports- motion-safe motion-reduce contrast-more contrast-less max- min- @max- @ portrait
  landscape ltr rtl dark starting print forced-colors inverted-colors pointer- any-pointer- noscript`.split(/\s+/);
const plainVariants = new Map(VARIANTS.map((name, i) => [name, i])), prefixes = VARIANTS.filter(name => /[-@]$/.test(name)).sort((a, b) => b.length - a.length);
const SCREENS = { sm: 40, md: 48, lg: 64, xl: 80, '2xl': 96 };
const CONTAINERS = { '3xs': 16, '2xs': 18, xs: 20, sm: 24, md: 28, lg: 32, xl: 36, '2xl': 42, '3xl': 48, '4xl': 56, '5xl': 64, '6xl': 72, '7xl': 80 };
// A width in rem: "md", or "[600px]".
function width(name, names) {
  if (Object.hasOwn(names, name)) return names[name];
  const [, number, unit] = /^\[([\d.]+)(px|rem|em)?/.exec(name) || [];
  return number ? number / (unit === 'px' ? 16 : 1) : 1000;
}
// A variant as [group, size within the group, text].
function variantKey(name) {
  if (Object.hasOwn(SCREENS, name)) return [plainVariants.get('min-'), SCREENS[name], name];
  if (plainVariants.has(name)) return [plainVariants.get(name), 0, name];
  const prefix = prefixes.find(start => name.startsWith(start));
  // Variants of the reader's own, such as [&_svg]:, come last.
  if (!prefix) return [VARIANTS.length, 0, name.replace(/\]$/, '')];
  const rest = name.slice(prefix.length), group = plainVariants.get(prefix);
  if (prefix === 'max-') return [group, -width(rest, SCREENS), name];
  if (prefix === 'min-') return [group, width(rest, SCREENS), name];
  if (prefix.startsWith('@')) return [group, (prefix === '@max-' ? -1 : 1) * width(rest.replace(/^min-|\/(?<!\/.*?\/).*$/g, ''), CONTAINERS), name];
  // group-hover comes before group-focus, as hover does before focus.
  return [group, ['group-', 'peer-', 'not-', 'in-', 'has-'].includes(prefix) ? variantKey(rest.replace(/\/(?<!\/.*?\/).*$/, ''))[0] : 0, name];
}
const natural = new Intl.Collator('en', { numeric: true }), byText = (a, b) => natural.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
const compareKeys = (a, b) => a[0] - b[0] || a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0);
function compare(a, b) {
  // The last variant of each class decides first.
  for (let i = 0; i < Math.max(a.variants.length, b.variants.length); i++) {
    if (!a.variants[i] || !b.variants[i]) return a.variants[i] ? 1 : -1;
    const order = compareKeys(a.variants[i], b.variants[i]);
    if (order) return order;
  }
  for (let i = 0; i < Math.max(a.places.length, b.places.length); i++) {
    const order = (a.places[i] ?? PROPERTIES.length) - (b.places[i] ?? PROPERTIES.length);
    if (order) return order;
  }
  return byText(a.utility, b.utility);
}
// Names as the classes have them: margin-t for mt-4, padding-x for px-2, gap-y for gap-y-1.
const shortSides = Object.fromEntries(Object.entries(SIDES).filter(([side]) => side).map(([side, name]) => [name, '-' + side]));
const familyName = property => ({ 'column-gap': 'gap-x', 'row-gap': 'gap-y' })[property] ?? property.replace(/^(margin|padding)(-.+)$/, (_, name, side) => name + shortSides[side]);

/**
 * Sorts classes. `split` cuts "md:hover:p-4" into its parts. Returns { sorted, unknown, conflicts } with the classes that
 * are not Tailwind's, and a [name, classes] pair for each property that several classes with the same variants set.
 */
export function sortTailwind(tokens, split) {
  const first = [], known = [], families = new Map();
  for (const token of tokens) {
    const parts = split(token), last = parts.pop() ?? '', important = /^!|!$/.test(last), utility = last.replace(/^!|!$/g, '').replace(/^-/, '');
    const found = propertiesOf(utility);
    if (!found) { first.push(token); continue; }
    const { properties, family: sets } = found;
    known.push({ token, utility, variants: parts.map(variantKey).sort((a, b) => compareKeys(b, a)), places: properties.map(name => place.get(name) ?? PROPERTIES.length).sort((a, b) => a - b) });
    const family = [...parts].sort().join(':') + (important ? '!' : '') + '|' + sets;
    if (!families.has(family)) families.set(family, { name: familyName(sets.split(' ').find(name => !SHARED.includes(name)) ?? sets.split(' ')[0]), classes: new Set() });
    families.get(family).classes.add(token);
  }
  return {
    sorted: [...first, ...known.sort(compare).map(({ token }) => token)], unknown: [...new Set(first)].filter(token => !MARK.test(token)),
    conflicts: [...families.values()].filter(({ classes }) => classes.size > 1).map(({ name, classes }) => [name, [...classes].join(', ')]),
  };
}
