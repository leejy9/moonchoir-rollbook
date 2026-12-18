import { describe, it, expect } from 'vitest';
import {
  MIN_SCALE,
  MAX_SCALE,
  FIT_PADDING_PX,
  calculateDistance,
  calculateCenter,
  clampScale,
  computeFitScale,
  mergePageDimensions,
  stepZoomRatio,
  computeDoubleTapRatio,
} from './pinchZoom';

describe('pinchZoom utilities (J7 / Plan 24 T2)', () => {
  it('calculates euclidean distance and focal center between two points', () => {
    const p1 = { x: 0, y: 0 };
    const p2 = { x: 30, y: 40 };

    expect(calculateDistance(p1, p2)).toBe(50);
    expect(calculateCenter(p1, p2)).toEqual({ x: 15, y: 20 });
  });

  it('clamps scale between MIN_SCALE (0.5) and MAX_SCALE (3.0)', () => {
    expect(MIN_SCALE).toBe(0.5);
    expect(MAX_SCALE).toBe(3.0);
    expect(clampScale(4.5)).toBe(3.0);
    expect(clampScale(0.2)).toBe(0.5);
    expect(clampScale(0.75)).toBe(0.75);
  });

  it('computes page-fit and page-width scales with breathing padding for portrait, landscape, and high-DPI scans', () => {
    // Portrait A4 (595x842) in mobile container (390x720) with 12px padding + 2px buffer -> avail 364x694
    const fitPortrait = computeFitScale(595, 842, 390, 720, 'page-fit', FIT_PADDING_PX);
    const widthPortrait = computeFitScale(595, 842, 390, 720, 'page-width', FIT_PADDING_PX);
    expect(fitPortrait).toBeCloseTo(364 / 595, 4);
    expect(widthPortrait).toBeCloseTo(364 / 595, 4);

    // Tall portrait (595x1200) in short container (390x600) -> height constrains page-fit, width constrains page-width
    const fitTall = computeFitScale(595, 1200, 390, 600, 'page-fit', 12);
    const widthTall = computeFitScale(595, 1200, 390, 600, 'page-width', 12);
    expect(fitTall).toBeCloseTo(574 / 1200, 4);
    expect(widthTall).toBeCloseTo(364 / 595, 4);
    expect(fitTall).toBeLessThan(widthTall);

    // Landscape (842x595) in portrait container (390x720) -> width constrains both
    const fitLandscape = computeFitScale(842, 595, 390, 720, 'page-fit', 12);
    expect(fitLandscape).toBeCloseTo(364 / 842, 4);

    // High-DPI 300 DPI scanned PDF (3307x4677 CSS px) must NOT be clamped up to 0.2!
    const widthScan300 = computeFitScale(3307, 4677, 390, 720, 'page-width', 12);
    expect(widthScan300).toBeCloseTo(364 / 3307, 4);
    expect(widthScan300 * 3307).toBeLessThanOrEqual(366);

    // 600 DPI scanned PDF (6613x9354 CSS px) also fits cleanly without clipping
    const widthScan600 = computeFitScale(6613, 9354, 390, 720, 'page-width', 12);
    expect(widthScan600).toBeCloseTo(364 / 6613, 4);
    expect(widthScan600 * 6613).toBeLessThanOrEqual(366);

    // Zero / invalid dims safely fall back to 1
    expect(computeFitScale(0, 842, 390, 720, 'page-fit')).toBe(1);
    expect(computeFitScale(595, 842, 0, 720, 'page-fit')).toBe(1);
  });

  it('subtracts the fixed spread gap before scaling two-page layouts', () => {
    expect(computeFitScale(595, 842, 390, 720, 'page-width', 12, 2)).toBeCloseTo(
      (390 - 24 - 28 - 2) / (595 * 2),
      4
    );
    expect(computeFitScale(595, 842, 390, 720, 'page-width', 12, 1)).toBeCloseTo(
      364 / 595,
      4
    );
  });

  it('merges mixed multi-page dimensions by taking maximum width and height', () => {
    expect(
      mergePageDimensions([
        { width: 793, height: 1122 },
        { width: 1122, height: 793 },
      ])
    ).toEqual({ width: 1122, height: 1122 });
    expect(mergePageDimensions([])).toBeNull();
  });

  it('steps zoom ratio by 0.25 and clamps within [0.5, 3.0]', () => {
    expect(stepZoomRatio(1.0, 'out')).toBe(0.75);
    expect(stepZoomRatio(0.75, 'out')).toBe(0.5);
    expect(stepZoomRatio(0.5, 'out')).toBe(0.5);
    expect(stepZoomRatio(1.0, 'in')).toBe(1.25);
    expect(stepZoomRatio(2.9, 'in')).toBe(3.0);
  });

  it('toggles double-tap zoom between 1.0 and 1.8', () => {
    expect(computeDoubleTapRatio(1.0)).toBe(1.8);
    expect(computeDoubleTapRatio(0.75)).toBe(1.0);
    expect(computeDoubleTapRatio(1.8)).toBe(1.0);
  });
});

