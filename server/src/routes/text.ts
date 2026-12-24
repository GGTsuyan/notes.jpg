import { LIMITS } from '@notes-jpg/shared';
import { Router } from 'express';
import { z } from 'zod';
import { withMorePractice } from '../ai/practice.js';
import { buildLocalExtraction, type LocalPage } from '../ai/local/study.js';
import { normalizeStudyData } from '../ai/normalize.js';
import type { Config } from '../config.js';
import { HttpError } from '../errors.js';
import { createRateLimiter, type RateLimitStoreFactory } from '../middleware/limits.js';
import { displayName, pageNames, type ExpectedPage } from '../upload/prepare.js';

export interface TextRouteDeps {
  config: Config;
  now: () => Date;
  rateLimitStore?: RateLimitStoreFactory;
}

const TypedNotesSchema = z.object({
  files: z
    .array(
      z.object({
        name: z.string().max(1_000),
        pageCount: z.number().int().min(1).max(LIMITS.maxPages),
        text: z.string().max(LIMITS.extractedText),
      }),
    )
    .min(1)
    .max(LIMITS.maxPages),
});

/**
 * `POST /api/text` — a study set from text the student typed for each uploaded file, for when no
 * reader could read the pages (D99). By design this router has no access to a reader or the daily
 * quota: the text is only worked on here. The pages come back named as /api/process names them,
 * so they still match the uploaded files.
 */
export function textRouter({ config, now, rateLimitStore }: TextRouteDeps): Router {
  const router = Router();
  const limiter = createRateLimiter(
    {
      name: 'text-minute',
      windowMs: 60_000,
      limit: config.limits.rateLimitPerMin,
      message: 'Too many requests. Please wait a minute and try again.',
    },
    rateLimitStore,
  );

  router.post('/text', limiter, (req, res) => {
    const parsed = TypedNotesSchema.safeParse(req.body);
    if (!parsed.success) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        'The text couldn’t be used. Shorten it a little.',
      );
    }
    const { files } = parsed.data;
    if (files.every((f) => !f.text.trim())) {
      throw new HttpError(400, 'VALIDATION_ERROR', 'Type the text of at least one page.');
    }
    const pages: LocalPage[] = [];
    const expected: ExpectedPage[] = [];
    for (const file of files) {
      // One box per file: a PDF's text goes with its first page.
      for (const [i, sourceName] of pageNames(displayName(file.name), file.pageCount).entries()) {
        const pageNumber = pages.length + 1;
        const text = i === 0 ? file.text.replace(/\r\n?/g, '\n').trim() : '';
        pages.push({ pageNumber, text, confidence: 'high', unclearSegments: [] });
        expected.push({ pageNumber, sourceName });
      }
    }
    if (pages.length > LIMITS.maxPages) {
      throw new HttpError(
        400,
        'VALIDATION_ERROR',
        `These files have ${pages.length} pages. The limit is ${LIMITS.maxPages}.`,
      );
    }
    const fallbackTitle = displayName(files[0]!.name).replace(/\.[A-Za-z0-9]+$/, '') || 'Notes';
    const raw = buildLocalExtraction({ pages, fallbackTitle, notice: null });
    res
      .set('Cache-Control', 'no-store')
      .json({ data: withMorePractice(normalizeStudyData(raw, { pages: expected, now: now() })) });
  });

  return router;
}
