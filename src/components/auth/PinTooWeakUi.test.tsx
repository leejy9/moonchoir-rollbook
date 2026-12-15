import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { MemberClaimPinForm } from './MemberClaimPinForm';
import { MemberInviteSignupForm } from './MemberInviteSignupForm';
import { MemberProfileSheet } from '../profile/MemberProfileSheet';
import { sheetsService } from '../../services/sheets';
import { bindDeviceProfile, clearDeviceProfile, setMemberSessionToken } from '../../services/auth';
import type { Member } from '../../types/rollbook';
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

const baseMember: Member = {
  id: 'mem_1',
  name: '김단원',
  part: '소프라노',
  phoneLast4: '5678',
  phone: '',
  role: 'MEMBER',
  status: 'ACTIVE',
  joinedAt: '2025-03-01',
  memberStatus: '정단원',
  gender: '여성',
  hasPin: true,
  pinMustReset: false,
  createdAt: '2025-03-01T00:00:00+09:00',
};

describe('Plan 26b T4 (R3-5) — PIN_TOO_WEAK UI handling', () => {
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

  it('MemberClaimPinForm shows server message and resets 비밀번호 step to FIRST on PIN_TOO_WEAK', async () => {
    vi.spyOn(sheetsService, 'memberClaimPin').mockResolvedValue({
      success: false,
      code: 'PIN_TOO_WEAK',
      message: '전화번호 뒷자리가 들어간 비밀번호는 사용할 수 없습니다.',
    });

    act(() => {
      mounted.root.render(<MemberClaimPinForm onSuccess={vi.fn()} />);
    });

    const findInput = (id: string) =>
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === id)!;

    act(() => {
      changeInput(findInput('claim-pin-name'), '김영희');
      changeInput(findInput('claim-pin-phone'), '01022222222');
      changeInput(findInput('claim-pin-first'), '222219');
    });
    act(() => {
      changeInput(findInput('claim-pin-confirm'), '222219');
      toggleCheckbox(findInput('claim-privacy-consent'), true);
    });

    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain(
      '전화번호 뒷자리가 들어간 비밀번호는 사용할 수 없습니다.'
    );
    const firstInputAfter = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'claim-pin-first'
    );
    expect(firstInputAfter).toBeDefined();
    expect(firstInputAfter?.value).toBe('');
  });

  it('MemberInviteSignupForm falls back to default prompt when message is empty and resets to step 2', async () => {
    vi.spyOn(sheetsService, 'memberSignupWithInvite').mockResolvedValue({
      success: false,
      code: 'PIN_TOO_WEAK',
      message: '',
    });

    act(() => {
      mounted.root.render(
        <MemberInviteSignupForm onSuccess={vi.fn()} />
      );
    });

    const findInput = (id: string) =>
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === id)!;

    // Step 1 -> Step 2
    act(() => {
      changeInput(findInput('invite-code-input'), 'K7M3P9Q2');
    });
    act(() => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
    });

    // Step 2 -> Step 3
    act(() => {
      changeInput(findInput('invite-name'), '박새봄');
      changeInput(findInput('invite-phone'), '01098765432');
      changeInput(findInput('invite-pin-first'), '123456');
    });
    act(() => {
      changeInput(findInput('invite-pin-confirm'), '123456');
    });
    act(() => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
    });

    // Step 3 submit
    act(() => {
      toggleCheckbox(findInput('invite-privacy-consent'), true);
    });
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain('PIN을 다시 입력해 주세요.');
    const pinFirstAfter = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'invite-pin-first'
    );
    expect(pinFirstAfter).toBeDefined();
    expect(pinFirstAfter?.value).toBe('');
  });

  it('MemberProfileSheet shows server message and clears newPin on PIN_TOO_WEAK via PinChangeWizard', async () => {
    bindDeviceProfile('mem_1', '김단원', '소프라노', '5678');
    setMemberSessionToken('tok_valid_session_abc');

    vi.spyOn(sheetsService, 'memberSessionCheck').mockResolvedValue({
      success: true,
      valid: true,
    });
    vi.spyOn(sheetsService, 'memberUpdateProfile').mockResolvedValue({
      success: false,
      code: 'PIN_TOO_WEAK',
      message: '너무 쉬운 비밀번호는 사용할 수 없습니다. 다른 번호를 입력해 주세요.',
    });

    act(() => {
      mounted.root.render(
        <MemberProfileSheet
          member={baseMember}
          onClose={vi.fn()}
          onProfileUpdated={vi.fn()}
        />
      );
    });

    // 개인정보 관리하기는 비밀번호 확인 화면을 먼저 통과해야 한다
    vi.spyOn(sheetsService, 'memberLogin').mockResolvedValue({
      success: true,
      token: 'tok_valid_session_abc',
      member: {
        id: 'mem_1',
        name: '김단원',
        part: '소프라노',
        phoneLast4: '5678',
        gender: '',
        joinedAt: '2026-01-15',
        memberStatus: '정단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '',
      },
    });
    vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    act(() => {
      changeInput(
        collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === 'profile-gate-pin')!,
        '847291'
      );
    });
    await act(async () => {
      submitForm(
        collectByTag(mounted.container, 'form').find((f) => f.getAttribute('id') === 'profile-gate-form')!
      );
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });

    const toggleBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('비밀번호 변경')
    )!;
    act(() => {
      clickEl(toggleBtn);
    });

    const findInput = (id: string) =>
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === id)!;

    act(() => {
      changeInput(findInput('pin-change-current'), '135790');
    });
    act(() => {
      submitForm(collectByTag(mounted.container, 'form').find((f) => f.getAttribute('id') === 'pin-change-step1-form')!);
    });
    act(() => {
      changeInput(findInput('pin-change-new'), '123456');
    });
    act(() => {
      submitForm(collectByTag(mounted.container, 'form').find((f) => f.getAttribute('id') === 'pin-change-step2-form')!);
    });
    act(() => {
      changeInput(findInput('pin-change-confirm'), '123456');
    });
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form').find((f) => f.getAttribute('id') === 'pin-change-step3-form')!);
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain(
      '너무 쉬운 비밀번호는 사용할 수 없습니다. 다른 번호를 입력해 주세요.'
    );
    expect(getTextContent(mounted.container)).toContain('2 / 3');
    expect(findInput('pin-change-new').value).toBe('');
  });
});
