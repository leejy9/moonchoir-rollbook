import { describe, expect, it } from 'vitest';
import {
  parseRemoteCommentEvents,
  parseRemoteMembers,
  parseRemoteProgramCards,
  parseRemoteSchedules,
} from './sheetsParser';

const baseSchedule = {
    title: '경찰의날 녹음',
    date: '2026-10-20',
    startTime: '19:00',
    endTime: '21:00',
    locationName: '연습실',
    category: '녹음',
};

describe('parseRemoteSchedules', () => {
  it('normalizes string and boolean archive values from Sheets', () => {
    const sheetRows = JSON.parse(
      JSON.stringify([
        { ...baseSchedule, id: 'active', isArchived: 'FALSE' },
        { ...baseSchedule, id: 'archived', isArchived: 'TRUE' },
        { ...baseSchedule, id: 'boolean-active', isArchived: false },
        { ...baseSchedule, id: 'boolean-archived', isArchived: true },
      ])
    );
    const parsed = parseRemoteSchedules(sheetRows);

    expect(parsed.map((schedule) => schedule.isArchived)).toEqual([false, true, false, true]);
  });

  describe('parseRemoteMembers', () => {
    it('restores leading zeroes when Sheets returns a numeric phoneLast4 value', () => {
      const sheetRows = JSON.parse(JSON.stringify([
        {
          id: 'mem_phone_zero',
          name: '전화번호 테스트',
          part: '알토',
          role: 'MEMBER',
          status: 'ACTIVE',
          createdAt: '2026-10-21T00:00:00Z',
          phoneLast4: 357,
          phone: '010-1234-0357',
        },
      ]));

      const [member] = parseRemoteMembers(sheetRows);

      expect(member.phoneLast4).toBe('0357');
    });
  });

  it('parses the rehearsal PARTS list from the Google Sheets CSV value', () => {
    const sheetRows = JSON.parse(
      JSON.stringify([
        {
          ...baseSchedule,
          id: 'sch_20261022_prm7',
          date: '2026-10-22',
          targetAudienceType: 'PARTS',
          targetParts: '소프라노,알토,테너,베이스',
        },
      ])
    );
    const [schedule] = parseRemoteSchedules(sheetRows);

    expect(schedule.targetParts).toEqual(['소프라노', '알토', '테너', '베이스']);
  });

  it('maps snapshot latitude/longitude to targetLat/targetLon and preserves null as undefined', () => {
    const snapshotRows = JSON.parse(
      JSON.stringify([
        { ...baseSchedule, id: 'with-lat-lon', latitude: 37.5123, longitude: 127.0456, radiusMeters: 150 },
        { ...baseSchedule, id: 'with-target', targetLat: 37.5, targetLon: 127.0 },
        { ...baseSchedule, id: 'with-null', latitude: null, longitude: null },
      ])
    );
    const parsed = parseRemoteSchedules(snapshotRows);
    expect(parsed[0].targetLat).toBe(37.5123);
    expect(parsed[0].targetLon).toBe(127.0456);
    expect(parsed[0].radiusMeters).toBe(150);
    expect(parsed[1].targetLat).toBe(37.5);
    expect(parsed[1].targetLon).toBe(127.0);
    expect(parsed[2].targetLat).toBeUndefined();
    expect(parsed[2].targetLon).toBeUndefined();
  });
});

describe('parseRemoteSchedules - visibility', () => {
  const row = (visibility: unknown) =>
    ({
      id: 's1',
      title: '연습',
      date: '2026-10-30',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '연습실',
      category: '정기연습',
      visibility,
    }) as unknown as Parameters<typeof parseRemoteSchedules>[0][number];

  it('열이 없던 과거 행과 빈 값은 전체 공개(ALL)로 읽는다', () => {
    const [legacy] = parseRemoteSchedules([{ ...row(undefined) }]);
    const [blank] = parseRemoteSchedules([row('')]);
    expect(legacy.visibility).toBe('ALL');
    expect(blank.visibility).toBe('ALL');
  });

  it('TARGETS_ONLY는 대소문자와 공백에 상관없이 인식한다', () => {
    const [parsed] = parseRemoteSchedules([row(' targets_only ')]);
    expect(parsed.visibility).toBe('TARGETS_ONLY');
  });

  it('알 수 없는 값은 일정을 숨기지 않고 전체 공개로 읽는다', () => {
    const [parsed] = parseRemoteSchedules([row('SECRET')]);
    expect(parsed.visibility).toBe('ALL');
  });
});

describe('parseRemoteCommentEvents', () => {
  const row = (overrides: Record<string, unknown>) => ({
    id: 'c1',
    scheduleId: 's1',
    memberId: 'm1',
    memberName: '김하은',
    part: '소프라노',
    action: 'CREATE',
    text: '안녕',
    timestamp: '2026-10-29 18:00:00',
    deviceId: 'dev_a',
    ...overrides,
  });

  it('행을 이벤트로 정리한다', () => {
    const [event] = parseRemoteCommentEvents([row({})]);
    expect(event).toMatchObject({ id: 'c1', scheduleId: 's1', memberId: 'm1', action: 'CREATE', text: '안녕', deviceId: 'dev_a' });
  });

  it('필드가 빠진 행은 기본값으로 읽고 targetId·deviceId는 비워 둔다', () => {
    const [event] = parseRemoteCommentEvents([row({ memberName: '', part: '', targetId: '', deviceId: undefined })]);
    expect(event.memberName).toBe('단원');
    expect(event.part).toBe('소프라노');
    expect(event.targetId).toBeUndefined();
    expect(event.deviceId).toBeUndefined();
  });

  it('행동은 대소문자와 공백에 상관없이 읽고 알 수 없는 행동과 필수값 없는 행은 건너뛴다', () => {
    const events = parseRemoteCommentEvents([
      row({ id: 'c1', action: ' edit ', targetId: 'c0' }),
      row({ id: 'c2', action: 'HIDE' }),
      row({ id: '' }),
      row({ id: 'c4', scheduleId: '' }),
      row({ id: 'c5', memberId: '' }),
      null,
      'text',
    ]);
    expect(events.map((e) => e.id)).toEqual(['c1']);
    expect(events[0].action).toBe('EDIT');
  });
});

describe('parseRemoteProgramCards', () => {
  it('performanceId를 보존하고 빈 값·공백·null은 undefined로 정리한다', () => {
    const rawCards = JSON.parse(
      JSON.stringify([
        {
          id: 'card_1',
          title: '봄 정기연주회',
          category: '연주',
          createdAt: '2026-12-18T00:00:00+09:00',
          performanceId: 'perf_spring',
        },
        {
          id: 'card_2',
          title: '공백 공연 ID',
          category: '정기연습',
          createdAt: '2026-12-18T00:00:00+09:00',
          performanceId: '   ',
        },
        {
          id: 'card_3',
          title: '연결 없음',
          category: '정기연습',
          createdAt: '2026-12-18T00:00:00+09:00',
          performanceId: null,
        },
        {
          id: 'card_4',
          title: '구버전 행(키 없음)',
          category: '정기연습',
          createdAt: '2026-12-18T00:00:00+09:00',
        },
      ])
    );

    const parsed = parseRemoteProgramCards(rawCards);
    expect(parsed[0].performanceId).toBe('perf_spring');
    expect(parsed[1].performanceId).toBeUndefined();
    expect(parsed[2].performanceId).toBeUndefined();
    expect(parsed[3].performanceId).toBeUndefined();
  });
});
