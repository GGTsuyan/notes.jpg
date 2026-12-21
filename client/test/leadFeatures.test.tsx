import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  formatClock,
  initialTimer,
  nextPhase,
  parseTimer,
  pauseTimer,
  remainingMs,
  settleTimer,
  startTimer,
} from '../src/lib/timer';
import { buildSearchIndex, searchIndex } from '../src/lib/search';
import { collapseBeyond, fitView, layoutMindMap, pathTo, zoomView } from '../src/lib/mindMapLayout';
import { clearProgressCache, progressStorageKey } from '../src/state/progressStore';
import { studySetKey } from '@notes-jpg/shared';
import { renderApp } from './helpers';
import { sampleStudyData } from './fixtures/studyData';

describe('focus timer (timestamps are the source of truth)', () => {
  it('counts down from the end time, not from ticks', () => {
    const t0 = 1_000_000;
    const running = startTimer(initialTimer(), t0);
    expect(remainingMs(running, t0 + 60_000)).toBe(24 * 60_000);
    // A hidden tab that never ticked still reports the right time.
    expect(remainingMs(running, t0 + 30 * 60_000)).toBe(0);
  });

  it('pause keeps the remaining time and resume continues from it', () => {
    const t0 = 0;
    const paused = pauseTimer(startTimer(initialTimer(), t0), 10 * 60_000);
    expect(paused.status).toBe('paused');
    expect(remainingMs(paused, 99 * 60_000)).toBe(15 * 60_000);
    const resumed = startTimer(paused, 100 * 60_000);
    expect(remainingMs(resumed, 105 * 60_000)).toBe(10 * 60_000);
  });

  it('settles exactly once and suggests the right break', () => {
    let s = startTimer(initialTimer(), 0);
    expect(settleTimer(s, 24 * 60_000).completed).toBeNull();
    const done = settleTimer(s, 25 * 60_000);
    expect(done.completed).toBe('focus');
    expect(settleTimer(done.state, 26 * 60_000).completed).toBeNull();
    expect(nextPhase(done.state)).toBe('short');
    s = { ...done.state, focusInCycle: 4 };
    expect(nextPhase(s)).toBe('long');
  });

  it('formats and validates stored state', () => {
    expect(formatClock(25 * 60_000)).toBe('25:00');
    expect(formatClock(61_001)).toBe('01:02');
    expect(parseTimer({ phase: 'nope' }).status).toBe('idle');
    expect(parseTimer({ phase: 'focus', status: 'running' }).status).toBe('idle');
    expect(
      parseTimer({ phase: 'short', status: 'running', endsAt: 5, remainingMs: 1 }).endsAt,
    ).toBe(5);
  });
});

describe('local search', () => {
  const index = buildSearchIndex(sampleStudyData);

  it('finds matches across content types, case-insensitively', () => {
    const word = sampleStudyData.flashcards[0]!.front.split(/\s+/).find((w) => w.length > 3)!;
    const results = searchIndex(index, word.toUpperCase());
    expect(results.length).toBeGreaterThan(0);
    expect(results.some((r) => r.entry.kind === 'flashcard')).toBe(true);
    for (const r of results) expect(r.match.toLowerCase()).toBe(word.toLowerCase());
  });

  it('ignores one-letter queries and caps results', () => {
    expect(searchIndex(index, 'a')).toEqual([]);
    expect(searchIndex(index, 'e', 3)).toEqual([]);
    expect(searchIndex(index, 'the', 2).length).toBeLessThanOrEqual(2);
  });

  it('indexes page text and mind map concepts', () => {
    expect(index.some((e) => e.kind === 'page')).toBe(true);
    expect(
      index.some((e) => e.kind === 'concept' && e.text === sampleStudyData.mindMap.label),
    ).toBe(true);
  });
});

