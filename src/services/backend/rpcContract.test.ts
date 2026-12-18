import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Member, Schedule } from '../../types/rollbook';
import { resetStorage, SheetsService } from '../sheets';
import { SupabaseBackend } from './supabaseBackend';

const migrationDirectory = resolve(process.cwd(), 'supabase/migrations');
const backendSource = readFileSync(
  resolve(process.cwd(), 'src/services/backend/supabaseBackend.ts'),
  'utf8'
);

afterEach(() => {
  vi.restoreAllMocks();
});

function latestFunctionBody(functionName: string): string | undefined {
  const files = readdirSync(migrationDirectory)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const definitionPattern = new RegExp(
    `create\\s+or\\s+replace\\s+function\\s+${functionName}\\s*\\([\\s\\S]*?\\bas\\s+\\$\\$([\\s\\S]*?)\\$\\$;`,
    'gi'
  );
  let latestBody: string | undefined;

  for (const file of files) {
    const sql = readFileSync(join(migrationDirectory, file), 'utf8');
    for (const match of sql.matchAll(definitionPattern)) {
      latestBody = match[1];
    }
  }

  return latestBody;
}

function payloadKeys(body: string): Set<string> {
  return new Set(
    [...body.matchAll(/p_payload\s*(?:->>|->|\?)\s*'([^']+)'/g)].map((match) => match[1])
  );
}

