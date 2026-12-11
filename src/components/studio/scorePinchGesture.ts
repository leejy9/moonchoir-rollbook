import type { RefObject } from 'react';
import {
  calculateDistance,
  clampScale,
  computeDoubleTapRatio,
  MAX_SCALE,
  MIN_SCALE,
  type Point,
} from '../../utils/pinchZoom';

export interface PinchZoomViewerLike {
  currentScale: number;
  updateScale: (opts: { scaleFactor: number; origin?: [number, number]; drawingDelay?: number }) => void;
}

export interface AttachScorePinchOptions {
  container: HTMLElement;
  viewerRef: RefObject<PinchZoomViewerLike | null>;
  baseScaleRef: RefObject<number>;
  onZoomRatioChange: (nextRatio: number) => void;
}

/**
 * Attaches two-finger pinch-to-zoom (0.5x ~ 3.0x) and double-tap toggle (1.0x <-> 1.8x)
 * listeners to the PDF scroll container and returns a cleanup callback.
 */
export function attachScorePinchHandlers({
  container,
  viewerRef,
  baseScaleRef,
  onZoomRatioChange,
}: AttachScorePinchOptions): () => void {
  let lastDistance = 0;
  let lastTapTime = 0;

  const handleTouchStart = (e: TouchEvent) => {
    if (e.touches.length !== 2) return;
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

  container.addEventListener('touchstart', handleTouchStart, { passive: false });
  container.addEventListener('touchmove', handleTouchMove, { passive: false });
  container.addEventListener('touchend', handleTouchEnd);
  container.addEventListener('touchcancel', handleTouchEnd);

  return () => {
    container.removeEventListener('touchstart', handleTouchStart);
    container.removeEventListener('touchmove', handleTouchMove);
    container.removeEventListener('touchend', handleTouchEnd);
    container.removeEventListener('touchcancel', handleTouchEnd);
  };
}
