import type { Platform } from './download';

export interface RenameGuide {
  label: string;
  /** Why the steps matter on this system (one sentence). */
  intro: string;
  /** Short numbered steps. `b` is the file name without `.jpg`. */
  steps: (b: string) => string[];
}

/** Exact steps to change a file's ending, per system, as short numbered steps. */
export const RENAME_STEPS: Record<Exclude<Platform, 'other'>, RenameGuide> = {
  windows: {
    label: 'Windows',
    intro: 'Windows hides file endings, so a rename can leave “.jpg” on the end.',
    steps: (b) => [
      'In File Explorer, choose View › Show › File name extensions (Windows 11), or tick “File name extensions” on the View tab (Windows 10).',
      `Rename ${b}.jpg to ${b}.html and accept the warning.`,
      `If Type still says “JPG File”, the name is ${b}.html.jpg — remove the .jpg.`,
    ],
  },
  ios: {
    label: 'iPhone and iPad',
    intro: 'Files hides file endings, so a rename can leave “.jpg” on the end ({b}.html.jpg).',
    steps: (b) => [
      'Open the Files app and go to Downloads (On My iPhone › Downloads, or iCloud Drive › Downloads).',
      'Tap ⋯ at the top, then View Options, and turn on “Show All Extensions”.',
      `Touch and hold ${b}.jpg, then tap Rename.`,
      'Replace .jpg with .html, tap Done, then tap “Use .html”.',
    ],
  },
  mac: {
    label: 'Mac',
    intro: 'Finder may hide the ending, so check it in Get Info.',
    steps: (b) => [
      'Select the file in Finder and choose File › Get Info.',
      `Under Name & Extension, change ${b}.jpg to ${b}.html and untick “Hide extension”.`,
      'Or turn on Finder › Settings › Advanced › “Show all filename extensions” and rename it in Finder.',
    ],
  },
  android: {
    label: 'Android',
    intro: 'The Files app may not let you change a file’s ending.',
    steps: (b) => [
      `In your file manager, touch and hold ${b}.jpg, then tap ⋮ › Rename.`,
      'If you can edit the ending, replace .jpg with .html.',
      'If you can’t, use the single-format downloads below instead — they work everywhere.',
    ],
  },
};

/** The intro with the file name filled in (iOS mentions the doubled ending). */
export function renameIntro(guide: RenameGuide, b: string): string {
  return guide.intro.replace('{b}', b);
}

/** One line under the notes.jpg option, before download. */
export function renameHint(platform: Platform): string | undefined {
  if (platform === 'android')
    return 'Android may not let you rename it — the single formats below always work.';
  if (platform === 'other') return undefined;
  return 'Turn on file name extensions first, so the new ending replaces .jpg.';
}
