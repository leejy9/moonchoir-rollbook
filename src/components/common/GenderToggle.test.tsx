import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clickEl,
  collectByTag,
  getTextContent,
  mountMockDom,
  type MountedTestRoot,
} from '../../__tests__/mockDom';
import { GenderToggle } from './GenderToggle';

describe('GenderToggle (Plan 26c R13-1)', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  it('emits 남성 / 여성 for 남자 / 여자 buttons and does not deselect on re-click', () => {
    const onChange = vi.fn();

    act(() => {
      mounted.root.render(<GenderToggle value="" onChange={onChange} />);
    });

    const buttons = collectByTag(mounted.container, 'button');
    const maleBtn = buttons.find((b) => getTextContent(b).trim() === '남자')!;
    const femaleBtn = buttons.find((b) => getTextContent(b).trim() === '여자')!;

    expect(maleBtn.getAttribute('aria-pressed')).toBe('false');
    expect(femaleBtn.getAttribute('aria-pressed')).toBe('false');

    act(() => clickEl(maleBtn));
    expect(onChange).toHaveBeenLastCalledWith('남성');

    // Re-render with '남성' selected, then re-click 남자 -> must NOT deselect
    act(() => {
      mounted.root.render(<GenderToggle value="남성" onChange={onChange} />);
    });
    const maleBtnSelected = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '남자'
    )!;
    expect(maleBtnSelected.getAttribute('aria-pressed')).toBe('true');

    onChange.mockClear();
    act(() => clickEl(maleBtnSelected));
    expect(onChange).not.toHaveBeenCalled();

    // Switch to 여자 -> emits '여성'
    const femaleBtn2 = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '여자'
    )!;
    act(() => clickEl(femaleBtn2));
    expect(onChange).toHaveBeenCalledWith('여성');
  });

  it('renders both buttons unselected and shows existing custom value hint for non-standard gender', () => {
    act(() => {
      mounted.root.render(<GenderToggle value="기타" onChange={vi.fn()} />);
    });

    const buttons = collectByTag(mounted.container, 'button');
    expect(buttons.every((b) => b.getAttribute('aria-pressed') === 'false')).toBe(true);
    expect(getTextContent(mounted.container)).toContain('기존 입력값: 기타');
  });

  it('does not fire onChange when disabled', () => {
    const onChange = vi.fn();
    act(() => {
      mounted.root.render(<GenderToggle value="" onChange={onChange} disabled={true} />);
    });

    const maleBtn = collectByTag(mounted.container, 'button')[0];
    expect(maleBtn.disabled).toBe(true);
    act(() => clickEl(maleBtn));
    expect(onChange).not.toHaveBeenCalled();
  });
});
