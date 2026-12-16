import type { StudyData } from '@notes-jpg/shared';

/** Sample StudyData used ONLY by tests (never shipped in the UI). */
export const sampleStudyData: StudyData = {
  schemaVersion: 1,
  title: 'Biology Notes: Cells',
  subject: 'Biology',
  language: ['en'],
  createdAt: '2026-12-15T08:00:00.000Z',
  updatedAt: '2026-12-15T08:00:00.000Z',
  pages: [
    {
      id: 'p1',
      sourceName: 'cells-1.jpg',
      extractedText: 'The cell is the basic unit of life.',
      confidence: 'high',
      unclearSegments: [],
    },
    {
      id: 'p2',
      sourceName: 'cells-2.jpg',
      extractedText: 'Mitochondria produce ATP.',
      confidence: 'medium',
      unclearSegments: ['arrow near ribosome'],
    },
  ],
  topics: [
    {
      id: 't1',
      title: 'Cell structure',
      summary: 'Cells have a membrane, cytoplasm and genetic material.',
      keyPoints: ['Plasma membrane controls what enters', 'Nucleus holds DNA'],
    },
    {
      id: 't2',
      title: 'Energy',
      summary: 'Mitochondria convert glucose into ATP.',
      keyPoints: ['Cellular respiration happens in mitochondria'],
    },
  ],
  definitions: [
    {
      id: 'd1',
      term: 'Organelle',
      definition: 'A specialised structure inside a cell.',
      topicId: 't1',
    },
    { id: 'd2', term: 'ATP', definition: 'The main energy currency of the cell.', topicId: 't2' },
  ],
  flashcards: [
    { id: 'f1', front: 'What is the powerhouse of the cell?', back: 'The mitochondrion' },
    { id: 'f2', front: 'Where is DNA stored?', back: 'In the nucleus' },
  ],
  quiz: [
    {
      id: 'q1',
      question: 'Which organelle produces ATP?',
      choices: ['Nucleus', 'Mitochondrion', 'Ribosome'],
      answerIndex: 1,
      explanation: 'Mitochondria carry out cellular respiration.',
    },
  ],
  mindMap: {
    id: 'm0',
    label: 'Cells',
    children: [
      { id: 'm1', label: 'Structure', children: [{ id: 'm11', label: 'Membrane', children: [] }] },
      { id: 'm2', label: 'Energy', children: [] },
    ],
  },
  warnings: [
    { code: 'unclear_text', message: 'An arrow on page 2 was hard to read.', pageId: 'p2' },
  ],
};
