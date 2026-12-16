import {
  AiProviderError,
  type AiProvider,
  type ExtractOptions,
  type ExtractionInput,
} from '../provider.js';
import { readFiles, tesseractOcr, type OcrFn } from './read.js';
import { buildLocalExtraction } from './study.js';

/** No-AI provider: OCR / PDF text + rule-based study material. Same raw output shape as Gemini. */
export class LocalReader implements AiProvider {
  readonly name = 'local';
  constructor(private readonly ocr: OcrFn = tesseractOcr) {}

  async extract(input: ExtractionInput, options: ExtractOptions = {}): Promise<unknown> {
    try {
      const pages = await readFiles(input.files, this.ocr, options.signal);
      const fallbackTitle = input.files[0]?.sourceName.replace(/\.[A-Za-z0-9]+$/, '') ?? 'Notes';
      return buildLocalExtraction({ pages, fallbackTitle });
    } catch (err) {
      if (options.signal?.aborted) throw new AiProviderError('aborted', 'Client disconnected');
      throw new AiProviderError('upstream', `Local reader failed: ${String(err).slice(0, 300)}`);
    }
  }
}
