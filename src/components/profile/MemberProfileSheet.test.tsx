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
  bindDeviceProfile,
  clearDeviceProfile,
  getBoundDeviceProfile,
  setMemberSessionToken,
} from '../../services/auth';
import { sheetsService } from '../../services/sheets';
import type { Member } from '../../types/rollbook';
import { MemberProfileSheet } from './MemberProfileSheet';

describe('MemberProfileSheet', () => {
  let mounted: MountedTestRoot;

  const baseMember: Member = {
    id: 'mem_1',
    name: '김단원',
    part: '소프라노',
    phone: '010-1234-5678',
    phoneLast4: '5678',
    role: 'MEMBER',
    status: 'ACTIVE',
    createdAt: '2026-01-01T00:00:00Z',
    joinedAt: '2026-01-15',
    gender: '여성',
    hasPin: false,
    pinMustReset: false,
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    clearDeviceProfile();
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
    clearDeviceProfile();
  });

  it('locks name, phone, gender, and joinedAt fields when member.hasPin is false', () => {
    act(() => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, hasPin: false }}
          onClose={vi.fn()}
          onProfileUpdated={vi.fn()}
        />
      );
    });

    const text = getTextContent(mounted.container);
    expect(text).toContain('보안을 위해 PIN을 먼저 설정해 주세요');

    const ids = [
      'profile-edit-name',
      'profile-edit-phone',
      'profile-edit-gender',
      'profile-edit-joined-at',
    ];
    for (const id of ids) {
      const input = collectByTag(mounted.container, 'input').find(
        (el) => el.getAttribute('id') === id
      );
      expect(input, `input #${id} should exist`).toBeTruthy();
      expect(input?.disabled).toBe(true);
    }

    const saveBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('변경사항 저장')
    );
    expect(saveBtn).toBeUndefined();
  });

  it('allows editing and saves profile with token refresh and member list reload when PIN is set and token exists', async () => {
    bindDeviceProfile('mem_1', '김단원', '소프라노', '5678');
    setMemberSessionToken('tok_valid_session_abc');

    const updateSpy = vi.spyOn(sheetsService, 'memberUpdateProfile').mockResolvedValue({
      success: true,
      token: 'tok_rotated_xyz',
      member: {
        id: 'mem_1',
        name: '김새이름',
        part: '소프라노',
        phoneLast4: '9999',
        gender: '여성',
        joinedAt: '2025-09-01',
        memberStatus: '정단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-13 16:00:00',
      },
    });
    const refreshSpy = vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    const getMembersSpy = vi.spyOn(sheetsService, 'getMembers').mockReturnValue([]);
    const onProfileUpdated = vi.fn();

    act(() => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, hasPin: true }}
          onClose={vi.fn()}
          onProfileUpdated={onProfileUpdated}
        />
      );
    });

    const findInput = (id: string) =>
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === id)!;

    expect(findInput('profile-edit-name').disabled).toBe(false);
    expect(findInput('profile-edit-phone').disabled).toBe(false);
    expect(findInput('profile-edit-gender').disabled).toBe(false);
    expect(findInput('profile-edit-joined-at').disabled).toBe(false);

    act(() => {
      changeInput(findInput('profile-edit-name'), '김새이름');
      changeInput(findInput('profile-edit-phone'), '01022229999');
      changeInput(findInput('profile-edit-joined-at'), '2025-09-01');
    });

    const form = collectByTag(mounted.container, 'form')[0];
    await act(async () => {
      submitForm(form);
      await Promise.resolve();
    });

    expect(updateSpy).toHaveBeenCalledWith({
      memberToken: 'tok_valid_session_abc',
      name: '김새이름',
      phone: '010-2222-9999',
      gender: '여성',
      joinedAt: '2025-09-01',
    });
    expect(refreshSpy).toHaveBeenCalledWith({ force: true });
    expect(getMembersSpy).toHaveBeenCalledWith(true);
    expect(onProfileUpdated).toHaveBeenCalledTimes(1);
    expect(getBoundDeviceProfile()?.name).toBe('김새이름');
    expect(getBoundDeviceProfile()?.phoneLast4).toBe('9999');
    expect(getBoundDeviceProfile()?.sessionToken).toBe('tok_rotated_xyz');
  });

  it('R1-6: starts with blank phone when snapshot masks phone and omits phone key when untouched', async () => {
    bindDeviceProfile('mem_1', '김단원', '소프라노', '5678');
    setMemberSessionToken('tok_valid_session_abc');

    const updateSpy = vi.spyOn(sheetsService, 'memberUpdateProfile').mockResolvedValue({
      success: true,
      member: {
        id: 'mem_1',
        name: '김단원',
        part: '소프라노',
        phoneLast4: '5678',
        gender: '여성',
        joinedAt: '2025-03-01',
        memberStatus: '정단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-13 16:00:00',
      },
    });
    vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    vi.spyOn(sheetsService, 'getMembers').mockReturnValue([]);

    act(() => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, phone: '', hasPin: true }}
          onClose={vi.fn()}
          onProfileUpdated={vi.fn()}
        />
      );
    });

    const phoneInput = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'profile-edit-phone'
    )!;
    expect(phoneInput.value).toBe('');

    const form = collectByTag(mounted.container, 'form')[0];
    await act(async () => {
      submitForm(form);
      await Promise.resolve();
    });

    expect(updateSpy).toHaveBeenCalledTimes(1);
    const sentPayload = updateSpy.mock.calls[0][0] as unknown as Record<string, unknown>;
    expect('phone' in sentPayload).toBe(false);
  });

  it('R19-1: opens PinSetupSheet when PIN unset, and shows name+PIN login without phone when PIN set without token', () => {
    const onClose = vi.fn();
    const onOpenPinSetup = vi.fn();

    act(() => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, phone: '', hasPin: false }}
          onClose={onClose}
          onProfileUpdated={vi.fn()}
          onOpenPinSetup={onOpenPinSetup}
        />
      );
    });

    const claimPhoneInput = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'claim-pin-phone'
    );
    expect(claimPhoneInput).toBeUndefined();

    const makePinBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('PIN 만들기')
    );
    expect(makePinBtn).toBeDefined();
    act(() => clickEl(makePinBtn!));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenPinSetup).toHaveBeenCalledTimes(1);

    // PIN은 설정돼 있지만 세션 토큰이 없을 때 embedded MemberPinLoginForm은 이름 고정·전화번호 칸 없음
    act(() => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, phone: '', hasPin: true }}
          onClose={vi.fn()}
          onProfileUpdated={vi.fn()}
        />
      );
    });

    const loginNameInput = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'pin-login-name'
    )!;
    expect(loginNameInput).toBeDefined();
    expect(loginNameInput.value).toBe('김단원');
    expect(loginNameInput.readOnly).toBe(true);

    const loginPhoneInput = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'pin-login-phone'
    );
    expect(loginPhoneInput).toBeUndefined();
  });
});
