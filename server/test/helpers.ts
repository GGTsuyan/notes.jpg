import { loadConfig, type Config } from '../src/config.js';
import type { AiProvider, ExtractionInput, ExtractOptions } from '../src/ai/provider.js';

/** Test config: exports build inline (no worker threads) unless a test opts in. */
export function testConfig(env: Record<string, string> = {}): Config {
  return loadConfig({ NODE_ENV: 'test', EXPORT_WORKERS: 'false', ...env });
}

export const silentLogger = { error: () => {}, info: () => {} };

/** Fake AI provider: records calls and answers with `respond` (no network, D5). */
export class FakeProvider implements AiProvider {
  readonly name = 'fake';
  calls: ExtractionInput[] = [];
  constructor(
    private readonly respond: (input: ExtractionInput, options?: ExtractOptions) => unknown,
  ) {}
  async extract(input: ExtractionInput, options?: ExtractOptions): Promise<unknown> {
    this.calls.push(input);
    return this.respond(input, options);
  }
}

/** A plausible model answer for `pageCount` pages (what Gemini returns in JSON mode). */
export function aiAnswer(pageCount: number) {
  return {
    title: 'Cell Biology',
    subject: 'Biology',
    language: ['en', 'fil'],
    pages: Array.from({ length: pageCount }, (_, i) => ({
      pageNumber: i + 1,
      extractedText: `Page ${i + 1}: cell = basic unit of life. Ang nucleus ay may DNA.`,
      confidence: 'high',
      unclearSegments: [],
    })),
    warnings: [],
    topics: [
      {
        key: 't1',
        title: 'Cells',
        summary: 'Cells are the basic unit of life.',
        keyPoints: ['Cell = basic unit of life', 'Nucleus holds DNA'],
      },
    ],
    definitions: [{ term: 'Cell', definition: 'Basic unit of life', topicKey: 't1' }],
    flashcards: [{ front: 'What holds DNA?', back: 'The nucleus', topicKey: 't1' }],
    quiz: [
      {
        question: 'What is the basic unit of life?',
        choices: ['Cell', 'Atom', 'Organ', 'Tissue'],
        answerIndex: 0,
        explanation: 'The notes say: cell = basic unit of life.',
        topicKey: 't1',
      },
    ],
    mindMap: [
      { key: 'm1', label: 'Biology', parentKey: null },
      { key: 'm2', label: 'Cells', parentKey: 'm1' },
      { key: 'm3', label: 'Nucleus', parentKey: 'm2' },
    ],
  };
}
