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
import { clearDeviceProfile, getBoundDeviceProfile, getMemberSessionToken } from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import { PIN_SETUP_PHONE_HINT } from './pinSetup/PinSetupSteps';
import { PinSetupSheet } from './PinSetupSheet';

function advanceToStep4(
  container: MountedTestRoot['container'],
  opts?: { phone?: string; pin?: string; confirmPin?: string; claimCode?: string }
) {
  const startBtn = collectByTag(container, 'button').find((b) =>
    getTextContent(b).includes('비밀번호 만들기')
  )!;
  act(() => clickEl(startBtn));

  const checkbox = collectByTag(container, 'input').find(
    (i) => i.getAttribute('id') === 'pin-setup-privacy-consent'
  )!;
  act(() => toggleCheckbox(checkbox, true));

  const consentNext = collectByTag(container, 'button').find((b) =>
    getTextContent(b).includes('동의하고 계속')
  )!;
  act(() => clickEl(consentNext));

  const phoneInput = collectByTag(container, 'input').find(
    (i) => i.getAttribute('id') === 'pin-setup-phone'
  )!;
  act(() => changeInput(phoneInput, opts?.phone ?? '01012345678'));

  if (opts?.claimCode) {
    const codeInput = collectByTag(container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-claim-code'
    )!;
    act(() => changeInput(codeInput, opts.claimCode!));
  }

  act(() => submitForm(collectByTag(container, 'form')[0]));

  const firstPinInput = collectByTag(container, 'input').find(
    (i) => i.getAttribute('id') === 'pin-setup-first-pin'
  )!;
  act(() => changeInput(firstPinInput, opts?.pin ?? '258369'));
  // 6자리 입력만으로는 넘어가지 않는다 (다음 버튼/폼 제출 필요)
  act(() => submitForm(collectByTag(container, 'form')[0]));

  const confirmPinInput = collectByTag(container, 'input').find(
    (i) => i.getAttribute('id') === 'pin-setup-confirm-pin'
  )!;
  return { confirmPinInput, confirmValue: opts?.confirmPin ?? opts?.pin ?? '258369' };
}

