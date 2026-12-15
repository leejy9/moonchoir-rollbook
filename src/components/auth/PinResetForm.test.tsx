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
import { sheetsService } from '../../services/sheets';
import { PinResetForm } from './PinResetForm';

describe('PinResetForm (Plan 26d R5)', () => {
  let mounted: MountedTestRoot;
  const onSuccess = vi.fn();
  const onBackToLogin = vi.fn();

  beforeEach(() => {
    vi.restoreAllMocks();
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  const render = (initialName = '') => {
    act(() => {
      mounted.root.render(
        <PinResetForm onSuccess={onSuccess} onBackToLogin={onBackToLogin} initialName={initialName} />
      );
    });
  };

  const advanceToStep2 = async () => {
    const checkbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'reset-privacy'
    )!;
    act(() => toggleCheckbox(checkbox, true));
    const form = collectByTag(mounted.container, 'form').find(
      (f) => f.getAttribute('id') === 'reset-step1-form'
    )!;
    await act(async () => { submitForm(form); await Promise.resolve(); });
  };

  it('starts at step 1 (consent); 동의하고 계속 disabled without check', () => {
    render();
    expect(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-privacy')).toBeDefined();
    const btn = collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('동의하고 계속'))!;
    expect(btn.disabled).toBe(true);
  });

  it('PIN_RESET_REQUIRED: initialName pre-fills name on step 2', async () => {
    render('홍길동');
    await advanceToStep2();
    const nameInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'pin-reset-name'
    )!;
    expect(nameInput.value).toBe('홍길동');
  });

  it('request flow: step1→2→request→3(receipt)→4(code)', async () => {
    vi.spyOn(sheetsService, 'memberRequestPinReset').mockResolvedValueOnce({
      success: true, message: '요청이 접수되었습니다.',
    });
    render();
    await advanceToStep2();

    const nameInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-name')!;
    const phoneInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-phone')!;
    act(() => { changeInput(nameInput, '박소프'); changeInput(phoneInput, '01012345678'); });

    const requestBtn = collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('재설정 요청하기'))!;
    await act(async () => { clickEl(requestBtn); await Promise.resolve(); });

    // Step 3: receipt notice
    expect(getTextContent(mounted.container)).toContain('요청이 전달되었습니다');

    // Go to step 4
    const codeBtn = collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('코드 입력하러 가기'))!;
    act(() => clickEl(codeBtn));
    expect(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-claim-code')).toBeDefined();
  });

  it('"이미 코드를 받았어요" skips step 3', async () => {
    render();
    await advanceToStep2();
    const nameInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-name')!;
    const phoneInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-phone')!;
    act(() => { changeInput(nameInput, '박소프'); changeInput(phoneInput, '01012345678'); });
    const skipBtn = collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('이미 코드를 받았어요'))!;
    act(() => clickEl(skipBtn));
    expect(getTextContent(mounted.container)).not.toContain('요청이 전달되었습니다');
    expect(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-claim-code')).toBeDefined();
  });

  it('IDENTITY_MISMATCH routes back to step 2', async () => {
    vi.spyOn(sheetsService, 'memberClaimPin').mockResolvedValueOnce({
      success: false, code: 'IDENTITY_MISMATCH', message: '이름 또는 전화번호가 맞지 않습니다.',
    });
    render();
    await advanceToStep2();
    const nameInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-name')!;
    const phoneInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-phone')!;
    act(() => { changeInput(nameInput, '박소프'); changeInput(phoneInput, '01012345678'); });
    const skipBtn = collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('이미 코드를 받았어요'))!;
    act(() => clickEl(skipBtn));
    // Enter code
    const codeInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-claim-code')!;
    act(() => changeInput(codeInput, '123456'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });
    // Enter new PIN
    const pinInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-new-pin')!;
    act(() => changeInput(pinInput, '847291'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });
    // Enter confirm PIN
    const confirmInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-confirm-pin')!;
    act(() => changeInput(confirmInput, '847291'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });

    // Should be back at step 2
    expect(getTextContent(mounted.container)).toContain('이름 또는 전화번호가 맞지 않습니다');
    expect(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-name')).toBeDefined();
  });

  it('CLAIM_CODE_INVALID routes back to step 4', async () => {
    vi.spyOn(sheetsService, 'memberClaimPin').mockResolvedValueOnce({
      success: false, code: 'CLAIM_CODE_INVALID', message: '코드가 올바르지 않습니다.',
    });
    render();
    await advanceToStep2();
    const nameInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-name')!;
    const phoneInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-phone')!;
    act(() => { changeInput(nameInput, '박소프'); changeInput(phoneInput, '01012345678'); });
    act(() => clickEl(collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('이미 코드를 받았어요'))!));
    act(() => changeInput(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-claim-code')!, '123456'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });
    act(() => changeInput(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-new-pin')!, '847291'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });
    act(() => changeInput(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-confirm-pin')!, '847291'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });

    // Back at step 4
    expect(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-claim-code')).toBeDefined();
    // 서버 메시지가 보여야 하고(조용히 돌아가면 사용자가 이유를 모른다), 틀린 코드는 비워진다
    expect(getTextContent(mounted.container)).toContain('코드가 올바르지 않습니다.');
    expect(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-claim-code')!.value).toBe('');
  });

  it('PIN_TOO_WEAK routes back to step 5 and shows the server message', async () => {
    vi.spyOn(sheetsService, 'memberClaimPin').mockResolvedValueOnce({
      success: false, code: 'PIN_TOO_WEAK', message: '너무 쉬운 PIN은 사용할 수 없습니다.',
    });
    render();
    await advanceToStep2();
    const nameInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-name')!;
    const phoneInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'pin-reset-phone')!;
    act(() => { changeInput(nameInput, '박소프'); changeInput(phoneInput, '01012345678'); });
    act(() => clickEl(collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('이미 코드를 받았어요'))!));
    act(() => changeInput(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-claim-code')!, '123456'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });
    act(() => changeInput(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-new-pin')!, '123456'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });
    act(() => changeInput(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-confirm-pin')!, '123456'));
    await act(async () => { submitForm(collectByTag(mounted.container, 'form')[0]); await Promise.resolve(); });

    expect(getTextContent(mounted.container)).toContain('너무 쉬운 PIN은 사용할 수 없습니다.');
    const newPin = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'reset-new-pin');
    expect(newPin).toBeDefined();
    expect(newPin!.value).toBe('');
  });
});
