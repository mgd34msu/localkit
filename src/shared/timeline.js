// The timeline of Video Studio: how long each clip runs, how large the export is, where crop, flips and rotation
// put the picture, how loud a clip is, and the FFmpeg arguments that follow from all of it. The preview and the
// export both ask here, so they agree. Nothing touches the page, so Node can test it.
//
// A clip is { duration, w, h, trimStart, trimEnd, speed, volume, mute, fadeIn, fadeOut, rot, flipH, flipV, crop, text }.
// Trims and fades are seconds of the source file. `crop` is { x, y, w, h } in shares of the picture in the file. Crop
// comes first, then the flips, then the rotation (clockwise). `text` is { str, size, color, x, y } in the exported frame.
import { clamp } from '../tools/schema.js';
import { tempoFilter, tracksOf } from './media.js';

export const RATE = 30;
// The encoders stop at 16,384 pixels per side, and far below that the engine has no memory left.
const LONGEST_SIDE = 8192;
const whole = { x: 0, y: 0, w: 1, h: 1 };
export const even = size => Math.max(2, Math.round(size / 2) * 2);
const short = number => String(Number(number.toFixed(6)));

export const startOf = clip => clip.trimStart || 0;
export const endOf = clip => clip.trimEnd ?? clip.duration;
// Seconds that a clip takes in the export, in whole frames. So picture and sound of every clip end together.
export const clipLength = clip => Math.max(1, Math.round((endOf(clip) - startOf(clip)) / clip.speed * RATE)) / RATE;
export const timelineLength = clips => clips.reduce((total, clip) => total + clipLength(clip), 0);

// ---- Picture
const isTurned = clip => clip.rot === 90 || clip.rot === 270;
const turn = ({ x, y, w, h }, angle) => ({
  0: { x, y, w, h }, 90: { x: 1 - y - h, y: x, w: h, h: w }, 180: { x: 1 - x - w, y: 1 - y - h, w, h }, 270: { x: y, y: 1 - x - w, w: h, h: w },
})[angle || 0];
const flip = ({ x, y, w, h }, clip) => ({ x: clip.flipH ? 1 - x - w : x, y: clip.flipV ? 1 - y - h : y, w, h });
// An area of the picture in the file, as it appears on the screen, and the other way round.
export const areaOnScreen = (clip, area) => turn(flip(area, clip), clip.rot);
export const areaInFile = (clip, area) => flip(turn(area, (360 - (clip.rot || 0)) % 360), clip);
// Size of the picture after crop and rotation, or after the rotation only.
export function shownSize(clip, { cropped = true } = {}) {
  const area = (cropped && clip.crop) || whole, w = clip.w * area.w, h = clip.h * area.h;
  return isTurned(clip) ? { w: h, h: w } : { w, h };
}
// Size of the exported frame. The first clip decides what the project leaves open. `height` is a number or 'orig'.
export function frameSize(clips, { aspect = null, height = 'orig' } = {}) {
  const first = clips.length ? shownSize(clips[0]) : { w: 1280, h: 720 };
  const tall = height === 'orig' ? first.h : Number(height), wide = tall * (aspect || first.w / first.h);
  const scale = Math.min(1, LONGEST_SIDE / Math.max(wide, tall));
  return { w: even(wide * scale), h: even(tall * scale) };
}
// The place of the picture in the frame, in whole pixels. The rest of the frame stays black.
export function placeInFrame(clip, frame) {
  const size = shownSize(clip), scale = Math.min(frame.w / size.w, frame.h / size.h);
  const w = Math.min(frame.w, even(size.w * scale)), h = Math.min(frame.h, even(size.h * scale));
  return { x: Math.floor((frame.w - w) / 4) * 2, y: Math.floor((frame.h - h) / 4) * 2, w, h };
}
// Styles for a video element that shows a clip inside a box of the given size, which cuts off what is outside.
export function videoStyle(clip, box, { cropped = true } = {}) {
  const { x, y, w, h } = (cropped && clip.crop) || whole, stretch = isTurned(clip) ? box.h / box.w : 1;
  const percent = share => short(share * 100) + '%';
  return {
    width: percent(stretch / w), height: percent(1 / stretch / h),
    transform: `translate(-50%, -50%) rotate(${clip.rot || 0}deg) scale(${clip.flipH ? -1 : 1}, ${clip.flipV ? -1 : 1}) translate(${percent(.5 - x - w / 2)}, ${percent(.5 - y - h / 2)})`,
  };
}
// Letter size in pixels. The size that the user enters is for a frame whose shorter side has 720 pixels.
export const textPixels = (text, frame) => text.size * Math.min(frame.w, frame.h) / 720;

// ---- Sound
function fadesOf(clip) {
  const length = clipLength(clip), cut = seconds => Math.min(length, Math.max(0, seconds || 0) / clip.speed);
  return { length, up: cut(clip.fadeIn), down: cut(clip.fadeOut) };
}
// How loud a clip is at a position in its file, where 1 is the level in the file, unless it is muted.
export function soundLevel(clip, at) {
  const { length, up, down } = fadesOf(clip), time = (at - startOf(clip)) / clip.speed;
  return clip.volume * (up ? clamp(time / up, 0, 1) : 1) * (down ? clamp((length - time) / down, 0, 1) : 1);
}

