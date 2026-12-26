// An <img> with this address, ready to be drawn. In Firefox decode() does not wait for drawings that are in a drawing, but the
// load event does. With `isPart` the file is cut off, and Safari shows what is there of it only without decode().
export async function readyImage(address, isPart = false) {
  const image = new Image();
  await new Promise((resolve, reject) => { image.onload = resolve; image.onerror = () => reject(new Error('The browser cannot draw this picture.')); image.src = address; });
  if (!isPart) await image.decode();
  return image;
}
