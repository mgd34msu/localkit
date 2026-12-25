// How colors look with a color-vision deficiency. No page access.
//
// The matrices are from Machado, Oliveira and Fernandes, "A Physiologically-based Model for Simulation of Color Vision
// Deficiency" (2009). They count in linear light, not in the stored sRGB values. The deficiencies that end in "opia" have
// severity 1.0, the milder ones that end in "omaly" 0.5. Without any color vision only the luminance of ITU-R BT.709 is left.
const light = [.2126, .7152, .0722];
export const VISION = {
  Protanopia: [.152286, 1.052583, -.204868, .114503, .786281, .099216, -.003882, -.048116, 1.051998],
  Protanomaly: [.458064, .679578, -.137642, .092785, .846313, .060902, -.007494, -.016807, 1.024301],
  Deuteranopia: [.367322, .860646, -.227968, .280085, .672501, .047413, -.01182, .04294, .968881],
  Deuteranomaly: [.547494, .607765, -.155259, .181692, .781742, .036566, -.01041, .027275, .983136],
  Tritanopia: [1.255528, -.076749, -.178779, -.078411, .930809, .147602, .004733, .691367, .3039],
  Tritanomaly: [1.017277, .027029, -.044306, -.006113, .958479, .047634, .006379, .248708, .744913],
  Achromatopsia: [...light, ...light, ...light],
  Achromatomaly: Array.from({ length: 9 }, (_, i) => (light[i % 3] + (i % 4 ? 0 : 1)) / 2),
};

let toLinear, toStored; // tables: stored value -> linear light, linear light in steps -> stored value
const STEPS = 65535;
function makeTables() {
  toLinear = Float32Array.from({ length: 256 }, (_, i) => { const value = i / 255; return STEPS * (value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4); });
  toStored = Uint8ClampedArray.from({ length: STEPS + 1 }, (_, i) => { const value = i / STEPS; return 255 * (value <= .0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - .055); });
}
const stored = value => toStored[value < 0 ? 0 : value > STEPS ? STEPS : value + .5 | 0];
// Changes RGBA bytes to what someone with this deficiency sees. The name is one of those in VISION.
export function simulateVision(data, name) {
  if (!toStored) makeTables();
  const [rr, rg, rb, gr, gg, gb, br, bg, bb] = VISION[name];
  for (let i = 0; i < data.length; i += 4) {
    const r = toLinear[data[i]], g = toLinear[data[i + 1]], b = toLinear[data[i + 2]];
    data[i] = stored(rr * r + rg * g + rb * b);
    data[i + 1] = stored(gr * r + gg * g + gb * b);
    data[i + 2] = stored(br * r + bg * g + bb * b);
  }
}
