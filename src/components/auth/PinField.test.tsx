import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeInput,
  clickEl,
  collectByTag,
  getReactProps,
  mountMockDom,
  type MountedTestRoot,
} from '../../__tests__/mockDom';
import { PinField, sanitizePin } from './PinField';

describe('sanitizePin', () => {
  it('keeps digits only and caps at 6', () => {
    expect(sanitizePin('12a3-4 5678')).toBe('123456');
    expect(sanitizePin('abc')).toBe('');
    expect(sanitizePin('')).toBe('');
    expect(sanitizePin('０１２')).toBe('');
  });
});

describe('PinField', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  it('renders a password input with numeric keyboard hints and sanitizes typed input', () => {
    const onChange = vi.fn();
    act(() => {
      mounted.root.render(
        <PinField id="pf" label="비밀번호" value="" onChange={onChange} autoComplete="current-password" />
      );
    });
    const input = collectByTag(mounted.container, 'input')[0];
    const props = getReactProps(input);
    expect(props?.type).toBe('password');
    expect(props?.inputMode).toBe('numeric');
    expect(props?.autoComplete).toBe('current-password');
    expect(props?.maxLength).toBe(6);
    act(() => changeInput(input, '12ab3456789'));
    expect(onChange).toHaveBeenCalledWith('123456');
  });

  it('toggles visibility without changing the value', () => {
    act(() => {
      mounted.root.render(
        <PinField id="pf" label="비밀번호" value="739518" onChange={() => {}} autoComplete="new-password" />
      );
    });
    const toggle = () => collectByTag(mounted.container, 'button')[0];
    expect(toggle().getAttribute('aria-label')).toBe('비밀번호 보기');
    act(() => clickEl(toggle()));
    expect(getReactProps(collectByTag(mounted.container, 'input')[0])?.type).toBe('text');
    expect(toggle().getAttribute('aria-label')).toBe('비밀번호 숨기기');
  });
});
