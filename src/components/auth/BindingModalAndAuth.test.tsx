import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeInput,
  clickEl,
  collectByTag,
  getTextContent,
  mountMockDom,
  submitForm,
  toggleCheckbox,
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

describe('BindingModal, MemberPinLoginForm, PinResetForm, completeMemberAuth (Plan 26d D2)', () => {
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
    expect(text).toContain('비밀번호 재설정');
    expect(text).toContain('회원가입');
    expect(text).toContain('전화번호로 들어가기 (임시)');

    // PinField replaces PinKeypad — no phone input
    const phoneInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-phone'
    );
    expect(phoneInput).toBeUndefined();

    // PinField input exists with new id
    const pinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-pin'
    );
    expect(pinInput).toBeDefined();

    const closeBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '닫기'
    );
    expect(closeBtn).toBeDefined();
    act(() => clickEl(closeBtn!));
    expect(onClose).toHaveBeenCalledTimes(1);

    vi.spyOn(sheetsService, 'getConfig').mockReturnValue({
      ...baseConfig,
      memberAuthEnforced: 'true',
    });
    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });
    expect(getTextContent(mounted.container)).not.toContain('전화번호로 들어가기 (임시)');
  });

  it('R9-2: MemberPinLoginForm uses PinField, clears 비밀번호 on error, PIN_RESET_REQUIRED opens reset at step 1 with name', async () => {
    const loginSpy = vi
      .spyOn(sheetsService, 'memberLogin')
      .mockResolvedValueOnce({ success: false, code: 'INVALID_CREDENTIALS', message: '이름 또는 비밀번호가 맞지 않습니다.' })
      .mockResolvedValueOnce({ success: false, code: 'PIN_RESET_REQUIRED', message: '운영진이 비밀번호를 초기화했습니다.' });

    // 가입 신청 상태 조회는 이 테스트의 관심사가 아니다(신청 내역 없음으로 응답)
    vi.spyOn(sheetsService, 'memberSignupStatus').mockResolvedValue({ success: false, code: 'NOT_FOUND' });

    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });

    const nameInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-name'
    )!;
    const pinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-pin'
    )!;

    act(() => {
      changeInput(nameInput, '홍길동');
      changeInput(pinInput, '135790');
    });

    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      for (let i = 0; i < 6; i += 1) await Promise.resolve();
    });

    expect(loginSpy).toHaveBeenNthCalledWith(1, { name: '홍길동', pin: '135790' });
    expect(getTextContent(mounted.container)).toContain('이름 또는 비밀번호가 맞지 않습니다.');
    expect(nameInput.value).toBe('홍길동');
    expect(pinInput.value).toBe('');

    // PIN_RESET_REQUIRED -> opens PinResetForm at step 1 (consent)
    act(() => { changeInput(pinInput, '246810'); });
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    // Should show PIN 재설정 and consent screen (step 1)
    const resetText = getTextContent(mounted.container);
    expect(resetText).toContain('비밀번호 재설정');
    // Consent checkbox (step 1) should be present
    const consentCheckbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'reset-privacy'
    );
    expect(consentCheckbox).toBeDefined();
  });

  it('R19-1: standalone MemberPinLoginForm shows home popup guidance when PIN_RESET_REQUIRED without onResetRequired', async () => {
    vi.spyOn(sheetsService, 'memberLogin').mockResolvedValueOnce({
      success: false, code: 'PIN_RESET_REQUIRED', message: '초기화됨',
    });

    act(() => {
      mounted.root.render(
        <MemberPinLoginForm initialName="김단원" readOnlyIdentity={true} onSuccess={vi.fn()} />
      );
    });

    const pinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-login-pin'
    )!;
    act(() => changeInput(pinInput, '246810'));

    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain(
      '운영진이 비밀번호를 초기화했습니다. 홈의 비밀번호 만들기 팝업에서 코드를 입력해 주세요.'
    );
  });

  it('R10-1: PinResetForm starts at consent step 1; request+receipt flow reaches code input', async () => {
    const resetSpy = vi.spyOn(sheetsService, 'memberRequestPinReset').mockResolvedValueOnce({
      success: true, message: '초기화 요청이 접수되었습니다.',
    });

    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });

    // Click PIN 재설정 to open reset flow
    const resetLink = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('비밀번호 재설정')
    )!;
    act(() => clickEl(resetLink));

    // Step 1: consent
    const consentCheckbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'reset-privacy'
    )!;
    expect(consentCheckbox).toBeDefined();

    // Check consent and proceed — submit the form directly (button is type=submit form="id")
    act(() => toggleCheckbox(consentCheckbox, true));
    const step1Form = collectByTag(mounted.container, 'form').find(
      (f) => f.getAttribute('id') === 'reset-step1-form'
    )!;
    await act(async () => { submitForm(step1Form); await Promise.resolve(); });

    // Step 2: identity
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

    // Click 재설정 요청하기
    const requestBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('재설정 요청하기')
    )!;
    await act(async () => { clickEl(requestBtn); await Promise.resolve(); });

    expect(resetSpy).toHaveBeenCalledWith({ name: '박소프', phone: '010-1234-5678' });

    // Step 3: receipt notice, click '코드 입력하러 가기'
    const codeBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('코드 입력하러 가기')
    )!;
    act(() => clickEl(codeBtn));

    // Step 4: code input
    const codeInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'reset-claim-code'
    );
    expect(codeInput).toBeDefined();
  });

  it('R10-2: "이미 코드를 받았어요" skips step 3 and goes directly to step 4', async () => {
    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });

    const resetLink = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('비밀번호 재설정')
    )!;
    act(() => clickEl(resetLink));

    // Step 1: consent
    const consentCheckbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'reset-privacy'
    )!;
    act(() => toggleCheckbox(consentCheckbox, true));
    const step1Form = collectByTag(mounted.container, 'form').find(
      (f) => f.getAttribute('id') === 'reset-step1-form'
    )!;
    await act(async () => { submitForm(step1Form); await Promise.resolve(); });

    // Step 2: fill identity then click '이미 코드를 받았어요'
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

    const skipBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('이미 코드를 받았어요')
    )!;
    act(() => clickEl(skipBtn));

    // Should be at step 4 directly (no step 3 notice)
    expect(getTextContent(mounted.container)).not.toContain('요청이 전달되었습니다');
    const codeInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'reset-claim-code'
    );
    expect(codeInput).toBeDefined();
  });

  it('direction: advancing step changes visible content (is-forward behaviour)', async () => {
    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });
    const resetLink = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('비밀번호 재설정')
    )!;
    act(() => clickEl(resetLink));

    // Step 1 — shows consent
    expect(getTextContent(mounted.container)).toContain('개인정보 수집');

    const consentCheckbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'reset-privacy'
    )!;
    act(() => toggleCheckbox(consentCheckbox, true));
    const step1Form = collectByTag(mounted.container, 'form').find(
      (f) => f.getAttribute('id') === 'reset-step1-form'
    )!;
    await act(async () => { submitForm(step1Form); await Promise.resolve(); });

    // Step 2 — content changed (forward)
    expect(getTextContent(mounted.container)).toContain('본인 확인');
  });

  it('R18-1: completeMemberAuth binds device with member.id, saves token, and refreshes remote data', async () => {
    const refreshSpy = vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    const getMembersSpy = vi.spyOn(sheetsService, 'getMembers').mockReturnValue([]);

    const profile = await completeMemberAuth({
      success: true,
      token: 'tok_member_single_source_1234',
      member: {
        id: 'mem_42', name: '이테너', part: '테너', phoneLast4: '4321',
        gender: '남성', joinedAt: '2026-01-01', memberStatus: '정단원',
        hasPin: true, pinMustReset: false, privacyAgreedAt: '2026-12-15 10:00:00',
      },
    });

    expect(profile).not.toBeNull();
    expect(profile?.memberId).toBe('mem_42');
    expect(getBoundDeviceProfile()?.memberId).toBe('mem_42');
    expect(getMemberSessionToken()).toBe('tok_member_single_source_1234');
    expect(refreshSpy).toHaveBeenCalledWith({ force: true });
    expect(getMembersSpy).toHaveBeenCalledWith(true);
  });

  const submitLogin = async (name: string, pin: string) => {
    const nameInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-login-name')!;
    const pinInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-login-pin')!;
    act(() => {
      changeInput(nameInput, name);
      changeInput(pinInput, pin);
    });
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
  };

  it('가입 신청자가 로그인하면 대기 중·거절 상태를 알려 준다 (이름+가입 때 비밀번호가 맞을 때만 서버가 응답)', async () => {
    vi.spyOn(sheetsService, 'getMembers').mockReturnValue([]);
    vi.spyOn(sheetsService, 'memberLogin').mockResolvedValue({
      success: false,
      code: 'INVALID_CREDENTIALS',
      message: '이름 또는 비밀번호가 일치하지 않습니다.',
    });
    const statusSpy = vi
      .spyOn(sheetsService, 'memberSignupStatus')
      .mockResolvedValueOnce({ success: true, status: 'PENDING', note: '' })
      .mockResolvedValueOnce({ success: true, status: 'REJECTED', note: '중복 신청' });

    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });
    await submitLogin('신청자', '847291');
    expect(statusSpy).toHaveBeenCalledWith({ name: '신청자', pin: '847291' });
    expect(getTextContent(mounted.container)).toContain('승인을 기다리고 있습니다');
    expect(getTextContent(mounted.container)).not.toContain('일치하지 않습니다');

    await submitLogin('신청자', '847291');
    expect(getTextContent(mounted.container)).toContain('가입 신청이 거절되었습니다. 사유: 중복 신청');
  });

  it('명부에 이미 있는 이름이면 가입 신청 상태를 조회하지 않고 일반 로그인 오류를 보여 준다', async () => {
    vi.spyOn(sheetsService, 'getMembers').mockReturnValue([
      { id: 'm1', name: '기존단원', part: '알토', status: 'ACTIVE' } as never,
    ]);
    vi.spyOn(sheetsService, 'memberLogin').mockResolvedValue({
      success: false,
      code: 'INVALID_CREDENTIALS',
      message: '이름 또는 비밀번호가 일치하지 않습니다.',
    });
    const statusSpy = vi.spyOn(sheetsService, 'memberSignupStatus');

    act(() => {
      mounted.root.render(<BindingModal onSuccess={vi.fn()} />);
    });
    await submitLogin('기존단원', '847291');
    expect(statusSpy).not.toHaveBeenCalled();
    expect(getTextContent(mounted.container)).toContain('이름 또는 비밀번호가 일치하지 않습니다.');
  });
});
