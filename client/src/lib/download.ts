import { extensionOf, slugify, type UploadItem } from './files';

/** Triggers a browser download of a Blob/File under `filename`. */
export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Give the browser a moment to start the download before releasing the URL.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** File names for downloading original images: `title.jpg`, or `title-page-1.jpg`, … for several. */
export function originalImageNames(title: string, images: readonly UploadItem[]): string[] {
  const slug = slugify(title);
  return images.map((item, index) => {
    const ext =
      extensionOf(item.file.name) === 'jpeg' ? 'jpg' : extensionOf(item.file.name) || 'jpg';
    return images.length === 1 ? `${slug}.${ext}` : `${slug}-page-${index + 1}.${ext}`;
  });
}

/** iPhone, iPad or iPod (iPadOS reports itself as a Mac with a touch screen). */
export function isIosDevice(
  nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator,
): boolean {
  return (
    /iPhone|iPad|iPod/.test(nav.userAgent) ||
    (/Macintosh/.test(nav.userAgent) && nav.maxTouchPoints > 1)
  );
}

export type Platform = 'ios' | 'android' | 'windows' | 'mac' | 'other';

/** The device's system, to show the right steps for changing a file's ending. */
export function detectPlatform(
  nav: Pick<Navigator, 'userAgent' | 'maxTouchPoints'> = navigator,
): Platform {
  if (isIosDevice(nav)) return 'ios';
  if (/Android/.test(nav.userAgent)) return 'android';
  if (/Windows/.test(nav.userAgent)) return 'windows';
  if (/Macintosh|Mac OS X/.test(nav.userAgent)) return 'mac';
  return 'other';
}
