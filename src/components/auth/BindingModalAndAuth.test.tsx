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
import {
  clearDeviceProfile,
  getBoundDeviceProfile,
  getMemberSessionToken,
} from '../../services/auth';
import { completeMemberAuth } from '../../services/memberAuthSession';
import { sheetsService } from '../../services/sheets';
import { BindingModal } from '../BindingModal';
import { MemberPinLoginForm } from './MemberPinLoginForm';

describe('BindingModal, MemberPinLoginForm, PinResetForm, completeMemberAuth (Plan 26c T2)', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearDeviceProfile();
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
    clearDeviceProfile();
  });

  it('R9-1: renders login screen without phone input, 3 links, hides temporary button when enforced, and shows close button when onClose given', () => {
    const baseConfig = sheetsService.getConfig();
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue({
      ...baseConfig,
      memberAuthEnforced: 'false',
    });

    const onClose = vi.fn();
    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} onClose={onClose} />);
    });

    const text = getTextContent(mounted.container);
    expect(text).toContain('로그인');
    expect(text).toContain('PIN 재설정');
    expect(text).toContain('회원가입');
    expect(text).toContain('전화번호로 들어가기 (임시)');

    const phoneInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-phone'
    );
    expect(phoneInput).toBeUndefined();

    const closeBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '닫기'
    );
    expect(closeBtn).toBeDefined();
    act(() => clickEl(closeBtn!));
    expect(onClose).toHaveBeenCalledTimes(1);

    // memberAuthEnforced === 'true' hides temporary phone login button
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue({
      ...baseConfig,
      memberAuthEnforced: 'true',
    });
    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });
    expect(getTextContent(mounted.container)).not.toContain('전화번호로 들어가기 (임시)');
  });

  it('R9-2: MemberPinLoginForm sends {name, pin} only, clears PIN on error keeping name, and handles PIN_RESET_REQUIRED', async () => {
    const loginSpy = vi
      .spyOn(sheetsService, 'memberLogin')
      .mockResolvedValueOnce({
        success: false,
        code: 'INVALID_CREDENTIALS',
        message: '이름 또는 PIN이 맞지 않습니다.',
      })
      .mockResolvedValueOnce({
        success: false,
        code: 'PIN_RESET_REQUIRED',
        message: '운영진이 PIN을 초기화했습니다.',
      });

    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });

    const nameInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-name'
    )!;
    const pinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-keypad'
    )!;

    act(() => {
      changeInput(nameInput, '홍길동');
      changeInput(pinInput, '135790');
    });

    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(loginSpy).toHaveBeenNthCalledWith(1, { name: '홍길동', pin: '135790' });
    expect(getTextContent(mounted.container)).toContain('이름 또는 PIN이 맞지 않습니다.');
    expect(nameInput.value).toBe('홍길동');
    expect(pinInput.value).toBe('');

    // Second attempt triggers PIN_RESET_REQUIRED -> jumps to PinResetForm step 2 with name
    act(() => {
      changeInput(pinInput, '246810');
    });
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    const resetText = getTextContent(mounted.container);
    expect(resetText).toContain('PIN 재설정');
    const claimCodeInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'claim-code-input'
    );
    expect(claimCodeInput).toBeDefined();
    const claimNameInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'claim-pin-name'
    )!;
    expect(claimNameInput.value).toBe('홍길동');
  });

  it('R19-1: standalone MemberPinLoginForm shows home popup guidance when PIN_RESET_REQUIRED without onResetRequired', async () => {
    vi.spyOn(sheetsService, 'memberLogin').mockResolvedValueOnce({
      success: false,
      code: 'PIN_RESET_REQUIRED',
      message: '초기화됨',
    });

    act(() => {
      mounted.root.render(
        <MemberPinLoginForm initialName="김단원" readOnlyIdentity={true} onSuccess={vi.fn()} />
      );
    });

    const pinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-keypad'
    )!;
    act(() => changeInput(pinInput, '246810'));

    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain(
      '운영진이 PIN을 초기화했습니다. 홈의 PIN 만들기 팝업에서 코드를 입력해 주세요.'
    );
  });

  it('R10-1: PinResetForm requests reset in step 1 and switches to code input in step 2', async () => {
    const resetSpy = vi.spyOn(sheetsService, 'memberRequestPinReset').mockResolvedValueOnce({
      success: true,
      message: '초기화 요청이 접수되었습니다.',
    });

    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });

    const resetLink = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('PIN 재설정')
    )!;
    act(() => clickEl(resetLink));

    const nameInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-reset-name'
    )!;
    const phoneInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-reset-phone'
    )!;
    act(() => {
      changeInput(nameInput, '박소프');
      changeInput(phoneInput, '01012345678');
    });

    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(resetSpy).toHaveBeenCalledWith({ name: '박소프', phone: '010-1234-5678' });
    expect(getTextContent(mounted.container)).toContain('초기화 요청이 접수되었습니다.');

    // Click '운영진에게 코드를 받았어요' -> step 2 with PIN 설정 완료 button
    const gotCodeBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('운영진에게 코드를 받았어요')
    )!;
    act(() => clickEl(gotCodeBtn));

    const submitBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('PIN 설정 완료')
    );
    expect(submitBtn).toBeDefined();
  });

  it('R18-1: completeMemberAuth binds device with member.id, saves token, and refreshes remote data', async () => {
    const refreshSpy = vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    const getMembersSpy = vi.spyOn(sheetsService, 'getMembers').mockReturnValue([]);

    const profile = await completeMemberAuth({
      success: true,
      token: 'tok_member_single_source_1234',
      member: {
        id: 'mem_42',
        name: '이테너',
        part: '테너',
        phoneLast4: '4321',
        gender: '남성',
        joinedAt: '2026-01-01',
        memberStatus: '정단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-15 10:00:00',
      },
    });

    expect(profile).not.toBeNull();
    expect(profile?.memberId).toBe('mem_42');
    expect(getBoundDeviceProfile()?.memberId).toBe('mem_42');
    expect(getMemberSessionToken()).toBe('tok_member_single_source_1234');
    expect(refreshSpy).toHaveBeenCalledWith({ force: true });
    expect(getMembersSpy).toHaveBeenCalledWith(true);
  });
});
