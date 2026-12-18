import { describe, expect, it, vi } from 'vitest';
import {
  attachScorePinchHandlers,
  type PinchZoomViewerLike,
} from './scorePinchGesture';

function createGestureHarness(navMode: 'scroll' | 'page', zoom = 1) {
  const handlers = new Map<string, EventListener[]>();
  const container = {
    addEventListener: (type: string, handler: EventListenerOrEventListenerObject) => {
      if (typeof handler === 'function') {
        handlers.set(type, [...(handlers.get(type) ?? []), handler]);
      }
    },
    removeEventListener: (type: string, handler: EventListenerOrEventListenerObject) => {
      if (typeof handler !== 'function') return;
      handlers.set(
        type,
        (handlers.get(type) ?? []).filter((registered) => registered !== handler)
      );
    },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 400, height: 600 }),
  } as unknown as HTMLElement;
  const viewer = { currentScale: zoom, updateScale: vi.fn() };
  const baseScaleRef = { current: 1 };
  const zoomRatioRef = { current: zoom };
  const onZoomRatioChange = vi.fn((next: number) => {
    zoomRatioRef.current = next;
  });
  const onPageTurn = vi.fn();

  const detach = attachScorePinchHandlers({
    container,
    viewerRef: { current: viewer as PinchZoomViewerLike },
    baseScaleRef,
    zoomRatioRef,
    navMode,
    onZoomRatioChange,
    onPageTurn,
  });
  const send = (
    type: 'touchstart' | 'touchend',
    points: Array<{ clientX: number; clientY: number }>
  ) => {
    const touchList = Object.assign([...points], { item: (index: number) => points[index] ?? null });
    const event = {
      touches: type === 'touchstart' ? touchList : Object.assign([], { item: () => null }),
      changedTouches: type === 'touchend' ? touchList : Object.assign([], { item: () => null }),
      preventDefault: vi.fn(),
    } as unknown as TouchEvent;
    handlers.get(type)?.forEach((handler) => handler(event));
  };

  return { viewer, onZoomRatioChange, onPageTurn, send, detach };
}

describe('score page-turn touch gestures', () => {
  it('moves on repeated edge taps instead of interpreting them as double-tap zoom', () => {
    const harness = createGestureHarness('page');
    harness.send('touchstart', [{ clientX: 390, clientY: 300 }]);
    harness.send('touchend', [{ clientX: 390, clientY: 300 }]);
    harness.send('touchstart', [{ clientX: 390, clientY: 300 }]);
    harness.send('touchend', [{ clientX: 390, clientY: 300 }]);

    expect(harness.onPageTurn.mock.calls).toEqual([['next'], ['next']]);
    expect(harness.viewer.currentScale).toBe(1);
    harness.detach();
  });

  it('does not turn a page during a horizontal swipe while zoomed in', () => {
    const harness = createGestureHarness('page', 1.8);
    harness.send('touchstart', [{ clientX: 350, clientY: 300 }]);
    harness.send('touchend', [{ clientX: 120, clientY: 300 }]);

    expect(harness.onPageTurn).not.toHaveBeenCalled();
    expect(harness.viewer.currentScale).toBe(1.8);
    harness.detach();
  });

  it('does not treat a tap that moved more than ten pixels as a double tap', () => {
    const harness = createGestureHarness('page');
    harness.send('touchstart', [{ clientX: 200, clientY: 300 }]);
    harness.send('touchend', [{ clientX: 211, clientY: 300 }]);
    harness.send('touchstart', [{ clientX: 200, clientY: 300 }]);
    harness.send('touchend', [{ clientX: 200, clientY: 300 }]);

    expect(harness.viewer.currentScale).toBe(1);
    expect(harness.onPageTurn).not.toHaveBeenCalled();
    harness.detach();
  });
});
