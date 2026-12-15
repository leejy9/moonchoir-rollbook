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
import { MemberSignupRequestForm } from './MemberSignupRequestForm';

describe('MemberSignupRequestForm (Plan 26d R4)', () => {
  let mounted: MountedTestRoot;
  const onBackToLogin = vi.fn();

  beforeEach(() => {
    vi.restoreAllMocks();
    mounted = mountMockDom();
  });

  afterEach(() => { mounted.cleanup(); });

  const render = () => {
    act(() => { mounted.root.render(<MemberSignupRequestForm onBackToLogin={onBackToLogin} />); });
  };

  const submitStepForm = async (id: string) => {
    const form = collectByTag(mounted.container, 'form').find((f) => f.getAttribute('id') === id)!;
    await act(async () => { submitForm(form); await Promise.resolve(); });
  };

  const advanceToStep2 = async () => {
    const checkbox = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'signup-privacy')!;
    await act(async () => { toggleCheckbox(checkbox, true); await Promise.resolve(); });
    await submitStepForm('signup-step1-form');
  };

  const advanceToStep3 = async () => {
    await advanceToStep2();
    const nameInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'signup-name')!;
    const phoneInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'signup-phone')!;
    act(() => { changeInput(nameInput, '박새봄'); changeInput(phoneInput, '01012345678'); });
    const partChip = collectByTag(mounted.container, 'button').find((b) => b.getAttribute('class')?.includes('auth-part-tile'))!;
    act(() => clickEl(partChip));
    await submitStepForm('signup-step2-form');
  };

  const advanceToStep4 = async () => {
    await advanceToStep3();
    const pinInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'signup-pin')!;
    act(() => changeInput(pinInput, '847291'));
    await submitStepForm('signup-step3-form');
  };

  it('step 1: consent required; no invite code field', () => {
    render();
    expect(getTextContent(mounted.container)).toContain('개인정보');
    expect(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'invite-code-input')).toBeUndefined();
    const btn = collectByTag(mounted.container, 'button').find((b) => getTextContent(b).includes('동의하고 계속'))!;
    expect(btn.disabled).toBe(true);
  });

  it('step 1→2: checking consent advances', async () => {
    render();
    await advanceToStep2();
    expect(getTextContent(mounted.container)).toContain('기본 정보');
  });

  it('step 2→3: name/phone/part required; advances to 비밀번호 step', async () => {
    render();
    await advanceToStep3();
    expect(getTextContent(mounted.container)).toContain('비밀번호 만들기');
  });

  it('step 3→4: 6-digit 비밀번호 advances to confirm', async () => {
    render();
    await advanceToStep4();
    expect(getTextContent(mounted.container)).toContain('비밀번호 확인');
  });

  it('step 4: 비밀번호 mismatch shows error, clears confirm, no server call', async () => {
    const signupSpy = vi.spyOn(sheetsService, 'memberRequestSignup');
    render();
    await advanceToStep4();
    const confirmInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'signup-pin-confirm')!;
    act(() => changeInput(confirmInput, '999999'));
    await submitStepForm('signup-step4-form');
    expect(getTextContent(mounted.container)).toContain('일치하지 않습니다');
    expect(confirmInput.value).toBe('');
    expect(signupSpy).not.toHaveBeenCalled();
  });

  it('step 4 success: shows completion screen', async () => {
    vi.spyOn(sheetsService, 'memberRequestSignup').mockResolvedValueOnce({
      success: true, message: '가입 신청이 접수되었습니다.',
    });
    render();
    await advanceToStep4();
    const confirmInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'signup-pin-confirm')!;
    act(() => changeInput(confirmInput, '847291'));
    await submitStepForm('signup-step4-form');
    expect(getTextContent(mounted.container)).toContain('가입 신청 완료');
    expect(getTextContent(mounted.container)).not.toContain('초대 코드');
  });

  it('server NAME_TAKEN routes back to step 2 with error', async () => {
    vi.spyOn(sheetsService, 'memberRequestSignup').mockResolvedValueOnce({
      success: false, code: 'NAME_TAKEN', message: '같은 이름의 단원이나 신청이 이미 있습니다.',
    });
    render();
    await advanceToStep4();
    const confirmInput = collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'signup-pin-confirm')!;
    act(() => changeInput(confirmInput, '847291'));
    await submitStepForm('signup-step4-form');
    expect(getTextContent(mounted.container)).toContain('같은 이름의 단원');
    expect(getTextContent(mounted.container)).toContain('이름 뒤에 구분');
    expect(collectByTag(mounted.container, 'input').find((i) => i.getAttribute('id') === 'signup-name')).toBeDefined();
  });

  it('no invite code on any step', () => {
    render();
    expect(getTextContent(mounted.container)).not.toContain('초대 코드');
  });
});
