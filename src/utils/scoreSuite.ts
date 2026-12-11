import type { PracticeCatalog, PracticePiece } from '../types/rollbook';
import { filterPiecesByScope } from './practiceScope';

export interface ScoreSuiteItem {
  piece: PracticePiece;
  orderNumber: number;
  hasPdf: boolean;
  hasExternalScore: boolean;
}

export interface ScoreSuite {
  performanceId: string;
  performanceTitle: string;
  items: ScoreSuiteItem[];
}

export interface SuiteNeighbors {
  currentIndex: number;
  prevItem: ScoreSuiteItem | null;
  nextItem: ScoreSuiteItem | null;
}

/**
 * Builds an ordered continuous-score suite for a performance by reusing filterPiecesByScope.
 */
export function buildScoreSuite(
  performanceId: string | undefined,
  catalog: PracticeCatalog
): ScoreSuite | null {
  if (!performanceId) return null;
  const perf = (catalog.performances || []).find((p) => p.id === performanceId && !p.isArchived);
  if (!perf) return null;

  const scoped = filterPiecesByScope(
    catalog.pieces || [],
    catalog.performancePieces || [],
    performanceId
  );

  const items: ScoreSuiteItem[] = scoped.map(({ piece, orderNumber }, idx) => ({
    piece,
    orderNumber: orderNumber ?? idx + 1,
    hasPdf: Boolean(piece.scoreStorageKey),
    hasExternalScore: Boolean(!piece.scoreStorageKey && piece.scoreUrl),
  }));

  if (items.length === 0) return null;

  return {
    performanceId: perf.id,
    performanceTitle: perf.title,
    items,
  };
}

/**
 * Picks the best starting piece when launching continuous score view from a performance scope:
 * prefers the first piece with an R2 PDF, falling back to the first piece with an external score.
 */
export function getFirstScorablePiece(suite: ScoreSuite | null): PracticePiece | null {
  if (!suite) return null;
  const firstPdf = suite.items.find((item) => item.hasPdf);
  if (firstPdf) return firstPdf.piece;
  const firstExternal = suite.items.find((item) => item.hasExternalScore);
  return firstExternal ? firstExternal.piece : null;
}

export function resolveSuiteNeighbors(
  suite: ScoreSuite | null,
  currentPieceId: string
): SuiteNeighbors {
  if (!suite) {
    return { currentIndex: -1, prevItem: null, nextItem: null };
  }
  const currentIndex = suite.items.findIndex((item) => item.piece.id === currentPieceId);
  if (currentIndex < 0) {
    return { currentIndex: -1, prevItem: null, nextItem: null };
  }
  return {
    currentIndex,
    prevItem: currentIndex > 0 ? suite.items[currentIndex - 1] : null,
    nextItem: currentIndex < suite.items.length - 1 ? suite.items[currentIndex + 1] : null,
  };
}
