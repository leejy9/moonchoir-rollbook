import { describe, expect, it } from 'vitest';
import { resolveSpreadBounds } from './scoreViewOptions';

describe('resolveSpreadBounds', () => {
  it('starts a six-page final spread at page five', () => {
    expect(resolveSpreadBounds(6, 6, 'double')).toEqual({
      startPage: 5,
      endPage: 6,
      isAtFirst: false,
      isAtLast: true,
      prevTargetPage: 3,
      nextTargetPage: null,
      label: '5-6 / 6',
    });
  });

  it('treats the final odd page as a single-page last spread', () => {
    expect(resolveSpreadBounds(5, 5, 'double')).toEqual({
      startPage: 5,
      endPage: 5,
      isAtFirst: false,
      isAtLast: true,
      prevTargetPage: 3,
      nextTargetPage: null,
      label: '5 / 5',
    });
  });

  it('uses single-page bounds for a one-page PDF in double mode', () => {
    expect(resolveSpreadBounds(1, 1, 'double')).toEqual({
      startPage: 1,
      endPage: 1,
      isAtFirst: true,
      isAtLast: true,
      prevTargetPage: null,
      nextTargetPage: null,
      label: '1 / 1',
    });
  });

  it('normalizes empty and out-of-range page values safely', () => {
    expect(resolveSpreadBounds(0, 0, 'double')).toEqual({
      startPage: 1,
      endPage: 1,
      isAtFirst: true,
      isAtLast: true,
      prevTargetPage: null,
      nextTargetPage: null,
      label: '—',
    });
    expect(resolveSpreadBounds(4, 99, 'single').startPage).toBe(4);
  });
});
