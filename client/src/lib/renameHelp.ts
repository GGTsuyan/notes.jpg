import type { Platform } from './download';

/** Exact steps to change a file's ending, per system. `b` is the name without `.jpg`. */
export const RENAME_STEPS: Record<
  Exclude<Platform, 'other'>,
  { label: string; steps: (b: string) => string }
> = {
  windows: {
    label: 'Windows',
    steps: (b) =>
      `Windows hides file endings, so a rename can leave “.jpg” on the end. In File Explorer, choose View › Show › File name extensions (Windows 11), or tick “File name extensions” on the View tab (Windows 10). Then rename ${b}.jpg to ${b}.html and accept the warning. If Type still says “JPG File”, the name is ${b}.html.jpg — remove the .jpg.`,
  },
  ios: {
    label: 'iPhone and iPad',
    steps: (b) =>
      `Files hides file endings, so a rename can leave “.jpg” on the end (${b}.html.jpg). In Files, open the folder, tap ⋯ › View Options and turn on “Show All Extensions”. Then touch and hold the file, tap Rename, replace .jpg with .html and confirm the new ending.`,
  },
  mac: {
    label: 'Mac',
    steps: (b) =>
      `Select the file, choose File › Get Info, and under Name & Extension change ${b}.jpg to ${b}.html and untick “Hide extension”. Or turn on Finder › Settings › Advanced › “Show all filename extensions” and rename it in Finder.`,
  },
  android: {
    label: 'Android',
    steps: () =>
      'The Files app may not let you change a file’s ending. Use the single-format downloads below instead.',
  },
};

/** One line under the notes.jpg option, before download. */
export function renameHint(platform: Platform): string | undefined {
  if (platform === 'android')
    return 'Android may not let you rename it — the single formats below always work.';
  if (platform === 'other') return undefined;
  return 'Turn on file name extensions first, so the new ending replaces .jpg.';
}
