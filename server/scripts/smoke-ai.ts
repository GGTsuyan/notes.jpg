/**
 * One real Gemini extraction on a generated "handwritten notes" image.
 *   npm run smoke:ai -w server
 * Skips (exit 0) when GEMINI_API_KEY is not set. Uses one request of your free-tier quota.
 */
import sharp from 'sharp';
import { createDefaultProvider } from '../src/app.js';
import { normalizeStudyData } from '../src/ai/normalize.js';
import { AiProviderError } from '../src/ai/provider.js';
import { loadConfig } from '../src/config.js';
import { loadEnvFiles } from '../src/env.js';
import { prepareUpload } from '../src/upload/prepare.js';

loadEnvFiles();

const config = loadConfig(process.env);
const provider = createDefaultProvider(config);
if (!provider) {
  console.log('smoke:ai skipped: GEMINI_API_KEY is not set (see README → Gemini API key).');
  process.exit(0);
}

const lines = [
  'Photosynthesis',
  '- happens in the chloroplast',
  '- light + CO2 + H2O → glucose + O2',
  '- chlorophyll = green pigment, absorbs light',
  'Ang glucose ay ginagamit para sa energy',
];
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="1200">
  <rect width="100%" height="100%" fill="#fffef6"/>
  ${lines
    .map(
      (l, i) =>
        `<text x="60" y="${140 + i * 90}" font-family="Segoe Print, Comic Sans MS, cursive" font-size="${i === 0 ? 56 : 40}" fill="#1d2a6b">${l.replace(/&/g, '&amp;').replace(/</g, '&lt;')}</text>`,
    )
    .join('\n  ')}
</svg>`;
const png = await sharp(Buffer.from(svg)).png().toBuffer();

const prepared = await prepareUpload([
  { originalname: 'smoke-notes.png', mimetype: 'image/png', buffer: png, size: png.length },
]);
console.log(`Calling ${config.gemini.model} with ${prepared.pages.length} page…`);
const started = Date.now();
try {
  const raw = await provider.extract(prepared);
  const data = normalizeStudyData(raw, { pages: prepared.pages });
  console.log(`OK in ${Date.now() - started} ms — schema-valid StudyData:`);
  console.log(
    JSON.stringify(
      {
        title: data.title,
        language: data.language,
        page1: data.pages[0]?.extractedText,
        confidence: data.pages[0]?.confidence,
        topics: data.topics.map((t) => t.title),
        definitions: data.definitions.length,
        flashcards: data.flashcards.length,
        quiz: data.quiz.length,
        warnings: data.warnings,
      },
      null,
      2,
    ),
  );
} catch (err) {
  const detail = err instanceof AiProviderError ? `${err.kind}: ${err.message}` : String(err);
  console.error(`smoke:ai failed — ${detail}`);
  process.exit(1);
}
