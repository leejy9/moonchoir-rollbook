import { describe, expect, it } from 'vitest';
import type { PracticeCatalog, PracticePiece } from '../types/rollbook';
import {
  buildScoreSuite,
  getFirstScorablePiece,
  resolveSuiteNeighbors,
} from './scoreSuite';

function makePiece(
  id: string,
  title: string,
  extra: Partial<PracticePiece> = {}
): PracticePiece {
  return {
    id,
    title,
    isArchived: false,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    ...extra,
  };
}

describe('scoreSuite utilities (Plan 24 T3)', () => {
  const catalog: PracticeCatalog = {
    pieces: [
      makePiece('p_none', '악보 없는 곡'),
      makePiece('p_ext', '외부 링크 곡', { scoreUrl: 'https://drive.google.com/file/d/1/view' }),
      makePiece('p_pdf', 'R2 PDF 곡', { scoreStorageKey: 'scores/p_pdf.pdf' }),
      makePiece('p_archived', '보관된 곡', {
        scoreStorageKey: 'scores/archived.pdf',
        isArchived: true,
      }),
    ],
    tracks: [],
    programPieces: [],
    performances: [
      {
        id: 'perf_1',
        title: '겨울 정기연주회',
        performanceDate: '2026-12-24',
        venue: '아트홀',
        isArchived: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'perf_empty',
        title: '악보 없는 공연',
        performanceDate: '2026-12-25',
        venue: '연습실',
        isArchived: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    performancePieces: [
      { performanceId: 'perf_1', pieceId: 'p_none', orderIndex: 0, isArchived: false },
      { performanceId: 'perf_1', pieceId: 'p_ext', orderIndex: 1, isArchived: false },
      { performanceId: 'perf_1', pieceId: 'p_pdf', orderIndex: 2, isArchived: false },
      { performanceId: 'perf_1', pieceId: 'p_archived', orderIndex: 3, isArchived: false },
      { performanceId: 'perf_empty', pieceId: 'p_none', orderIndex: 0, isArchived: false },
    ],
  };

  it('builds ordered suite excluding archived pieces and tracks PDF/external flags', () => {
    const suite = buildScoreSuite('perf_1', catalog);
    expect(suite).not.toBeNull();
    expect(suite?.performanceTitle).toBe('겨울 정기연주회');
    expect(suite?.items.map((i) => i.piece.id)).toEqual(['p_none', 'p_ext', 'p_pdf']);
    expect(suite?.items.map((i) => i.orderNumber)).toEqual([1, 2, 3]);
    expect(suite?.items[0]).toMatchObject({ hasPdf: false, hasExternalScore: false });
    expect(suite?.items[1]).toMatchObject({ hasPdf: false, hasExternalScore: true });
    expect(suite?.items[2]).toMatchObject({ hasPdf: true, hasExternalScore: false });
  });

  it('prefers first R2 PDF piece in getFirstScorablePiece and falls back to external or null', () => {
    const suite = buildScoreSuite('perf_1', catalog);
    expect(getFirstScorablePiece(suite)?.id).toBe('p_pdf');

    const externalOnlySuite = buildScoreSuite('perf_1', {
      ...catalog,
      performancePieces: [
        { performanceId: 'perf_1', pieceId: 'p_none', orderIndex: 0, isArchived: false },
        { performanceId: 'perf_1', pieceId: 'p_ext', orderIndex: 1, isArchived: false },
      ],
    });
    expect(getFirstScorablePiece(externalOnlySuite)?.id).toBe('p_ext');

    const emptyScoreSuite = buildScoreSuite('perf_empty', catalog);
    expect(getFirstScorablePiece(emptyScoreSuite)).toBeNull();
  });

  it('resolves prev/next suite neighbors across boundaries', () => {
    const suite = buildScoreSuite('perf_1', catalog);
    expect(resolveSuiteNeighbors(suite, 'p_none')).toMatchObject({
      currentIndex: 0,
      prevItem: null,
    });
    expect(resolveSuiteNeighbors(suite, 'p_none').nextItem?.piece.id).toBe('p_ext');

    const mid = resolveSuiteNeighbors(suite, 'p_ext');
    expect(mid.currentIndex).toBe(1);
    expect(mid.prevItem?.piece.id).toBe('p_none');
    expect(mid.nextItem?.piece.id).toBe('p_pdf');

    const last = resolveSuiteNeighbors(suite, 'p_pdf');
    expect(last.currentIndex).toBe(2);
    expect(last.prevItem?.piece.id).toBe('p_ext');
    expect(last.nextItem).toBeNull();

    expect(resolveSuiteNeighbors(suite, 'unknown')).toEqual({
      currentIndex: -1,
      prevItem: null,
      nextItem: null,
    });
  });

  it('returns null when performanceId is missing or archived', () => {
    expect(buildScoreSuite(undefined, catalog)).toBeNull();
    expect(buildScoreSuite('non_existent', catalog)).toBeNull();
  });
});
