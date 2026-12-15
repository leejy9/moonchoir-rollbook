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

describe('MemberProfileSheet (Plan 26c T4 / R14, R16, R19)', () => {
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

  // 비밀번호가 있는 단원은 개인정보 관리하기를 열면 비밀번호 확인 화면이 먼저 나온다.
  const passGate = async (token = 'tok_valid_session_abc') => {
    vi.spyOn(sheetsService, 'memberLogin').mockResolvedValue({
      success: true,
      token,
      member: {
        id: 'mem_1',
        name: '김단원',
        part: '소프라노',
        phoneLast4: '5678',
        gender: '여성',
        joinedAt: '2026-01-15',
        memberStatus: '정단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-13 10:00:00',
      },
    });
    vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    const gateInput = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'profile-gate-pin'
    )!;
    expect(gateInput).toBeDefined();
    act(() => changeInput(gateInput, '847291'));
    await act(async () => {
      submitForm(
        collectByTag(mounted.container, 'form').find((f) => f.getAttribute('id') === 'profile-gate-form')!
      );
      for (let i = 0; i < 8; i += 1) await Promise.resolve();
    });
  };

  it('locks name, phone, gender toggle, and joinedAt fields when member.hasPin is false', () => {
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
    expect(text).toContain('보안을 위해 비밀번호를 먼저 설정해 주세요');

    for (const id of ['profile-edit-name', 'profile-edit-phone', 'profile-edit-joined-at']) {
      const input = collectByTag(mounted.container, 'input').find(
        (el) => el.getAttribute('id') === id
      );
      expect(input, `input #${id} should exist`).toBeTruthy();
      expect(input?.disabled).toBe(true);
    }

    const genderBtns = collectByTag(mounted.container, 'button').filter((b) =>
      ['남자', '여자'].includes(getTextContent(b).trim())
    );
    expect(genderBtns).toHaveLength(2);
    expect(genderBtns.every((b) => b.disabled)).toBe(true);

    const saveBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '저장'
    );
    expect(saveBtn).toBeUndefined();
  });

  it('R14-1 & R14-3: loads phone via memberSessionCheck without persisting to storage/members, and sends only changed fields (omitting untouched gender)', async () => {
    bindDeviceProfile('mem_1', '김단원', '소프라노', '5678');
    setMemberSessionToken('tok_valid_session_abc');

    vi.spyOn(sheetsService, 'memberSessionCheck').mockResolvedValue({
      success: true,
      valid: true,
      member: {
        id: 'mem_1',
        name: '김단원',
        part: '소프라노',
        phone: '010-5555-1111',
        phoneLast4: '1111',
        gender: '여성',
        joinedAt: '2026-01-15',
        memberStatus: '정단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-13 16:00:00',
      },
    });
    const updateSpy = vi.spyOn(sheetsService, 'memberUpdateProfile').mockResolvedValue({
      success: true,
      token: 'tok_rotated_xyz',
      member: {
        id: 'mem_1',
        name: '김새이름',
        part: '소프라노',
        phoneLast4: '1111',
        gender: '여성',
        joinedAt: '2026-01-15',
        memberStatus: '정단원',
        hasPin: true,
        pinMustReset: false,
        privacyAgreedAt: '2026-12-13 16:00:00',
      },
    });
    const refreshSpy = vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    const getMembersSpy = vi.spyOn(sheetsService, 'getMembers').mockReturnValue([]);
    const onProfileUpdated = vi.fn();

    await act(async () => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, phone: '', hasPin: true }}
          onClose={vi.fn()}
          onProfileUpdated={onProfileUpdated}
        />
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    await passGate();

    const findInput = (id: string) =>
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === id)!;

    // R14-1: phone filled from memberSessionCheck, NOT saved to localStorage
    expect(findInput('profile-edit-phone').value).toBe('010-5555-1111');
    expect(JSON.stringify(getBoundDeviceProfile())).not.toContain('010-5555-1111');

    // Change only name -> R14-3: payload must contain ONLY { memberToken, name } (no gender, no phone, no joinedAt)
    act(() => {
      changeInput(findInput('profile-edit-name'), '김새이름');
    });

    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(updateSpy).toHaveBeenCalledWith({
      memberToken: 'tok_valid_session_abc',
      name: '김새이름',
    });
    const sent = updateSpy.mock.calls[0][0] as unknown as Record<string, unknown>;
    expect('gender' in sent).toBe(false);
    expect('phone' in sent).toBe(false);
    expect('joinedAt' in sent).toBe(false);
    expect(refreshSpy).toHaveBeenCalledWith({ force: true });
    expect(getMembersSpy).toHaveBeenCalledWith(true);
    // 비밀번호 확인 통과 1회 + 저장 1회
    expect(onProfileUpdated).toHaveBeenCalledTimes(2);
    expect(getBoundDeviceProfile()?.sessionToken).toBe('tok_rotated_xyz');
  });

  it('R14-2: shows loading and error hints for phone fetch and never sends blank phone on save', async () => {
    bindDeviceProfile('mem_1', '김단원', '소프라노', '5678');
    setMemberSessionToken('tok_valid_session_abc');

    let resolveCheck!: (val: { success: boolean; valid: boolean }) => void;
    vi.spyOn(sheetsService, 'memberSessionCheck').mockImplementation(
      () => new Promise((r) => { resolveCheck = r; })
    );
    const updateSpy = vi.spyOn(sheetsService, 'memberUpdateProfile').mockResolvedValue({
      success: true,
      member: {
        id: 'mem_1',
        name: '김수정',
        part: '소프라노',
        phoneLast4: '5678',
        gender: '여성',
        joinedAt: '2026-01-15',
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
    await passGate();

    const phoneInput = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'profile-edit-phone'
    )!;
    expect(phoneInput.getAttribute('placeholder')).toBe('불러오는 중…');

    await act(async () => {
      resolveCheck({ success: false, valid: false });
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain('연락처를 불러오지 못했습니다.');

    // Save name change while phone fetch failed -> phone key must NOT be sent
    const nameInput = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'profile-edit-name'
    )!;
    act(() => changeInput(nameInput, '김수정'));
    await act(async () => {
      submitForm(collectByTag(mounted.container, 'form')[0]);
      await Promise.resolve();
    });

    expect(updateSpy).toHaveBeenCalledWith({
      memberToken: 'tok_valid_session_abc',
      name: '김수정',
    });
  });

  it('R19-1: 비밀번호가 없으면 만들기 안내, 있으면 비밀번호 확인 화면이 먼저 나온다', () => {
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

    const makePinBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('비밀번호 만들기')
    )!;
    expect(makePinBtn).toBeDefined();
    act(() => clickEl(makePinBtn));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenPinSetup).toHaveBeenCalledTimes(1);

    // 비밀번호가 있는 단원은 수정 화면 전에 비밀번호 확인 화면이 먼저 나온다(전화번호 칸 없음)
    act(() => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, phone: '', hasPin: true }}
          onClose={vi.fn()}
          onProfileUpdated={vi.fn()}
        />
      );
    });

    expect(getTextContent(mounted.container)).toContain('비밀번호 확인');
    expect(
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === 'profile-gate-pin')
    ).toBeDefined();
    expect(
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === 'profile-edit-name')
    ).toBeUndefined();
    expect(
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === 'pin-login-phone')
    ).toBeUndefined();
  });

  it('비밀번호 확인에 실패하면 수정 화면으로 넘어가지 않고 오류를 보여 준다', async () => {
    vi.spyOn(sheetsService, 'memberLogin').mockResolvedValue({
      success: false,
      code: 'INVALID_CREDENTIALS',
      message: '이름 또는 비밀번호가 일치하지 않습니다.',
    });
    act(() => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, phone: '', hasPin: true }}
          onClose={vi.fn()}
          onProfileUpdated={vi.fn()}
        />
      );
    });
    act(() =>
      changeInput(
        collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === 'profile-gate-pin')!,
        '111222'
      )
    );
    await act(async () => {
      submitForm(
        collectByTag(mounted.container, 'form').find((f) => f.getAttribute('id') === 'profile-gate-form')!
      );
      for (let i = 0; i < 4; i += 1) await Promise.resolve();
    });
    expect(getTextContent(mounted.container)).toContain('비밀번호가 일치하지 않습니다');
    expect(
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === 'profile-edit-name')
    ).toBeUndefined();
  });

  it('R7: overlays PinChangeWizard above MemberProfileSheet and preserves sheet state when closed', async () => {
    bindDeviceProfile('mem_1', '김단원', '소프라노', '5678');
    setMemberSessionToken('tok_valid_session_abc');
    vi.spyOn(sheetsService, 'memberSessionCheck').mockResolvedValue({
      success: true,
      valid: true,
    });

    await act(async () => {
      mounted.root.render(
        <MemberProfileSheet
          member={{ ...baseMember, hasPin: true }}
          onClose={vi.fn()}
          onProfileUpdated={vi.fn()}
        />
      );
      await Promise.resolve();
    });
    await passGate();

    const nameInput = collectByTag(mounted.container, 'input').find(
      (el) => el.getAttribute('id') === 'profile-edit-name'
    )!;
    act(() => changeInput(nameInput, '김편집중'));

    const openWizardBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '비밀번호 변경'
    )!;
    act(() => clickEl(openWizardBtn));

    // PinChangeWizard overlays while sheet input remains mounted underneath
    expect(getTextContent(mounted.container)).toContain('현재 비밀번호');
    expect(getTextContent(mounted.container)).toContain('1 / 3');
    expect(
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === 'profile-edit-name')?.value
    ).toBe('김편집중');

    // Back closes PinChangeWizard and preserves sheet edits
    const backBtn = collectByTag(mounted.container, 'button').find(
      (b) => b.getAttribute('aria-label') === '뒤로'
    )!;
    act(() => clickEl(backBtn));
    expect(getTextContent(mounted.container)).not.toContain('현재 비밀번호');
    expect(
      collectByTag(mounted.container, 'input').find((el) => el.getAttribute('id') === 'profile-edit-name')?.value
    ).toBe('김편집중');
  });
});
