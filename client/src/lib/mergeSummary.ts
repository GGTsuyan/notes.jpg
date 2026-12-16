import { LIMITS, type MergeCounts, type MergeReport } from '@notes-jpg/shared';

const NOUNS: Record<keyof MergeCounts, [string, string]> = {
  pages: ['page', 'pages'],
  topics: ['topic', 'topics'],
  keyPoints: ['key point', 'key points'],
  definitions: ['definition', 'definitions'],
  flashcards: ['flashcard', 'flashcards'],
  quiz: ['quiz question', 'quiz questions'],
  mindMapNodes: ['mind map item', 'mind map items'],
  warnings: ['warning', 'warnings'],
};

const MAX: Partial<Record<keyof MergeCounts, number>> = {
  pages: LIMITS.maxPages,
  topics: LIMITS.maxTopics,
  keyPoints: LIMITS.maxKeyPoints,
  definitions: LIMITS.maxDefinitions,
  flashcards: LIMITS.maxFlashcards,
  quiz: LIMITS.maxQuiz,
  mindMapNodes: LIMITS.maxMindMapNodes,
  warnings: LIMITS.maxWarnings,
};

function list(counts: MergeCounts, withMax = false, skip: (keyof MergeCounts)[] = []): string {
  const parts = (Object.keys(NOUNS) as (keyof MergeCounts)[])
    .filter((k) => counts[k] > 0 && !skip.includes(k))
    .map((k) => {
      const [one, many] = NOUNS[k];
      const text = `${counts[k]} ${counts[k] === 1 ? one : many}`;
      return withMax && MAX[k]
        ? `${text} (limit ${MAX[k]}${k === 'keyPoints' ? ' per topic' : ''})`
        : text;
    });
  if (parts.length <= 1) return parts.join('');
  return `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;
}

/** Plain-language lines describing an "Add pages" merge (what was added, skipped, trimmed). */
export function describeMerge(report: MergeReport): string[] {
  const lines: string[] = [];
  const added = list(report.added);
  lines.push(added ? `Added ${added}.` : 'Nothing new was found on these pages.');
  const dupes = list(report.duplicates, false, ['topics', 'mindMapNodes']);
  if (dupes) lines.push(`Skipped ${dupes} you already had.`);
  const trimmed = list(report.trimmed, true);
  if (trimmed) lines.push(`Not added because a limit was reached: ${trimmed}.`);
  return lines;
}
