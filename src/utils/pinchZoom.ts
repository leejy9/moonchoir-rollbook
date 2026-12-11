/**
 * Pure helper functions for score PDF fitting, pinch-to-zoom, and double-tap scaling.
 */

export interface Point {
  x: number;
  y: number;
}

export type ScoreFitMode = 'page-fit' | 'page-width';

export const MIN_SCALE = 0.5;
export const MAX_SCALE = 3.0;
export const FIT_PADDING_PX = 12;
export const ZOOM_STEP = 0.25;

/**
 * Calculates euclidean distance between two touch points.
 */
export function calculateDistance(p1: Point, p2: Point): number {
  return Math.hypot(p2.x - p1.x, p2.y - p1.y);
}

/**
 * Calculates focal center point between two touch points.
 */
export function calculateCenter(p1: Point, p2: Point): Point {
  return {
    x: (p1.x + p2.x) / 2,
    y: (p1.y + p2.y) / 2,
  };
}

/**
 * Clamps scale ratio between minScale (default 0.5) and maxScale (default 3.0).
 */
export function clampScale(scale: number, min = MIN_SCALE, max = MAX_SCALE): number {
  if (!Number.isFinite(scale)) return 1.0;
  if (scale < min) return min;
  if (scale > max) return max;
  return scale;
}

/**
 * Computes comfortable PDF.js base scale for the given page and container dimensions
 * with explicit viewport breathing room (paddingPx on each side).
 */
export function computeFitScale(
  pageWidth: number,
  pageHeight: number,
  containerWidth: number,
  containerHeight: number,
  mode: ScoreFitMode,
  paddingPx: number = FIT_PADDING_PX
): number {
  if (pageWidth <= 0 || pageHeight <= 0 || containerWidth <= 0) {
    return 1.0;
  }
  const availW = Math.max(80, containerWidth - paddingPx * 2);
  const widthScale = availW / pageWidth;

  if (mode === 'page-width' || containerHeight <= 0) {
    return Math.max(0.2, widthScale);
  }

  const availH = Math.max(80, containerHeight - paddingPx * 2);
  const heightScale = availH / pageHeight;
  return Math.max(0.2, Math.min(widthScale, heightScale));
}

/**
 * Steps zoom ratio cleanly on 0.25 increments within [MIN_SCALE, MAX_SCALE].
 */
export function stepZoomRatio(currentRatio: number, direction: 'in' | 'out'): number {
  const safe = clampScale(currentRatio);
  if (direction === 'in') {
    const next = Math.round((safe + ZOOM_STEP) * 100) / 100;
    return clampScale(next);
  }
  const next = Math.round((safe - ZOOM_STEP) * 100) / 100;
  return clampScale(next);
}

/**
 * Double-tap toggles between fitted (1.0x) and comfortable magnified view (1.8x).
 * If currently zoomed out (< 0.9x) or zoomed in (> 1.15x), resets to 1.0x.
 */
export function computeDoubleTapRatio(currentRatio: number): number {
  if (currentRatio > 1.15 || currentRatio < 0.9) {
    return 1.0;
  }
  return 1.8;
}
