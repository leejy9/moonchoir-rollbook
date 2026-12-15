import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  bindDeviceProfile,
  clearDeviceProfile,
  getMemberSessionToken,
  setMemberSessionToken,
} from '../auth';
import { SupabaseBackend } from './supabaseBackend';
import { MEMBER_AUTH_REQUIRED_EVENT } from './memberAuthGate';
import { mergeAdminPrivateFields, stripAdminPrivateFields } from '../adminMembersPrivate';
import { clearAllAdminTokens } from '../adminSession';
import type { Member } from '../../types/rollbook';

const TOKEN = 'm'.repeat(64);

function bodyOf(fetchSpy: ReturnType<typeof vi.spyOn>): { p_payload: Record<string, unknown> } {
  const init = fetchSpy.mock.calls[0][1] as RequestInit;
  return JSON.parse(String(init.body)) as { p_payload: Record<string, unknown> };
}

describe('member write auth (Plan 26 Phase 3)', () => {
  const backend = new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'k' });

  beforeEach(() => {
    vi.restoreAllMocks();
    vi.stubGlobal('window', new EventTarget());
    clearAllAdminTokens();
    clearDeviceProfile();
    bindDeviceProfile('mem_1', '김단원', '테너', '1234', 'dev_1');
    setMemberSessionToken(TOKEN);
  });

  afterEach(() => {
    clearDeviceProfile();
    vi.unstubAllGlobals();
  });

  it('sends memberToken with every member write action', async () => {
    const actions = [
      'SUBMIT_RSVP',
      'CANCEL_RSVP',
      'ADD_COMMENT',
      'EDIT_COMMENT',
      'DELETE_COMMENT',
      'ADD_REACTION',
      'MARK_SEEN',
      'GET_SEEN_STATE',
      'LOG_LISTEN_SESSION',
      'RECORD_ATTENDANCE',
      'SUBMIT_CHECKIN',
    ];
    for (const action of actions) {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
      await backend.callAction(action, { memberId: 'mem_1', scheduleId: 's1' });
      const body = bodyOf(fetchSpy);
      expect(body.p_payload.memberToken, action).toBe(TOKEN);
      expect(body.p_payload.memberId, action).toBe('mem_1');
      fetchSpy.mockRestore();
    }
  });

  it('does not attach memberToken to non-member actions or when no session exists', async () => {
    let fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    await backend.callAction('UPDATE_MEMBER', { id: 'mem_1', name: '변경' });
    expect(bodyOf(fetchSpy).p_payload).not.toHaveProperty('memberToken');
    fetchSpy.mockRestore();

    setMemberSessionToken(null);
    expect(getMemberSessionToken()).toBeNull();
    fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true }), { status: 200 }));
    const result = await backend.callAction('SUBMIT_RSVP', { memberId: 'mem_1' });
    expect(bodyOf(fetchSpy).p_payload).not.toHaveProperty('memberToken');
    // 스위치 off: 토큰 없이도 서버가 성공을 돌려주면 그대로 성공이고, 로그인 이벤트는 없다.
    expect(result.success).toBe(true);
  });

  it('clears the session token and dispatches an event on MEMBER_AUTH_REQUIRED', async () => {
    const listener = vi.fn();
    window.addEventListener(MEMBER_AUTH_REQUIRED_EVENT, listener);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({ success: false, code: 'MEMBER_AUTH_REQUIRED', message: '다시 로그인해 주세요.' }),
        { status: 200 }
      )
    );

    const result = await backend.callAction('SUBMIT_RSVP', { memberId: 'mem_1' });
    window.removeEventListener(MEMBER_AUTH_REQUIRED_EVENT, listener);

    expect(result.success).toBe(false);
    expect(result.code).toBe('MEMBER_AUTH_REQUIRED');
    expect(getMemberSessionToken()).toBeNull();
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('keeps the session and shows the server message on MEMBER_AUTH_ENFORCED', async () => {
    const listener = vi.fn();
    window.addEventListener(MEMBER_AUTH_REQUIRED_EVENT, listener);
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          success: false,
          code: 'MEMBER_AUTH_ENFORCED',
          message: 'PIN 로그인 또는 초대 코드 가입을 이용해 주세요.',
        }),
        { status: 200 }
      )
    );

    const result = await backend.callAction('BIND_EXISTING_MEMBER', { memberId: 'mem_1' });
    window.removeEventListener(MEMBER_AUTH_REQUIRED_EVENT, listener);

    expect(result.success).toBe(false);
    expect(result.code).toBe('MEMBER_AUTH_ENFORCED');
    expect(result.message).toBe('PIN 로그인 또는 초대 코드 가입을 이용해 주세요.');
    expect(getMemberSessionToken()).toBe(TOKEN);
    expect(listener).not.toHaveBeenCalled();
  });

  it('maps GET_ADMIN_MEMBERS_PRIVATE to fn_admin_get_members_private', async () => {
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response(JSON.stringify({ success: true, data: [] }), { status: 200 }));
    await backend.callAction('GET_ADMIN_MEMBERS_PRIVATE', {});
    expect(fetchSpy.mock.calls[0][0]).toBe(
      'https://test.supabase.co/rest/v1/rpc/fn_admin_get_members_private'
    );
  });
});

describe('mergeAdminPrivateFields', () => {
  const base = (over: Partial<Member>): Member => ({
    id: 'a',
    name: 'A',
    part: '테너',
    phoneLast4: '1111',
    phone: '',
    role: 'MEMBER',
    status: 'ACTIVE',
    joinedAt: '2025-01-01',
    memberStatus: '정단원',
    createdAt: '2025-01-01',
    ...over,
  } as Member);

  it('restores phone and boundDeviceId from the private list without touching other fields', () => {
    const publicMembers = [base({ id: 'a', name: '공개이름' }), base({ id: 'b', phone: '' })];
    const privateMembers = [
      base({ id: 'a', name: '다른이름', phone: '010-1111-1111', boundDeviceId: 'dev_a' }),
    ];
    const merged = mergeAdminPrivateFields(publicMembers, privateMembers);
    expect(merged[0].phone).toBe('010-1111-1111');
    expect(merged[0].boundDeviceId).toBe('dev_a');
    expect(merged[0].name).toBe('공개이름');
    expect(merged[1]).toBe(publicMembers[1]);
  });

  it('never replaces an existing value with an empty private value', () => {
    const merged = mergeAdminPrivateFields(
      [base({ id: 'a', phone: '010-2222-2222' })],
      [base({ id: 'a', phone: '' })]
    );
    expect(merged[0].phone).toBe('010-2222-2222');
  });

  it('strips phone and boundDeviceId when persisting cache or logging out', () => {
    const stripped = stripAdminPrivateFields([
      base({
        id: 'a',
        name: '단원A',
        phone: '010-1111-1111',
        phoneLast4: '1111',
        boundDeviceId: 'dev_a',
        boundDeviceAt: '2026-12-13 10:00:00',
      }),
    ]);
    expect(stripped[0].phone).toBe('');
    expect(stripped[0].phoneLast4).toBe('1111');
    expect(stripped[0].boundDeviceId).toBeUndefined();
    expect(stripped[0].boundDeviceAt).toBeUndefined();
    expect(stripped[0].name).toBe('단원A');
  });
});
