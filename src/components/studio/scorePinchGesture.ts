import type { RefObject } from 'react';
import {
  calculateDistance,
  clampScale,
  computeDoubleTapRatio,
  MAX_SCALE,
  MIN_SCALE,
  type Point,
} from '../../utils/pinchZoom';
import type { ScoreNavMode } from '../../utils/scoreViewOptions';

export interface PinchZoomViewerLike {
  currentScale: number;
  updateScale: (opts: { scaleFactor: number; origin?: [number, number]; drawingDelay?: number }) => void;
}

export interface AttachScorePinchOptions {
  container: HTMLElement;
  viewerRef: RefObject<PinchZoomViewerLike | null>;
  baseScaleRef: RefObject<number>;
  zoomRatioRef: RefObject<number>;
  navMode: ScoreNavMode;
  onZoomRatioChange: (nextRatio: number) => void;
  onPageTurn: (direction: 'prev' | 'next') => void;
}

/**
 * Attaches two-finger pinch-to-zoom (0.5x ~ 3.0x) and double-tap toggle (1.0x <-> 1.8x)
 * listeners to the PDF scroll container and returns a cleanup callback.
 */
export function attachScorePinchHandlers({
  container,
  viewerRef,
  baseScaleRef,
  zoomRatioRef,
  navMode,
  onZoomRatioChange,
  onPageTurn,
}: AttachScorePinchOptions): () => void {
  let lastDistance = 0;
  let lastTapTime = 0;
  let touchStart: Point | null = null;

  const handleTouchStart = (e: TouchEvent) => {
    if (e.touches.length === 1) {
      touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      return;
    }
    if (e.touches.length !== 2) return;
    touchStart = null;
    lastTapTime = 0;
    e.preventDefault();
    const p1: Point = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    const p2: Point = { x: e.touches[1].clientX, y: e.touches[1].clientY };
    lastDistance = calculateDistance(p1, p2);
  };

  const handleTouchMove = (e: TouchEvent) => {
    if (e.touches.length !== 2) return;
    e.preventDefault();
    const viewer = viewerRef.current;
    if (!viewer) return;

    const p1: Point = { x: e.touches[0].clientX, y: e.touches[0].clientY };
    const p2: Point = { x: e.touches[1].clientX, y: e.touches[1].clientY };
    const currentDistance = calculateDistance(p1, p2);

    if (lastDistance > 0) {
      let scaleFactor = currentDistance / lastDistance;
      const rect = container.getBoundingClientRect();
      const base = baseScaleRef.current || 1.0;
      const targetScale = viewer.currentScale * scaleFactor;
      const minAbs = base * MIN_SCALE;
      const maxAbs = base * MAX_SCALE;
      if (targetScale < minAbs) scaleFactor = minAbs / viewer.currentScale;
      else if (targetScale > maxAbs) scaleFactor = maxAbs / viewer.currentScale;

      const nextAbs = Math.max(minAbs, Math.min(maxAbs, targetScale));
      if (Math.abs(scaleFactor - 1.0) > 0.002) {
        if (nextAbs < 0.1) {
          viewer.currentScale = nextAbs;
        } else {
          viewer.updateScale({
            scaleFactor,
            origin: [(p1.x + p2.x) / 2 - rect.left, (p1.y + p2.y) / 2 - rect.top],
            drawingDelay: 400,
          });
        }
        onZoomRatioChange(clampScale(viewer.currentScale / base, MIN_SCALE, MAX_SCALE));
      }
    }
    lastDistance = currentDistance;
  };

  const handleTouchEnd = (e: TouchEvent) => {
    const viewer = viewerRef.current;
    if (e.touches.length < 2) {
      lastDistance = 0;
      if (viewer) {
        const base = baseScaleRef.current || 1.0;
        const nextRatio = clampScale(viewer.currentScale / base, MIN_SCALE, MAX_SCALE);
        if (viewer.currentScale < base * MIN_SCALE || viewer.currentScale > base * MAX_SCALE) {
          viewer.currentScale = base * nextRatio;
        }
        onZoomRatioChange(nextRatio);
      }
    }

    if (e.changedTouches.length === 1 && e.touches.length === 0) {
      const start = touchStart;
      const end = e.changedTouches[0];
      touchStart = null;
      if (!start || !end) return;

      const dx = end.clientX - start.x;
      const dy = end.clientY - start.y;
      const moved = Math.hypot(dx, dy);
      const rect = container.getBoundingClientRect();
      const relativeX = end.clientX - rect.left;
      const isEdgeTap = rect.width > 0 && (relativeX <= rect.width * 0.2 || relativeX >= rect.width * 0.8);
      const canTurnPage = navMode === 'page' && zoomRatioRef.current <= 1.05;

      if (canTurnPage && Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(dy) * 1.3) {
        lastTapTime = 0;
        onPageTurn(dx < 0 ? 'next' : 'prev');
        return;
      }

      if (canTurnPage && moved <= 10 && isEdgeTap) {
        lastTapTime = 0;
        onPageTurn(relativeX <= rect.width * 0.2 ? 'prev' : 'next');
        return;
      }

      if (moved > 10 || (navMode === 'page' && isEdgeTap)) {
        lastTapTime = 0;
        return;
      }

      const now = Date.now();
      if (now - lastTapTime < 300) {
        if (viewer) {
          const base = baseScaleRef.current || 1.0;
          const targetRatio = computeDoubleTapRatio(viewer.currentScale / base);
          viewer.currentScale = base * targetRatio;
          onZoomRatioChange(targetRatio);
        }
        lastTapTime = 0;
      } else {
        lastTapTime = now;
      }
    }
  };

  const handleTouchCancel = () => {
    lastDistance = 0;
    touchStart = null;
    lastTapTime = 0;
  };

  container.addEventListener('touchstart', handleTouchStart, { passive: false });
  container.addEventListener('touchmove', handleTouchMove, { passive: false });
  container.addEventListener('touchend', handleTouchEnd);
  container.addEventListener('touchcancel', handleTouchCancel);

  return () => {
    container.removeEventListener('touchstart', handleTouchStart);
    container.removeEventListener('touchmove', handleTouchMove);
    container.removeEventListener('touchend', handleTouchEnd);
    container.removeEventListener('touchcancel', handleTouchCancel);
  };
}