describe('mind map layout', () => {
  const tree = {
    id: 'r',
    label: 'Root',
    children: [
      { id: 'a', label: 'A', children: [{ id: 'a1', label: 'A1', children: [] }] },
      { id: 'b', label: 'B', children: [] },
    ],
  };

  it('lays out every node and hides collapsed subtrees', () => {
    expect(layoutMindMap(tree, new Set()).nodes).toHaveLength(4);
    const folded = layoutMindMap(tree, new Set(['a']));
    expect(folded.nodes.map((n) => n.id)).toEqual(['r', 'a', 'b']);
    expect(folded.nodes.find((n) => n.id === 'a')!.collapsed).toBe(true);
  });

  it('collapses beyond a depth, finds paths, fits and clamps zoom', () => {
    expect([...collapseBeyond(tree, 1)]).toEqual(['a']);
    expect(pathTo(tree, 'a1')).toEqual(['Root', 'A', 'A1']);
    const layout = layoutMindMap(tree, new Set());
    const view = fitView(layout, 2);
    expect(view.w / view.h).toBeCloseTo(2);
    const zoomed = zoomView(view, 1000, 800);
    expect(zoomed.w).toBeCloseTo(800 / 3);
  });
});

describe('study hub', () => {
  beforeEach(() => {
    localStorage.clear();
    clearProgressCache();
  });
  afterEach(() => localStorage.clear());

  it('shows counts, entry points and the timer; reset clears progress only', async () => {
    const user = userEvent.setup();
    const key = studySetKey(sampleStudyData);
    const card = sampleStudyData.flashcards[0]!;
    localStorage.setItem(
      progressStorageKey(key),
      JSON.stringify({
        version: 1,
        setKey: key,
        cards: {
          [card.id]: {
            box: 0,
            lastResult: 'learning',
            seen: 1,
            knownCount: 0,
            learningCount: 1,
            lastReviewedAt: '2026-01-01T00:00:00.000Z',
            dueAt: '2026-01-01T00:00:00.000Z',
          },
        },
        questions: {},
        quizAttempts: [],
        flashcardSessions: [],
        focusSessions: [],
        lastStudiedAt: '2026-01-01T00:00:00.000Z',
      }),
    );
    renderApp('/study', { initialState: { studyData: sampleStudyData } });
    expect(screen.getByRole('heading', { name: 'Study' })).toBeInTheDocument();
    const cards = screen.getByRole('region', { name: 'Flashcards' });
    expect(within(cards).getByRole('link', { name: /Still learning \(1\)/ })).toHaveAttribute(
      'href',
      '/study/flashcards?mode=learning',
    );
    expect(screen.getByRole('heading', { name: 'Focus timer' })).toBeInTheDocument();
    expect(screen.getByTestId('timer-clock')).toHaveTextContent('25:00');

    await user.click(screen.getByRole('button', { name: 'Reset progress…' }));
    await user.click(screen.getByRole('button', { name: 'Reset progress' }));
    expect(within(cards).queryByRole('link', { name: /Still learning/ })).toBeNull();
    expect(localStorage.getItem(progressStorageKey(key))).toBeNull();
  });

  it('review links to the hub and search opens a result', async () => {
    const user = userEvent.setup();
    renderApp('/review', { initialState: { studyData: sampleStudyData } });
    expect(screen.getByRole('link', { name: 'Study' })).toHaveAttribute('href', '/study');
    const term = sampleStudyData.definitions[0]!.term;
    await user.type(screen.getByRole('combobox', { name: 'Search these notes' }), term);
    const option = (await screen.findAllByRole('option'))[0]!;
    await act(async () => {
      await user.click(option);
    });
    expect(screen.getByRole('tab', { name: /Definitions/ })).toHaveAttribute(
      'aria-selected',
      'true',
    );
  });

  it('mind map tab offers the interactive map next to the outline', async () => {
    const user = userEvent.setup();
    renderApp('/review?section=mindmap', { initialState: { studyData: sampleStudyData } });
    expect(screen.getByLabelText('Central idea')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Explore map' }));
    expect(screen.getByRole('toolbar', { name: 'Map view' })).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: new RegExp(`^${sampleStudyData.mindMap.label}`) }),
    );
    await user.click(screen.getByRole('button', { name: 'Edit in outline' }));
    expect(screen.getByLabelText('Central idea')).toBeInTheDocument();
  });
});
