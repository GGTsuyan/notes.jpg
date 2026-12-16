# Live Gemini results (2026-12-16, model gemini-3.5-flash-lite, production server)

Only generated, non-personal fixtures are described here. A real handwritten questionnaire photo (27 numbered
lines, personal data) was also tested; it is not stored in or described by the repo.

| Input | HTTP | Latency | Pages | Result |
|---|---|---|---|---|
| Real handwriting photo, 27 lines (private) | 200 (after one 502 "busy" burst, see below) | 15.2 s | 1 | all 27 lines present and faithful; schema-valid; 2 topics, 2 definitions, 4 cards, 2 questions; confidence high |
| Generated Taglish image (7 lines, handwriting-style font) | 200 | 8.3 s | 1 | text transcribed exactly; `language: ["en","fil"]`; 1 topic, 1 definition, 4 cards (Filipino questions and answers), 3 questions |
| Generated 2-page PDF (water cycle, English) | 200 | 6.2 s | 2 | both pages transcribed exactly; 2 topics, 6 definitions, 6 cards, 3 questions |

- First attempt on the handwriting photo returned 502 `AI_ERROR` "The AI service is busy right now. Please try
  again in a minute." after 3 upstream attempts (~14 s): Gemini answered 503 "high demand" each time. The retry
  path therefore ran for real. A second request 20 s later succeeded.
- Export: `/api/export/jpg` with the AI data + original: 200 in 0.3-1.3 s (handwriting 716 KB, Taglish 346 KB,
  PDF 233 KB), `verify:jpg` ok on all, `/api/import` of the handwriting export returned identical data and the
  original in 59 ms with zero AI calls.
- Quality notes (honest): no invented facts found in the transcription. In the real photo the leftmost digits of
  items 1-11 are cut off at the page edge, and the model numbered all of them "1)" rather than 1..11; the rest of
  the numbers were read correctly. Generated flashcards/questions for the form were sparse (it is a form, not a
  lesson). Taglish/English code-switching was handled correctly. Sample size is three requests, so this is
  indicative only; the fixtures are rendered fonts, not real Taglish handwriting.
