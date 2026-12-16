/** Version of the StudyData / export format. Bump on breaking schema changes. */
export const EXPORT_SCHEMA_VERSION = 1 as const;

/** Length and count limits applied by the StudyData schemas. */
export const LIMITS = {
  idLength: 64,
  shortText: 200,
  title: 200,
  term: 200,
  label: 120,
  mediumText: 2_000,
  longText: 5_000,
  /** Raw OCR text for one page. */
  extractedText: 20_000,
  languageCode: 35,
  maxLanguages: 5,
  maxPages: 50,
  maxUnclearSegments: 50,
  maxTopics: 50,
  maxKeyPoints: 20,
  maxDefinitions: 200,
  maxFlashcards: 300,
  maxQuiz: 200,
  minChoices: 2,
  maxChoices: 6,
  maxWarnings: 100,
  /** Maximum depth of the mind map tree (root = depth 1). */
  mindMapMaxDepth: 5,
  maxMindMapChildren: 20,
  /** Maximum total nodes in the mind map, including the root. */
  maxMindMapNodes: 300,
} as const;

/** MIME types accepted for upload (client picker + server validation). */
export const ACCEPTED_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'application/pdf'] as const;
export type AcceptedUploadType = (typeof ACCEPTED_UPLOAD_TYPES)[number];

/**
 * Default upload limits. The server's real values come from env (`MAX_FILES`, `MAX_FILE_MB`)
 * and are exposed via `GET /api/config`; the client falls back to these if that call fails.
 */
export const DEFAULT_UPLOAD_LIMITS = {
  maxFiles: 10,
  maxFileBytes: 10 * 1024 * 1024,
} as const;
