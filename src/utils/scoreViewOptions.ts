import type { ScoreFitMode } from './pinchZoom';

export type ScoreNavMode = 'scroll' | 'page';
export type ScoreSpreadMode = 'single' | 'double';

export interface ScoreViewOptions {
  fitMode: ScoreFitMode;
  navMode: ScoreNavMode;
  spreadMode: ScoreSpreadMode;
  syncWithAudio: boolean;
}

export const DEFAULT_SCORE_VIEW_OPTIONS: ScoreViewOptions = {
  fitMode: 'page-fit',
  navMode: 'scroll',
  spreadMode: 'single',
  syncWithAudio: true,
};

export function isScoreViewOptions(value: unknown): value is ScoreViewOptions {
  if (typeof value !== 'object' || value === null) return false;
  const options = value as Record<string, unknown>;
  return (
    (options.fitMode === 'page-fit' || options.fitMode === 'page-width') &&
    (options.navMode === 'scroll' || options.navMode === 'page') &&
    (options.spreadMode === 'single' || options.spreadMode === 'double') &&
    typeof options.syncWithAudio === 'boolean'
  );
}

export interface SpreadBounds {
  startPage: number;
  endPage: number;
  isAtFirst: boolean;
  isAtLast: boolean;
  prevTargetPage: number | null;
  nextTargetPage: number | null;
  label: string;
}

export function resolveSpreadBounds(
  numPages: number,
  currentPage: number,
  spreadMode: ScoreSpreadMode
): SpreadBounds {
  const totalPages = Number.isFinite(numPages) ? Math.max(0, Math.floor(numPages)) : 0;
  const safePage =
    totalPages > 0 && Number.isFinite(currentPage)
      ? Math.min(totalPages, Math.max(1, Math.floor(currentPage)))
      : 1;
  const effectiveDouble = spreadMode === 'double' && totalPages > 1;
  const step = effectiveDouble ? 2 : 1;
  const startPage = effectiveDouble && safePage % 2 === 0 ? safePage - 1 : safePage;
  const endPage = effectiveDouble ? Math.min(totalPages, startPage + 1) : startPage;
  const isAtFirst = startPage <= 1;
  const isAtLast = totalPages <= 0 || endPage >= totalPages;

  return {
    startPage,
    endPage,
    isAtFirst,
    isAtLast,
    prevTargetPage: isAtFirst ? null : Math.max(1, startPage - step),
    nextTargetPage: isAtLast ? null : Math.min(totalPages, startPage + step),
    label:
      totalPages <= 0
        ? '—'
        : startPage === endPage
          ? `${startPage} / ${totalPages}`
          : `${startPage}-${endPage} / ${totalPages}`,
  };
}