// ---- FFmpeg
const HDR = /^(?:smpte2084|arib-std-b67)$/;
// Files that do not state their colors are read as browsers read them. The result is always BT.709.
const matrixOf = track => /^(?:bt709|bt470bg|smpte170m|smpte240m|fcc|bt2020nc)$/.test(track.color_space) ? track.color_space : track.height < 720 ? 'smpte170m' : 'bt709';
const TONE_MAP = 'zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv';
export const colorArgs = ['-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
function pictureFilters(clip, track, frame, round) {
  const { x, y, w, h } = placeInFrame(clip, frame), { crop } = clip, hdr = HDR.test(track.color_transfer);
  return [
    // The input starts at a keyframe before the clip, with times below 0. The last picture before 0 is the one shown
    // when the clip begins, and the last one of all stays until the clip ends.
    `setpts='if(N,PTS,min(PTS,0))/${short(clip.speed)}'`, `fps=${RATE}:round=${round}`, 'tpad=stop_mode=clone:stop=-1', `trim=start=0:end=${short(clipLength(clip))}`,
    crop && `crop=iw*${short(crop.w)}:ih*${short(crop.h)}:iw*${short(crop.x)}:ih*${short(crop.y)}`,
    clip.flipH && 'hflip', clip.flipV && 'vflip',
    { 90: 'transpose=1', 180: 'hflip,vflip', 270: 'transpose=2' }[clip.rot],
    hdr ? TONE_MAP : `setparams=colorspace=${matrixOf(track)}`,
    `scale=${w}:${h}${hdr ? '' : ':out_color_matrix=bt709:out_range=tv'}`, 'format=yuv420p', `pad=${frame.w}:${frame.h}:${x}:${y}`, 'setsar=1',
    'setparams=colorspace=bt709:color_primaries=bt709:color_trc=bt709:range=tv',
  ].filter(Boolean).join(',');
}
function soundFilters(clip, track) {
  const { length, up, down } = fadesOf(clip);
  return [
    `atrim=start=0:end=${short(endOf(clip) - startOf(clip))}`, 'aresample=48000:async=1:first_pts=0',
    // The engine makes one channel quieter when it turns it into two.
    track.channels === 1 ? 'pan=stereo|c0=c0|c1=c0' : 'aformat=channel_layouts=stereo',
    clip.speed !== 1 && tempoFilter(clip.speed),
    clip.volume !== 1 && `volume=${short(clip.volume)}`,
    up > 0 && `afade=t=in:d=${short(up)}`, down > 0 && `afade=t=out:st=${short(length - down)}:d=${short(down)}`,
    // Without sound in the file there are no times to go on with, so they are counted here.
    'apad', 'asetpts=N/SR/TB', `atrim=end=${short(length)}`, 'aformat=sample_fmts=fltp',
  ].filter(Boolean).join(',');
}
// Inputs and filters that play the clips one after the other, as [picture] and [sound] of the graph.
// `parts` are { clip, name, info, text }: the name of the file in the engine, what job.probe() says about it, and
// { name, x, y } of the picture that holds the text. `round` 'up' never shows a picture before its time.
export function timelineGraph(parts, frame, { picture = true, sound = true, round = 'near' } = {}) {
  const inputs = [], filters = [];
  let count = 0;
  const input = (...args) => { inputs.push(...args); return count++; };
  const labels = parts.map(({ clip, name, info, text }, i) => {
    const { video: [shown], audio: [heard] } = tracksOf(info), start = startOf(clip);
    if (picture && !shown) throw new Error(`"${clip.name}" has no picture.`);
    // Each clip reads the file on its own, from its start on. That skips what comes before and keeps nothing waiting.
    const from = input(...(start > 0 ? ['-noaccurate_seek', '-ss', short(start)] : []), '-i', name);
    if (picture) {
      const letters = text && input('-i', text.name);
      filters.push(`[${from}:${shown.index}]${pictureFilters(clip, shown, frame, round)}[${text ? 'p' : 'v'}${i}]`);
      if (text) filters.push(`[p${i}][${letters}:v]overlay=${text.x}:${text.y}[v${i}]`);
    }
    if (sound) filters.push((heard && !clip.mute ? `[${from}:${heard.index}]${soundFilters(clip, heard)}` : `anullsrc=channel_layout=stereo:sample_rate=48000,atrim=end=${short(clipLength(clip))},aformat=sample_fmts=fltp`) + `[a${i}]`);
    return (picture ? `[v${i}]` : '') + (sound ? `[a${i}]` : '');
  });
  filters.push(`${labels.join('')}concat=n=${parts.length}:v=${Number(picture)}:a=${Number(sound)}${picture ? '[picture]' : ''}${sound ? '[sound]' : ''}`);
  return { inputs, filters };
}
