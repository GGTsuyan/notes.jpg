import { continueRender, delayRender, staticFile } from 'remotion';

/** Inter (SIL OFL), bundled in public/fonts so renders don't depend on the machine's fonts. */
const faces: Array<[string, string]> = [
  ['400', 'Inter-Regular.otf'],
  ['500', 'Inter-Medium.otf'],
  ['600', 'Inter-SemiBold.otf'],
  ['700', 'Inter-Bold.otf'],
];

let loaded = false;
export const ensureFonts = () => {
  if (loaded || typeof document === 'undefined') return;
  loaded = true;
  const handle = delayRender('Loading Inter');
  Promise.all(
    faces.map(([weight, file]) => {
      const face = new FontFace('Inter', `url(${staticFile(`fonts/${file}`)})`, { weight });
      document.fonts.add(face);
      return face.load();
    }),
  )
    .then(() => continueRender(handle))
    .catch((err) => {
      console.error(err);
      continueRender(handle);
    });
};
