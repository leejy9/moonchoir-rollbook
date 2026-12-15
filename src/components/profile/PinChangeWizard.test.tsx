import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeInput,
  clickEl,
  collectByTag,
  getTextContent,
  mountMockDom,
  submitForm,
  type MountedTestRoot,
} from '../../__tests__/mockDom';
import { bindDeviceProfile, clearDeviceProfile, getMemberSessionToken } from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import { PinChangeWizard } from './PinChangeWizard';

describe('PinChangeWizard (Plan 26d R7)', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearDeviceProfile();
    bindDeviceProfile('mem_1', '김단원', '소프라노', '5678');
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
    clearDeviceProfile();
  });

  const findInput = (id: string) =>
    collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === id)!;

  it('requires 다음/비밀번호 변경 buttons (no auto-advance), supports back, sends only {memberToken,currentPin,newPin}, and shows done', async () => {
    const updateSpy = vi.spyOn(sheetsService, 'memberUpdateProfile').mockResolvedValue({
      success: true,
      token: 'tok_rotated_pin_change',
    });
    const onBack = vi.fn();
    const onTokenUpdated = vi.fn();

    act(() => {
      mounted.root.render(
        <PinChangeWizard
          memberToken="tok_init"
          onBack={onBack}
          onTokenUpdated={onTokenUpdated}
          onPinLocked={vi.fn()}
          onSessionExpired={vi.fn()}
        />
      );
    });

    expect(getTextContent(mounted.container)).toContain('1 / 3');
    expect(getTextContent(mounted.container)).toContain('현재 비밀번호');

    // 6자리 입력만으로는 넘어가지 않음
    act(() => changeInput(findInput('pin-change-current'), '135790'));
    expect(getTextContent(mounted.container)).toContain('1 / 3');

    // Step 1 -> Step 2
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    expect(getTextContent(mounted.container)).toContain('2 / 3');
    expect(getTextContent(mounted.container)).toContain('새 비밀번호');

    // Back from step 2 -> step 1
    const backBtn = collectByTag(mounted.container, 'button').find(
      (b) => b.getAttribute('aria-label') === '뒤로'
    )!;
    act(() => clickEl(backBtn));
    expect(getTextContent(mounted.container)).toContain('1 / 3');

    // Step 1 -> Step 2 -> Step 3 -> submit
    act(() => changeInput(findInput('pin-change-current'), '135790'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    act(() => changeInput(findInput('pin-change-new'), '258369'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    expect(getTextContent(mounted.container)).toContain('3 / 3');
    expect(getTextContent(mounted.container)).toContain('새 비밀번호 확인');

    act(() => changeInput(findInput('pin-change-confirm'), '258369'));
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(updateSpy).toHaveBeenCalledWith({
      memberToken: 'tok_init',
      currentPin: '135790',
      newPin: '258369',
    });
    expect(onTokenUpdated).toHaveBeenCalledWith('tok_rotated_pin_change');
    expect(getMemberSessionToken()).toBe('tok_rotated_pin_change');
    expect(getTextContent(mounted.container)).toContain('비밀번호가 변경되었습니다.');

    const confirmBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '확인'
    )!;
    act(() => clickEl(confirmBtn));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('handles mismatch, CURRENT_PIN_MISMATCH, PIN_TOO_WEAK, and PIN_LOCKED per R7', async () => {
    const updateSpy = vi
      .spyOn(sheetsService, 'memberUpdateProfile')
      .mockResolvedValueOnce({
        success: false,
        code: 'CURRENT_PIN_MISMATCH',
        message: '현재 비밀번호가 일치하지 않습니다.',
      })
      .mockResolvedValueOnce({
        success: false,
        code: 'PIN_TOO_WEAK',
        message: '쉬운 비밀번호는 사용할 수 없습니다.',
      })
      .mockResolvedValueOnce({
        success: false,
        code: 'PIN_LOCKED',
        message: '비밀번호가 잠겼습니다.',
      });
    const onPinLocked = vi.fn();

    act(() => {
      mounted.root.render(
        <PinChangeWizard
          memberToken="tok_init"
          onBack={vi.fn()}
          onTokenUpdated={vi.fn()}
          onPinLocked={onPinLocked}
          onSessionExpired={vi.fn()}
        />
      );
    });

    // Mismatch on step 3 -> back to step 2 with exact message
    act(() => changeInput(findInput('pin-change-current'), '135790'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    act(() => changeInput(findInput('pin-change-new'), '258369'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    act(() => changeInput(findInput('pin-change-confirm'), '999888'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    expect(getTextContent(mounted.container)).toContain('2 / 3');
    expect(getTextContent(mounted.container)).toContain(
      '두 번 입력한 비밀번호가 일치하지 않습니다. 다시 확인해 주세요.'
    );
    expect(updateSpy).not.toHaveBeenCalled();

    // CURRENT_PIN_MISMATCH -> back to step 1
    act(() => changeInput(findInput('pin-change-new'), '258369'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    act(() => changeInput(findInput('pin-change-confirm'), '258369'));
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });
    expect(getTextContent(mounted.container)).toContain('1 / 3');
    expect(getTextContent(mounted.container)).toContain('현재 비밀번호가 일치하지 않습니다.');

    // PIN_TOO_WEAK -> back to step 2
    act(() => changeInput(findInput('pin-change-current'), '135790'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    act(() => changeInput(findInput('pin-change-new'), '123456'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    act(() => changeInput(findInput('pin-change-confirm'), '123456'));
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });
    expect(getTextContent(mounted.container)).toContain('2 / 3');
    expect(getTextContent(mounted.container)).toContain('쉬운 비밀번호는 사용할 수 없습니다.');

    // PIN_LOCKED -> calls onPinLocked with server message
    act(() => changeInput(findInput('pin-change-new'), '258369'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    act(() => changeInput(findInput('pin-change-confirm'), '258369'));
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });
    expect(onPinLocked).toHaveBeenCalledWith('비밀번호가 잠겼습니다.');
  });
});
