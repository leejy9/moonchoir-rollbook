import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clickEl, collectByTag, mountMockDom, type MountedTestRoot } from '../../__tests__/mockDom';
import { PinKeypad } from './PinKeypad';

describe('PinKeypad', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  it('inputs 6 digits, calls onComplete on the 6th digit, and supports backspace and clear', () => {
    let current = '';
    const onComplete = vi.fn();
    const render = () => {
      act(() => {
        mounted.root.render(
          <PinKeypad
            value={current}
            onChange={(next) => {
              current = next;
              render();
            }}
            onComplete={onComplete}
          />
        );
      });
    };
    render();

    const clickAria = (label: string) => {
      const btn = collectByTag(mounted.container, 'button').find(
        (b) => b.getAttribute('aria-label') === label
      );
      expect(btn, `button "${label}" should exist`).toBeTruthy();
      act(() => clickEl(btn!));
    };

    clickAria('숫자 1');
    clickAria('숫자 2');
    clickAria('숫자 3');
    expect(current).toBe('123');

    clickAria('한 자리 지우기');
    expect(current).toBe('12');

    clickAria('전체 지우기');
    expect(current).toBe('');

    for (const d of ['4', '8', '2', '9', '1', '0']) {
      clickAria(`숫자 ${d}`);
    }
    expect(current).toBe('482910');
    expect(onComplete).toHaveBeenCalledTimes(1);
    expect(onComplete).toHaveBeenCalledWith('482910');
  });

  it('renders numeric inputMode and one-time-code autocomplete for keyboard input', () => {
    act(() => {
      mounted.root.render(<PinKeypad value="" onChange={vi.fn()} />);
    });
    const input = collectByTag(mounted.container, 'input')[0];
    expect(input).toBeTruthy();
    expect(input.getAttribute('inputmode')).toBe('numeric');
    expect(input.getAttribute('autocomplete')).toBe('one-time-code');
  });
});
