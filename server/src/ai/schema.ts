import { Type, type Schema } from '@google/genai';

/**
 * Gemini response schema (OpenAPI 3.0 subset). Gemini schemas can't be recursive, so the mind map
 * is a flat node list with `parentKey` and the server builds the tree (see normalize.ts).
 * Topics carry a model-chosen `key` that definitions/flashcards/quiz reference via `topicKey`;
 * the server replaces all keys with its own ids.
 */
const str = (description: string): Schema => ({ type: Type.STRING, description });
const strList = (description: string): Schema => ({
  type: Type.ARRAY,
  description,
  items: { type: Type.STRING },
});

export const WARNING_CODES = [
  'unclear_text',
  'unreadable_page',
  'blank_page',
  'not_notes',
  'partial_page',
  'other',
] as const;

export const EXTRACTION_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    title: str('Short title for these notes, in the notes’ own language.'),
    subject: str('School subject, e.g. "Biology". Empty string if unclear.'),
    language: strList('Language codes present in the notes, e.g. ["en"], ["fil"], ["en","fil"].'),
    pages: {
      type: Type.ARRAY,
      description: 'One entry per input page, in the same order.',
      items: {
        type: Type.OBJECT,
        properties: {
          pageNumber: { type: Type.INTEGER, description: '1-based page number from the label.' },
          extractedText: str(
            'Faithful transcription of the page. Mark unreadable words [unclear].',
          ),
          confidence: { type: Type.STRING, enum: ['high', 'medium', 'low'] },
          unclearSegments: strList('Short snippets around each [unclear] part.'),
        },
        required: ['pageNumber', 'extractedText', 'confidence', 'unclearSegments'],
        propertyOrdering: ['pageNumber', 'extractedText', 'confidence', 'unclearSegments'],
      },
    },
    warnings: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          code: { type: Type.STRING, enum: [...WARNING_CODES] },
          message: str('Plain, friendly explanation for the student.'),
          pageNumber: { type: Type.INTEGER, nullable: true },
        },
        required: ['code', 'message'],
        propertyOrdering: ['code', 'message', 'pageNumber'],
      },
    },
    topics: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          key: str('Short unique key, e.g. "t1".'),
          title: str('Topic title.'),
          summary: str('2–5 sentence summary grounded in the notes.'),
          keyPoints: strList('Key points from the notes.'),
        },
        required: ['key', 'title', 'summary', 'keyPoints'],
        propertyOrdering: ['key', 'title', 'summary', 'keyPoints'],
      },
    },
    definitions: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          term: { type: Type.STRING },
          definition: { type: Type.STRING },
          topicKey: { type: Type.STRING, nullable: true },
        },
        required: ['term', 'definition'],
        propertyOrdering: ['term', 'definition', 'topicKey'],
      },
    },
    flashcards: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          front: str('Question or cue.'),
          back: str('Answer, grounded in the notes.'),
          topicKey: { type: Type.STRING, nullable: true },
        },
        required: ['front', 'back'],
        propertyOrdering: ['front', 'back', 'topicKey'],
      },
    },
    quiz: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          question: { type: Type.STRING },
          choices: strList('Exactly 4 distinct answer choices.'),
          answerIndex: { type: Type.INTEGER, description: '0-based index of the correct choice.' },
          explanation: str('Why the answer is correct, citing the notes.'),
          topicKey: { type: Type.STRING, nullable: true },
        },
        required: ['question', 'choices', 'answerIndex', 'explanation'],
        propertyOrdering: ['question', 'choices', 'answerIndex', 'explanation', 'topicKey'],
      },
    },
    mindMap: {
      type: Type.ARRAY,
      description: 'Flat list of mind map nodes. Exactly one root (parentKey null).',
      items: {
        type: Type.OBJECT,
        properties: {
          key: str('Short unique key, e.g. "m1".'),
          label: str('Short label (a few words).'),
          parentKey: { type: Type.STRING, nullable: true, description: 'Key of the parent node.' },
        },
        required: ['key', 'label'],
        propertyOrdering: ['key', 'label', 'parentKey'],
      },
    },
  },
  required: [
    'title',
    'language',
    'pages',
    'warnings',
    'topics',
    'definitions',
    'flashcards',
    'quiz',
    'mindMap',
  ],
  // Transcribe first, then derive study material from the transcription.
  propertyOrdering: [
    'title',
    'subject',
    'language',
    'pages',
    'warnings',
    'topics',
    'definitions',
    'flashcards',
    'quiz',
    'mindMap',
  ],
};
