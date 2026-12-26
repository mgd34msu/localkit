// Safari 27 can stop a page for good when it lays out a video while it reads the first part of a WebM file: the page waits
// for the player, and the player waits for the page. So such a video gets its place on the page when its size is known. Until
// then it has nothing to show anyway.
const LONGEST = 5000; // milliseconds, for a browser that reads nothing before Play is pressed

/** Call it before the video gets the address of `file`. */
export function placeWhenRead(video, file) {
  if (!/webm|matroska/i.test(file.type) && !/\.(?:webm|mkv)$/i.test(file.name ?? '')) return;
  const end = new AbortController(), show = () => { end.abort(); clearTimeout(timer); if (video.placing === end) video.removeAttribute('data-unread'); };
  video.placing?.abort();
  video.placing = end;
  video.setAttribute('data-unread', '');
  const timer = setTimeout(show, LONGEST);
  for (const name of ['loadedmetadata', 'error']) video.addEventListener(name, show, { signal: end.signal });
}
