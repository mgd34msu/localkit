/**
 * Shows a stream of the camera or the screen in a video element. In WebKit it now and then does not begin to play until the
 * element gets it once more, so it is tried up to `tries` times, each for `wait` milliseconds. The last try stays as it is.
 * It ends when the page takes the stream away.
 */
export async function playStream(video, stream, { tries = 4, wait = 2000 } = {}) {
  for (let i = 0; i < tries && (!i || video.isConnected && video.srcObject === stream); i++) {
    video.srcObject = null;
    video.srcObject = stream;
    if (await Promise.race([video.play().then(() => true, () => true), new Promise(resolve => { setTimeout(resolve, wait); })])) return;
  }
}
