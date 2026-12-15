import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clickEl,
  collectByTag,
  collectNodes,
  getTextContent,
  mountMockDom,
  type MountedTestRoot,
} from '../../__tests__/mockDom';
import { useIsAnyOverlayOpen } from '../../hooks/useBlockingOverlay';
import { StepScreen } from './StepScreen';

describe('StepScreen', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  const pageClass = () =>
    collectNodes(mounted.container, (el) => el.className.includes('step-screen-page'))[0]?.className ?? '';

  it('shows title, progress and footer, and calls onBack', () => {
    const onBack = vi.fn();
    act(() => {
      mounted.root.render(
        <StepScreen step={2} total={4} title="본인 확인" onBack={onBack} footer={<button>다음</button>}>
          <p>내용</p>
        </StepScreen>
      );
    });
    const text = getTextContent(mounted.container);
    expect(text).toContain('본인 확인');
    expect(text).toContain('2 / 4');
    expect(text).toContain('내용');
    const back = collectByTag(mounted.container, 'button').find(
      (b) => b.getAttribute('aria-label') === '뒤로'
    );
    expect(back).toBeTruthy();
    act(() => clickEl(back!));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('has no back button without onBack and hides progress when asked', () => {
    act(() => {
      mounted.root.render(
        <StepScreen step={1} total={1} title="완료" showProgress={false}>
          <p>끝</p>
        </StepScreen>
      );
    });
    expect(
      collectByTag(mounted.container, 'button').some((b) => b.getAttribute('aria-label') === '뒤로')
    ).toBe(false);
    expect(getTextContent(mounted.container)).not.toContain('1 / 1');
  });

  it('slides forward when step increases and backward when it decreases', () => {
    const render = (step: number) =>
      act(() => {
        mounted.root.render(
          <StepScreen step={step} total={3} title={`단계 ${step}`}>
            <p>x</p>
          </StepScreen>
        );
      });
    render(1);
    expect(pageClass()).not.toContain('is-forward');
    render(2);
    expect(pageClass()).toContain('is-forward');
    render(1);
    expect(pageClass()).toContain('is-backward');
  });

  it('keeps the slide class when the parent re-renders on the same step', () => {
    const render = (child: string) =>
      act(() => {
        mounted.root.render(
          <StepScreen step={2} total={3} title="t">
            <p>{child}</p>
          </StepScreen>
        );
      });
    act(() => {
      mounted.root.render(
        <StepScreen step={1} total={3} title="t">
          <p>a</p>
        </StepScreen>
      );
    });
    render('b');
    expect(pageClass()).toContain('is-forward');
    render('c');
    expect(pageClass()).toContain('is-forward');
  });

  it('raises the overlay counter by default and not when blockOverlay is false', () => {
    const seen: boolean[] = [];
    const Probe = () => {
      seen.push(useIsAnyOverlayOpen());
      return null;
    };
    act(() => {
      mounted.root.render(
        <>
          <Probe />
          <StepScreen step={1} total={1} title="a" blockOverlay={false}>
            <p>x</p>
          </StepScreen>
        </>
      );
    });
    expect(seen[seen.length - 1]).toBe(false);
    act(() => {
      mounted.root.render(
        <>
          <Probe />
          <StepScreen step={1} total={1} title="a">
            <p>x</p>
          </StepScreen>
        </>
      );
    });
    expect(seen[seen.length - 1]).toBe(true);
  });

  it('키보드가 올라와 visualViewport가 줄면 화면 높이를 그만큼 줄인다', () => {
    const listeners: Record<string, Array<() => void>> = {};
    const vv = {
      height: 844,
      offsetTop: 0,
      addEventListener: (type: string, fn: () => void) => {
        (listeners[type] ??= []).push(fn);
      },
      removeEventListener: () => {},
    };
    (globalThis as unknown as { window: Record<string, unknown> }).window.visualViewport = vv;
    act(() => {
      mounted.root.render(
        <StepScreen step={1} total={1} title="t">
          <p>x</p>
        </StepScreen>
      );
    });
    const root = () =>
      collectNodes(mounted.container, (el) => el.className === 'step-screen')[0];
    expect(root().style.height).toBe('844px');
    vv.height = 480;
    vv.offsetTop = 0;
    act(() => {
      listeners.resize.forEach((fn) => fn());
    });
    expect(root().style.height).toBe('480px');
  });
});