function mappedRpcFunctions(): Map<string, string> {
  const start = backendSource.indexOf('private mapActionToRpc');
  const end = backendSource.indexOf('private formatRpcBody', start);
  const mapperBody = backendSource.slice(start, end);
  const tokens = /case '([^']+)':|return '([^']+)'/g;
  const mappings = new Map<string, string>();
  let pendingActions: string[] = [];

  for (const match of mapperBody.matchAll(tokens)) {
    if (match[1]) {
      pendingActions.push(match[1]);
    } else if (match[2]) {
      for (const action of pendingActions) mappings.set(action, match[2]);
      pendingActions = [];
    }
  }

  return mappings;
}

import { REACTION_EMOJIS } from '../../utils/commentReactions';

const contracts = [
  {
    rpc: 'fn_merge_members__impl',
    clientKeys: ['canonicalId', 'secondaryId'],
    legacyKeys: ['representativeId', 'mergedMemberIds'],
  },
  {
    rpc: 'fn_batch_delete_schedules__impl',
    clientKeys: ['ids'],
    legacyKeys: ['scheduleIds'],
  },
  {
    rpc: 'fn_add_reaction',
    clientKeys: ['id', 'commentId', 'memberId', 'emoji', 'action', 'deviceId'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_mark_seen',
    clientKeys: ['memberId', 'items'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_get_seen_state',
    clientKeys: ['memberIds'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_add_comment',
    clientKeys: ['id', 'scheduleId', 'memberId', 'text', 'mentionMemberIds'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_edit_comment',
    clientKeys: ['id', 'scheduleId', 'memberId', 'targetId', 'text', 'mentionMemberIds'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_register_and_bind_member__impl',
    clientKeys: ['id', 'name', 'part', 'phone', 'phoneLast4', 'deviceId', 'joinedAt', 'memberStatus', 'note'],
    legacyKeys: ['member', 'boundDeviceId'],
  },
  {
    rpc: 'fn_clear_attendance__impl',
    clientKeys: ['scheduleId', 'memberId', 'memberName', 'part', 'adminNote', 'timestamp'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_submit_rsvp',
    clientKeys: ['id', 'scheduleId', 'memberId', 'memberName', 'part', 'status', 'reason', 'timestamp', 'isAdmin', 'adminToken'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_update_schedule__body',
    clientKeys: ['id', 'programId', 'locationId', 'description', 'targetParts', 'targetMemberIds', 'targetLat', 'targetLon'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_batch_update_schedules__impl',
    clientKeys: ['schedules'],
    legacyKeys: ['ids', 'updates'],
  },
  {
    rpc: 'fn_bind_existing_member',
    clientKeys: ['memberId', 'deviceId', 'phone', 'phoneLast4'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_register_member__impl',
    clientKeys: ['id', 'name', 'part', 'phone', 'phoneLast4', 'role', 'status', 'joinedAt', 'memberStatus', 'note'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_update_member__body',
    clientKeys: ['id', 'name', 'part', 'phone', 'phoneLast4', 'memberStatus', 'historyItem', 'historyItems'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_save_location__impl',
    clientKeys: ['id', 'name', 'address', 'detailAddress', 'entranceNote', 'latitude', 'longitude', 'radiusMeters', 'isDefault'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_delete_location__impl',
    clientKeys: ['id'],
    legacyKeys: [],
  },
  {
    rpc: 'fn_save_program_card__impl',
    clientKeys: [
      'id',
      'title',
      'category',
      'description',
      'defaultLocationId',
      'defaultStartTime',
      'defaultEndTime',
      'targetAudienceType',
      'targetParts',
      'targetMemberIds',
      'isArchived',
      'performanceId',
    ],
    legacyKeys: [],
  },
] as const;

describe('Supabase RPC payload contracts', () => {
  it('has a latest SQL definition for every mapped action', () => {
    const mappings = mappedRpcFunctions();
    expect(mappings.size).toBeGreaterThan(0);

    for (const [action, rpc] of mappings) {
      const body = latestFunctionBody(`${rpc}__impl`) ?? latestFunctionBody(rpc);
      expect(body, `${action} maps to missing SQL function ${rpc}`).toBeDefined();
    }
  });

  it.each(contracts)(
    '$rpc accepts the screen payload and preserves legacy keys',
    ({ rpc, clientKeys, legacyKeys }) => {
      const body = latestFunctionBody(rpc) ?? latestFunctionBody(rpc.replace(/__impl$/, ''));
      expect(body, `SQL definition not found for ${rpc}`).toBeDefined();
      const acceptedKeys = payloadKeys(body!);

      for (const key of [...clientKeys, ...legacyKeys]) {
        expect(acceptedKeys, `${rpc} does not read p_payload.${key}`).toContain(key);
      }
    }
  );

  it('fn_mark_seen reads items[].kind, scope, upTo and REACTION_EMOJIS matches SQL check', () => {
    const markSeenBody = latestFunctionBody('fn_mark_seen');
    expect(markSeenBody).toBeDefined();
    expect(markSeenBody).toContain("->>'kind'");
    expect(markSeenBody).toContain("->>'scope'");
    expect(markSeenBody).toContain("->>'upTo'");

    const migrationSql = readFileSync(
      join(migrationDirectory, '20261127000000_v3_reactions_seen.sql'),
      'utf8'
    );
    const checkMatch = /check\s*\(\s*emoji\s+in\s*\(([^)]+)\)\s*\)/i.exec(migrationSql);
    expect(checkMatch).not.toBeNull();
    const sqlEmojis = [...checkMatch![1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect(sqlEmojis.map((e) => [...e].map((c) => c.codePointAt(0)))).toEqual(
      REACTION_EMOJIS.map((e) => [...e].map((c) => c.codePointAt(0)))
    );
  });

  it('sends the actual merge and batch-delete payloads through SheetsService to their RPCs', async () => {
    resetStorage();
    const backend = new SupabaseBackend({
      url: 'https://test.supabase.co',
      anonKey: 'test-anon-key',
    });
    const service = new SheetsService(backend);
    const members: Member[] = ['representative', 'secondary'].map((id) => ({
      id,
      name: id,
      part: '알토',
      phoneLast4: '',
      role: 'MEMBER',
      status: 'ACTIVE',
      createdAt: '2026-01-01T00:00:00+09:00',
      joinedAt: '2026-01-01',
      memberStatus: '정단원',
      note: '',
    }));
    const schedule: Schedule = {
      id: 'schedule-to-delete',
      title: '일괄 삭제 계약 테스트',
      date: '2026-01-02',
      startTime: '19:00',
      endTime: '21:00',
      locationName: '연습실',
      category: '정기연습',
    };
    service.seedTestData({ members, schedules: [schedule], logs: [], rsvpVotes: [] });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ success: true, message: 'ok' }), { status: 200 })
    );

    await service.mergeDuplicateMembers('representative', 'secondary');
    await service.deleteSchedules(['schedule-to-delete'], true);
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));

    const requests = fetchSpy.mock.calls.map(([url, init]) => ({
      url: String(url),
      body: JSON.parse(String(init?.body)) as { p_payload: Record<string, unknown> },
    }));
    expect(requests[0]).toMatchObject({
      url: 'https://test.supabase.co/rest/v1/rpc/fn_merge_members',
      body: { p_payload: { canonicalId: 'representative', secondaryId: 'secondary' } },
    });
    expect(requests[1]).toMatchObject({
      url: 'https://test.supabase.co/rest/v1/rpc/fn_batch_delete_schedules',
      body: { p_payload: { ids: ['schedule-to-delete'], forceHardDelete: true } },
    });
  });

  it('sends Phase 1 payloads (signup, clear attendance, admin/member RSVP, partial/clear schedule update) matching SQL contracts', async () => {
    resetStorage();
    const backend = new SupabaseBackend({
      url: 'https://test.supabase.co',
      anonKey: 'test-anon-key',
    });
    const service = new SheetsService(backend);
    const member: Member = {
      id: 'mem_p1',
      name: '김단원',
      part: '소프라노',
      phone: '010-1111-2222',
      phoneLast4: '2222',
      role: 'MEMBER',
      status: 'ACTIVE',
      createdAt: '2026-01-01T00:00:00+09:00',
      joinedAt: '2026-01-01',
      memberStatus: '정단원',
      note: '',
    };
    const schedule: Schedule = {
      id: 'sch_p1',
      title: '계약 테스트 연습',
      date: '2026-01-02',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '연습실',
      category: '정기연습',
      programId: 'card_1',
      targetAudienceType: 'PARTS',
      targetParts: ['소프라노'],
    };
    service.seedTestData({ members: [member], schedules: [schedule], logs: [], rsvpVotes: [] });
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ success: true, message: 'ok' }), { status: 200 })
    );

    await service.registerAndBindMember(
      { ...member, id: 'mem_new_p1', name: '김신규', phone: '010-9999-8888', phoneLast4: '8888' },
      'dev_p1'
    );
    await service.clearAttendanceLog('sch_p1', 'mem_p1');
    await service.submitRSVP(
      {
        id: 'v_admin',
        scheduleId: 'sch_p1',
        memberId: 'mem_p1',
        memberName: '김단원',
        part: '소프라노',
        status: 'ABSENT',
        reason: '관리자 지정',
        timestamp: '2026-01-02 19:00:00',
      },
      { isAdmin: true }
    );
    await service.submitRSVP({
      id: 'v_member',
      scheduleId: 'sch_p1',
      memberId: 'mem_p1',
      memberName: '김단원',
      part: '소프라노',
      status: 'ATTEND',
      timestamp: '2026-01-02 18:00:00',
    });
    await service.batchUpdateSchedules(['sch_p1'], { isArchived: true });
    await service.batchUpdateSchedules(['sch_p1'], { programId: undefined });
    await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(6));

    const calls = fetchSpy.mock.calls.map(([url, init]) => ({
      rpc: String(url).split('/rpc/')[1],
      payload: (JSON.parse(String(init?.body)) as { p_payload: Record<string, unknown> }).p_payload,
    }));

    expect(calls[0].rpc).toBe('fn_register_and_bind_member');
    expect(calls[0].payload).toMatchObject({ id: 'mem_new_p1', name: '김신규', deviceId: 'dev_p1' });
    expect('member' in calls[0].payload).toBe(false);

    expect(calls[1].rpc).toBe('fn_clear_attendance');
    expect(String(calls[1].payload.adminNote)).toContain('취소');
    expect(typeof calls[1].payload.timestamp).toBe('string');

    expect(calls[2].rpc).toBe('fn_submit_rsvp');
    expect(calls[2].payload.isAdmin).toBe(true);

    expect(calls[3].rpc).toBe('fn_submit_rsvp');
    expect(calls[3].payload.isAdmin).toBeUndefined();

    expect(calls[4].rpc).toBe('fn_batch_update_schedules');
    const archivedItem = (calls[4].payload.schedules as Record<string, unknown>[])[0];
    expect(archivedItem).toEqual({ id: 'sch_p1', isArchived: true });

    expect(calls[5].rpc).toBe('fn_batch_update_schedules');
    const unbundledItem = (calls[5].payload.schedules as Record<string, unknown>[])[0];
    expect(unbundledItem).toEqual({ id: 'sch_p1', programId: '' });
  });
});
