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
export const SPREAD_EXTRA_HORIZONTAL_PX = 28;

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

export interface PageDimensions {
  width: number;
  height: number;
}

export const MIN_BASE_SCALE = 0.02;

/**
 * Merges dimensions across multiple pages by taking the maximum width and height
 * so no page overflows horizontally in mixed-size PDFs (e.g. narrow cover + wide spread).
 */
export function mergePageDimensions(dimsList: PageDimensions[]): PageDimensions | null {
  let maxWidth = 0;
  let maxHeight = 0;
  for (const d of dimsList) {
    if (Number.isFinite(d.width) && d.width > maxWidth) maxWidth = d.width;
    if (Number.isFinite(d.height) && d.height > maxHeight) maxHeight = d.height;
  }
  if (maxWidth <= 0 || maxHeight <= 0) return null;
  return { width: maxWidth, height: maxHeight };
}

/**
 * Computes comfortable PDF.js base scale for the given page and container dimensions
 * with explicit viewport breathing room (paddingPx on each side + 2px subpixel buffer).
 */
export function computeFitScale(
  pageWidth: number,
  pageHeight: number,
  containerWidth: number,
  containerHeight: number,
  mode: ScoreFitMode,
  paddingPx: number = FIT_PADDING_PX,
  spreadColumns: number = 1
): number {
  if (pageWidth <= 0 || pageHeight <= 0 || containerWidth <= 0) {
    return 1.0;
  }
  const availW = Math.max(
    80,
    containerWidth -
      paddingPx * 2 -
      (spreadColumns === 2 ? SPREAD_EXTRA_HORIZONTAL_PX : 0) -
      2
  );
  const widthScale = availW / (pageWidth * spreadColumns);

  if (mode === 'page-width' || containerHeight <= 0) {
    return Math.max(MIN_BASE_SCALE, widthScale);
  }

  const availH = Math.max(80, containerHeight - paddingPx * 2 - 2);
  const heightScale = availH / pageHeight;
  return Math.max(MIN_BASE_SCALE, Math.min(widthScale, heightScale));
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