describe('PinSetupSheet (Plan 26d R6/R9)', () => {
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

  it('steps INTRO->1->2->3->4->DONE via StepScreen without auto-advance, shows R9 phone hint, hides 나중에 when enforced', async () => {
    const claimSpy = vi.spyOn(sheetsService, 'memberClaimPin').mockResolvedValue({
      success: true,
      token: 'tok_pin_setup_success_1234',
      member: {
        id: 'mem_7',
        name: '김단원',
        part: '소프라노',
        phoneLast4: '5678',
        gender: '여성',
        joinedAt: '2026-01-01',
        memberStatus: '정단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-15 10:00:00',
      },
    });
    vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    vi.spyOn(sheetsService, 'getMembers').mockReturnValue([]);
    const onComplete = vi.fn();

    act(() => {
      mounted.root.render(
        <PinSetupSheet
          memberName="김단원"
          pinMustReset={true}
          isAuthEnforced={true}
          onComplete={onComplete}
          onDismiss={vi.fn()}
          onAlreadySet={vi.fn()}
        />
      );
    });

    const introText = getTextContent(mounted.container);
    expect(introText).toContain('운영진이 비밀번호를 초기화했습니다');
    expect(introText).not.toContain('나중에');

    // Step 1: 동의
    const startBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('비밀번호 만들기')
    )!;
    act(() => clickEl(startBtn));
    expect(getTextContent(mounted.container)).toContain('1 / 4');

    const checkbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-privacy-consent'
    )!;
    act(() => toggleCheckbox(checkbox, true));
    const consentNext = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('동의하고 계속')
    )!;
    act(() => clickEl(consentNext));

    // Step 2: 본인 확인 + R9 안내문
    expect(getTextContent(mounted.container)).toContain('2 / 4');
    expect(getTextContent(mounted.container)).toContain(PIN_SETUP_PHONE_HINT);
    const phoneInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-phone'
    )!;
    const codeInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-claim-code'
    )!;
    act(() => {
      changeInput(phoneInput, '01012345678');
      changeInput(codeInput, '654321');
    });
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    expect(claimSpy).not.toHaveBeenCalled();

    // Step 3: 6자리 입력 후에도 자동 진행하지 않는다
    expect(getTextContent(mounted.container)).toContain('3 / 4');
    const firstPinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-first-pin'
    )!;
    act(() => changeInput(firstPinInput, '258369'));
    expect(getTextContent(mounted.container)).toContain('3 / 4');

    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    expect(getTextContent(mounted.container)).toContain('4 / 4');

    // Step 4: 불일치 시 인라인 오류 + 입력 비움 (3으로 안 감)
    const confirmPinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-confirm-pin'
    )!;
    act(() => changeInput(confirmPinInput, '999888'));
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    expect(getTextContent(mounted.container)).toContain('4 / 4');
    expect(getTextContent(mounted.container)).toContain('일치하지 않습니다');
    expect(confirmPinInput.value).toBe('');

    // 일치 입력 후 제출 -> DONE
    act(() => changeInput(confirmPinInput, '258369'));
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(claimSpy).toHaveBeenCalledWith({
      name: '김단원',
      phone: '010-1234-5678',
      pin: '258369',
      claimCode: '654321',
      privacyAgreed: true,
    });
    expect(getBoundDeviceProfile()?.memberId).toBe('mem_7');
    expect(getMemberSessionToken()).toBe('tok_pin_setup_success_1234');
    expect(getTextContent(mounted.container)).toContain('비밀번호 설정이 완료되었습니다.');

    const doneBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '확인'
    )!;
    act(() => clickEl(doneBtn));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['IDENTITY_MISMATCH', '이름 또는 전화번호가 일치하지 않습니다.', '2 / 4'],
    ['PIN_TOO_WEAK', '쉬운 비밀번호는 사용할 수 없습니다.', '3 / 4'],
    ['RATE_LIMITED', '시도가 너무 많습니다.', '4 / 4'],
    ['CLAIM_CODE_REQUIRED', '인증 코드를 입력해 주세요.', '2 / 4'],
    ['CLAIM_CODE_INVALID', '인증 코드가 올바르지 않습니다.', '2 / 4'],
    ['INVALID_PIN', '비밀번호는 6자리 숫자여야 합니다.', '3 / 4'],
    ['INVALID_INPUT', '입력값을 확인해 주세요.', '2 / 4'],
    ['PRIVACY_REQUIRED', '동의가 필요합니다.', '1 / 4'],
  ])('maps %s error to expected step (%s -> %s)', async (code, message, expectedStepBadge) => {
    vi.spyOn(sheetsService, 'memberClaimPin').mockResolvedValueOnce({
      success: false,
      code,
      message,
    });

    act(() => {
      mounted.root.render(
        <PinSetupSheet
          memberName="김단원"
          onComplete={vi.fn()}
          onDismiss={vi.fn()}
          onAlreadySet={vi.fn()}
        />
      );
    });

    const { confirmPinInput, confirmValue } = advanceToStep4(mounted.container);
    act(() => changeInput(confirmPinInput, confirmValue));
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    const text = getTextContent(mounted.container);
    expect(text).toContain(expectedStepBadge);
    expect(text).toContain(message);

    if (code === 'CLAIM_CODE_REQUIRED' || code === 'CLAIM_CODE_INVALID') {
      const codeInput = collectByTag(mounted.container, 'input').find(
        (i) => i.getAttribute('id') === 'pin-setup-claim-code'
      );
      expect(codeInput).toBeDefined();
    }
  });

  it('HTTP_500 stays on step 4 with retry button and PIN_ALREADY_SET calls onAlreadySet', async () => {
    const claimSpy = vi
      .spyOn(sheetsService, 'memberClaimPin')
      .mockResolvedValueOnce({ success: false, code: 'HTTP_500', message: '서버 오류' })
      .mockResolvedValueOnce({ success: false, code: 'PIN_ALREADY_SET', message: '이미 설정됨' });
    const refreshSpy = vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    const onAlreadySet = vi.fn();

    act(() => {
      mounted.root.render(
        <PinSetupSheet
          memberName="김단원"
          onComplete={vi.fn()}
          onDismiss={vi.fn()}
          onAlreadySet={onAlreadySet}
        />
      );
    });

    const { confirmPinInput, confirmValue } = advanceToStep4(mounted.container);
    act(() => changeInput(confirmPinInput, confirmValue));
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain('4 / 4');
    expect(getTextContent(mounted.container)).toContain('다시 시도');

    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(claimSpy).toHaveBeenCalledTimes(2);
    expect(refreshSpy).toHaveBeenCalledWith({ force: true });
    expect(onAlreadySet).toHaveBeenCalledTimes(1);
  });
});
