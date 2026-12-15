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
import { useSheetTransition } from '../../hooks/useSheetTransition';
import { PinSetupSheet } from './PinSetupSheet';

function advanceToStep4(
  container: MountedTestRoot['container'],
  opts?: { phone?: string; pin?: string; confirmPin?: string; claimCode?: string }
) {
  const startBtn = collectByTag(container, 'button').find((b) =>
    getTextContent(b).includes('PIN 만들기')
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

  const confirmPinInput = collectByTag(container, 'input').find(
    (i) => i.getAttribute('id') === 'pin-setup-confirm-pin'
  )!;
  return { confirmPinInput, confirmValue: opts?.confirmPin ?? opts?.pin ?? '258369' };
}

describe('PinSetupSheet & useSheetTransition (Plan 26c T3)', () => {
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

  it('R12-1 & R12-3: steps through INTRO->1->2->3->4->DONE without server call at step 2, hides 나중에 when enforced, shows reset copy when pinMustReset', async () => {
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
    expect(introText).toContain('운영진이 PIN을 초기화했습니다');
    expect(introText).not.toContain('나중에');

    // Step 1: 동의하고 계속 disabled until checked
    const startBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('PIN 만들기')
    )!;
    act(() => clickEl(startBtn));

    const nextBtnBefore = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('동의하고 계속')
    )!;
    expect(nextBtnBefore.disabled).toBe(true);

    const checkbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-privacy-consent'
    )!;
    act(() => toggleCheckbox(checkbox, true));
    act(() => clickEl(nextBtnBefore));

    // Step 2: name prefilled & editable, claim code shown, 0 server calls on submit
    const nameInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-name'
    )!;
    expect(nameInput.value).toBe('김단원');
    expect(nameInput.readOnly).toBe(false);

    const phoneInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-phone'
    )!;
    const codeInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-claim-code'
    )!;
    expect(codeInput).toBeDefined();

    act(() => {
      changeInput(phoneInput, '01012345678');
      changeInput(codeInput, '654321');
    });
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));
    expect(claimSpy).not.toHaveBeenCalled();

    // Step 3 -> Step 4 -> DONE
    const firstPinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-first-pin'
    )!;
    act(() => changeInput(firstPinInput, '258369'));

    const confirmPinInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-confirm-pin'
    )!;
    await act(async () => {
      changeInput(confirmPinInput, '258369');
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
    expect(getTextContent(mounted.container)).toContain('PIN 설정이 완료되었습니다.');

    const doneBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '확인'
    )!;
    act(() => clickEl(doneBtn));
    await new Promise((r) => setTimeout(r, 260));
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['IDENTITY_MISMATCH', '이름 또는 전화번호가 일치하지 않습니다.', '2 / 4'],
    ['PIN_TOO_WEAK', '쉬운 PIN은 사용할 수 없습니다.', '3 / 4'],
    ['RATE_LIMITED', '시도가 너무 많습니다.', '4 / 4'],
    ['CLAIM_CODE_REQUIRED', '인증 코드를 입력해 주세요.', '2 / 4'],
    ['CLAIM_CODE_INVALID', '인증 코드가 올바르지 않습니다.', '2 / 4'],
    ['INVALID_PIN', 'PIN은 6자리 숫자여야 합니다.', '3 / 4'],
    ['INVALID_INPUT', '입력값을 확인해 주세요.', '2 / 4'],
    ['PRIVACY_REQUIRED', '동의가 필요합니다.', '1 / 4'],
  ])('R12-2: maps %s error to expected step (%s -> %s)', async (code, message, expectedStepBadge) => {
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
    await act(async () => {
      changeInput(confirmPinInput, confirmValue);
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

  it('R12-2: NETWORK_ERROR / HTTP_500 stays on step 4 with retry button, and PIN_ALREADY_SET calls onAlreadySet', async () => {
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
    await act(async () => {
      changeInput(confirmPinInput, confirmValue);
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain('4 / 4');
    const retryBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('다시 시도')
    )!;
    expect(retryBtn).toBeDefined();

    // Retry triggers PIN_ALREADY_SET -> refreshes & calls onAlreadySet
    await act(async () => {
      clickEl(retryBtn);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(claimSpy).toHaveBeenCalledTimes(2);
    expect(refreshSpy).toHaveBeenCalledWith({ force: true });
    await new Promise((r) => setTimeout(r, 260));
    expect(onAlreadySet).toHaveBeenCalledTimes(1);
  });

  it('clears firstPin when returning to step 3 after IDENTITY_MISMATCH so user can re-enter PIN', async () => {
    vi.spyOn(sheetsService, 'memberClaimPin').mockResolvedValueOnce({
      success: false,
      code: 'IDENTITY_MISMATCH',
      message: '이름 또는 전화번호가 일치하지 않습니다.',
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
    await act(async () => {
      changeInput(confirmPinInput, confirmValue);
      await Promise.resolve();
    });

    // Now on step 2 with IDENTITY_MISMATCH error; re-submit to return to step 3
    expect(getTextContent(mounted.container)).toContain('2 / 4');
    act(() => submitForm(collectByTag(mounted.container, 'form')[0]));

    const firstPinAfterRetry = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-setup-first-pin'
    )!;
    expect(firstPinAfterRetry).toBeDefined();
    expect(firstPinAfterRetry.value).toBe('');
  });

  it('R16-1: useSheetTransition guards double close and closes immediately under prefers-reduced-motion', () => {
    const onClose = vi.fn();
    const origMatchMedia = window.matchMedia;
    window.matchMedia = vi.fn().mockReturnValue({ matches: true }) as unknown as typeof window.matchMedia;

    const Harness = () => {
      const { phaseClass, requestClose } = useSheetTransition(onClose);
      return (
        <button type="button" data-phase={phaseClass} onClick={requestClose}>
          닫기
        </button>
      );
    };

    try {
      act(() => {
        mounted.root.render(<Harness />);
      });
      const btn = collectByTag(mounted.container, 'button')[0];
      act(() => {
        clickEl(btn);
        clickEl(btn);
      });
      expect(onClose).toHaveBeenCalledTimes(1);
    } finally {
      window.matchMedia = origMatchMedia;
    }
  });
});
