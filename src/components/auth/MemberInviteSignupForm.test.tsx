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
import { clearDeviceProfile, getBoundDeviceProfile } from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import { MemberInviteSignupForm } from './MemberInviteSignupForm';

describe('MemberInviteSignupForm', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    vi.restoreAllMocks();
    clearDeviceProfile();
    vi.spyOn(sheetsService, 'getParts').mockReturnValue(['소프라노', '알토', '테너', '베이스']);
    vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    vi.spyOn(sheetsService, 'getMembers').mockReturnValue([]);
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
    clearDeviceProfile();
  });

  function fillSteps1And2() {
    // Step 1: invite code
    const codeInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'invite-code-input'
    )!;
    act(() => changeInput(codeInput, 'k7m3p9q2'));
    const form1 = collectByTag(mounted.container, 'form')[0];
    act(() => submitForm(form1));

    // Step 2: name, phone, part, PIN x2
    const nameInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'invite-name'
    )!;
    const phoneInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'invite-phone'
    )!;
    act(() => {
      changeInput(nameInput, '박새봄');
      changeInput(phoneInput, '01098765432');
    });

    // Click 6 digits for first PIN
    for (const d of ['4', '8', '2', '9', '1', '0']) {
      const btn = collectByTag(mounted.container, 'button').find(
        (b) => b.getAttribute('aria-label') === `숫자 ${d}`
      )!;
      act(() => clickEl(btn));
    }
    // Confirm 6 digits
    for (const d of ['4', '8', '2', '9', '1', '0']) {
      const btn = collectByTag(mounted.container, 'button').find(
        (b) => b.getAttribute('aria-label') === `숫자 ${d}`
      )!;
      act(() => clickEl(btn));
    }

    const form2 = collectByTag(mounted.container, 'form')[0];
    act(() => submitForm(form2));
  }

  it('progresses through 3 steps, disables submit until privacy consent is checked, and completes signup', async () => {
    const signupSpy = vi.spyOn(sheetsService, 'memberSignupWithInvite').mockResolvedValue({
      success: true,
      token: 'tok_new_member_123456',
      member: {
        id: 'mem_new_1',
        name: '박새봄',
        part: '소프라노',
        phoneLast4: '5432',
        gender: '',
        joinedAt: '2026-12-13',
        memberStatus: '준단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-13 16:00:00',
      },
    });
    const onSuccess = vi.fn();

    act(() => {
      mounted.root.render(<MemberInviteSignupForm onSuccess={onSuccess} />);
    });

    fillSteps1And2();

    // Step 3: submit button must be disabled before privacy checkbox is checked
    const submitBtnBefore = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('가입 완료')
    )!;
    expect(submitBtnBefore.disabled).toBe(true);

    const checkbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'invite-privacy-consent'
    )!;
    act(() => toggleCheckbox(checkbox, true));

    const submitBtnAfter = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('가입 완료')
    )!;
    expect(submitBtnAfter.disabled).toBe(false);

    const form3 = collectByTag(mounted.container, 'form')[0];
    await act(async () => {
      submitForm(form3);
      await Promise.resolve();
    });

    expect(signupSpy).toHaveBeenCalledWith({
      inviteCode: 'K7M3P9Q2',
      name: '박새봄',
      phone: '010-9876-5432',
      part: '소프라노',
      pin: '482910',
      privacyAgreed: true,
    });
    expect(onSuccess).toHaveBeenCalledTimes(1);
    expect(getBoundDeviceProfile()?.sessionToken).toBe('tok_new_member_123456');
  });

  it('displays ALREADY_MEMBER notice and offers switch-to-claim button', async () => {
    vi.spyOn(sheetsService, 'memberSignupWithInvite').mockResolvedValue({
      success: false,
      code: 'ALREADY_MEMBER',
      message: '이미 등록된 단원입니다. PIN 설정으로 이동해 주세요.',
    });
    const onSwitchToClaim = vi.fn();

    act(() => {
      mounted.root.render(
        <MemberInviteSignupForm onSuccess={vi.fn()} onSwitchToClaim={onSwitchToClaim} />
      );
    });

    fillSteps1And2();

    const checkbox = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'invite-privacy-consent'
    )!;
    act(() => toggleCheckbox(checkbox, true));

    const form3 = collectByTag(mounted.container, 'form')[0];
    await act(async () => {
      submitForm(form3);
      await Promise.resolve();
    });

    const fullText = getTextContent(mounted.container);
    expect(fullText).toContain('이미 등록된 단원입니다');

    const switchBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('기존 단원 PIN 만들기로 이동')
    );
    expect(switchBtn).toBeTruthy();
    act(() => clickEl(switchBtn!));
    expect(onSwitchToClaim).toHaveBeenCalledWith({
      name: '박새봄',
      phone: '010-9876-5432',
    });
  });
});
