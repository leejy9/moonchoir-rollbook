import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Member, RawAttendanceLog, RSVPVote } from '../types/rollbook';
import { SheetsService, resetStorage } from './sheets';
import { createOfflineBackend } from './backend/testBackend';
import { SupabaseBackend } from './backend/supabaseBackend';
import { clearAllAdminTokens, getAdminToken } from './adminSession';
import {
  TEST_MOCK_SCHEDULES,
  TEST_MOCK_LOGS,
  TEST_MOCK_RSVP_VOTES,
  TEST_MOCK_PROGRAM_CARDS,
} from './mockData';

const createTestSupabaseBackend = () =>
  new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'test-anon-key' });

describe('Sheets Adapter & Attendance Reconciliation', () => {
  let service: SheetsService;

  beforeEach(() => {
    resetStorage();
    service = new SheetsService(createOfflineBackend());
    service.seedTestData({
      schedules: TEST_MOCK_SCHEDULES,
      logs: TEST_MOCK_LOGS,
      rsvpVotes: TEST_MOCK_RSVP_VOTES,
      programCards: TEST_MOCK_PROGRAM_CARDS,
    });
  });

  const addMemberConfirmed = async (member: Member): Promise<Member> => {
    vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({ success: true });
    return service.addMember(member);
  };

  it('correctly reconciles on-time attendance, late, excused absence, and unexcused absence', () => {
    const scheduleId = 'sch_20261015'; // 19:30 rehearsal, 10 min late grace
    const reconciled = service.reconcileAttendance(scheduleId);

    expect(reconciled.length).toBeGreaterThan(0);

    // 김하은: 19:22 check-in -> 출석
    const kim = reconciled.find((r) => r.memberName === '김하은');
    expect(kim?.finalStatus).toBe('출석');
    expect(kim?.authMethod).toBe('QR_WEB_CAM');

    // 윤도현: 19:42 check-in (19:30 + 10m grace exceeded) -> 지각
    const yoon = reconciled.find((r) => r.memberName === '윤도현');
    expect(yoon?.finalStatus).toBe('지각');

    // 박서연: 사전 불참 사유 작성("회사 야근") + 노로그 -> 사유결석
    const park = reconciled.find((r) => r.memberName === '박서연');
    expect(park?.finalStatus).toBe('사유결석');
    expect(park?.rsvpReason).toBe('회사 야근');

    // 장기하: MANUAL_BY_ADMIN -> 출석 (수동 오버라이드 플래그 true)
    const jang = reconciled.find((r) => r.memberName === '장기하');
    expect(jang?.finalStatus).toBe('출석');
    expect(jang?.isManualOverride).toBe(true);

    // 미투표 + 노로그 정규 단원 (조현아) -> 결석
    const jo = reconciled.find((r) => r.memberName === '조현아');
    expect(jo?.finalStatus).toBe('결석');

    // 휴단원/비대상자 (최지우) -> 미참
    const choi = reconciled.find((r) => r.memberName === '최지우');
    expect(choi?.finalStatus).toBe('미참');
  });

  it('confirms program-card saves with Sheets before updating local storage', async () => {
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    const originalCard = TEST_MOCK_PROGRAM_CARDS[0];
    const updatedCard = { ...originalCard, title: '수정된 정기연습 카드' };
    const sendSpy = vi
      .spyOn(service, 'sendToGoogleSheet')
      .mockResolvedValue({ success: true, message: '일정카드 저장 완료' });

    await service.saveProgramCard(updatedCard);

    expect(sendSpy).toHaveBeenCalledWith('SAVE_PROGRAM_CARD', updatedCard);
    expect(service.getProgramCards()).toContainEqual(updatedCard);
  });

  it('preserves the local program card when Sheets does not confirm a save or delete', async () => {
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    const originalCard = TEST_MOCK_PROGRAM_CARDS[0];
    const updatedCard = { ...originalCard, title: '수정된 정기연습 카드' };
    vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '시트 저장이 확인되지 않았습니다.',
    });

    await expect(service.saveProgramCard(updatedCard)).rejects.toThrow(
      '시트 저장이 확인되지 않았습니다.'
    );
    expect(service.getProgramCards()).toContainEqual(originalCard);
    expect(service.getProgramCards()).not.toContainEqual(updatedCard);

    await expect(service.deleteProgramCard(originalCard.id)).rejects.toThrow(
      '시트 저장이 확인되지 않았습니다.'
    );
    expect(service.getProgramCards()).toContainEqual(originalCard);
  });

  it('does not report success when the server response is not valid JSON', async () => {
    service.setBackend(createTestSupabaseBackend());
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('invalid JSON', { status: 200 }));

    await expect(
      service.sendToGoogleSheet('SAVE_PROGRAM_CARD', TEST_MOCK_PROGRAM_CARDS[0])
    ).resolves.toMatchObject({ success: false });
  });

  it('checks administrator PIN against the server without downloading full snapshot', async () => {
    service.setBackend(createTestSupabaseBackend());
    const token = 'a'.repeat(64);
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          success: true,
          message: '관리자 PIN 확인 완료',
          data: { token, tier: 'admin' },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }
      )
    );

    await service.verifyAdminPin('8642');

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://test.supabase.co/rest/v1/rpc/fn_verify_admin_pin',
      expect.objectContaining({
        body: JSON.stringify({ p_pin: '8642' }),
      })
    );
    clearAllAdminTokens();
  });

  it('persists config locally only after server confirms the update', async () => {
    const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: true,
      message: '환경설정 저장 완료',
    });

    await service.saveConfigConfirmed({ adminPin: '8642' });

    expect(sendSpy).toHaveBeenCalledWith('SAVE_CONFIG', { config: { adminPin: '8642' } });
    expect(service.getConfig().adminPin).toBe('8642');
  });

  it('persists updated lateGraceMinutes after server confirmation', async () => {
    const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: true,
      message: '환경설정 저장 완료',
    });

    await service.saveConfigConfirmed({ lateGraceMinutes: 15 });

    expect(sendSpy).toHaveBeenCalledWith('SAVE_CONFIG', { config: { lateGraceMinutes: 15 } });
    expect(service.getConfig().lateGraceMinutes).toBe(15);
  });

  it('does not change the local config when Sheets rejects a setting update', async () => {
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '환경설정 저장 실패',
    });
    const previousPin = service.getConfig().adminPin;

    await expect(service.saveConfigConfirmed({ adminPin: '8642' })).rejects.toThrow(
      '환경설정 저장 실패'
    );
    expect(service.getConfig().adminPin).toBe(previousPin);
  });

  it('saves manual-PIN attendance only after the current server PIN is confirmed', async () => {
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: true,
      message: '출석 로그 저장 완료',
    });
    const log: RawAttendanceLog = {
      id: 'log_manual_pin_confirmed',
      scheduleId: 'sch_20261015',
      memberId: 'mem_s01',
      memberName: '김하은',
      part: '소프라노',
      timestamp: '2026-10-20T19:30:00+09:00',
      authMethod: 'MANUAL_PIN',
      isVerifiedLocation: true,
    };

    await service.addCheckInLog(log, '5027');

    expect(sendSpy).toHaveBeenCalledWith('RECORD_ATTENDANCE', {
      ...log,
      checkInPin: '5027',
    });
    expect(service.getLogs('sch_20261015')).toContainEqual(log);
  });

  it('does not keep manual-PIN attendance locally if the server rejects the PIN', async () => {
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '현장 PIN이 변경되었거나 일치하지 않습니다.',
    });
    const log: RawAttendanceLog = {
      id: 'log_manual_pin_rejected',
      scheduleId: 'sch_20261015',
      memberId: 'mem_s01',
      memberName: '김하은',
      part: '소프라노',
      timestamp: '2026-10-20T19:30:00+09:00',
      authMethod: 'MANUAL_PIN',
      isVerifiedLocation: true,
    };

    await expect(service.addCheckInLog(log, '1111')).rejects.toThrow(
      '현장 PIN이 변경되었거나 일치하지 않습니다.'
    );
    expect(service.getLogs('sch_20261015')).not.toContainEqual(log);
  });

  it('supports admin manual absent override and clearAttendanceLog', async () => {
    // 1. 관리자가 수동으로 출석 인정
    await service.addCheckInLog({
      id: 'log_manual_override',
      scheduleId: 'sch_20261022',
      memberId: 'mem_s01',
      memberName: '김하은',
      part: '소프라노',
      timestamp: '2026-10-22T19:30:00',
      authMethod: 'MANUAL_BY_ADMIN',
      adminNote: '수동 인정',
      isVerifiedLocation: true,
    });

    let rec = service.reconcileAttendance('sch_20261022').find((r) => r.memberName === '김하은');
    expect(rec?.finalStatus).toBe('출석');

    // 2. 관리자가 결석으로 변경 (오버라이드)
    await service.addCheckInLog({
      id: 'log_absent_override',
      scheduleId: 'sch_20261022',
      memberId: 'mem_s01',
      memberName: '김하은',
      part: '소프라노',
      timestamp: '2026-10-22T19:35:00',
      authMethod: 'MANUAL_BY_ADMIN',
      adminNote: '관리자 결석 처리',
      isVerifiedLocation: true,
    });

    rec = service.reconcileAttendance('sch_20261022').find((r) => r.memberName === '김하은');
    expect(rec?.finalStatus).toBe('결석');

    // 3. 보정 초기화
    await service.clearAttendanceLog('sch_20261022', 'mem_s01');
    rec = service.reconcileAttendance('sch_20261022').find((r) => r.memberName === '김하은');
    expect(rec?.finalStatus).toBe('결석'); // 의무 대상자이므로 기본 결석으로 복귀
    expect(rec?.isAttendanceCleared).toBe(true);

    // 4. 출결 취소 시 원천 로그가 물리 삭제되지 않고, 취소 로그가 적재되며 최종 판정이 원래 결석으로 투영되는지 검증
    await service.addCheckInLog({
      id: 'log_prefix_legacy',
      scheduleId: 'sch_20261022',
      memberId: 'mem_s01',
      memberName: '김하은',
      part: '소프라노',
      timestamp: '2026-10-22T19:40:00',
      authMethod: 'QR_WEB_CAM',
      isVerifiedLocation: true,
    });
    // 출결 정상 등록 확인
    rec = service.reconcileAttendance('sch_20261022').find((r) => r.memberName === '김하은');
    expect(rec?.finalStatus).toBe('출석');

    // 출결 취소(원복) 요청
    await service.clearAttendanceLog('sch_20261022', 'mem_s01');

    // Event Sourcing 불변식: 원천 로그는 물리 삭제되지 않고 취소 로그가 추가되어 보존됨
    const memberLogs = service.getLogs('sch_20261022').filter((l) => l.memberId === 'mem_s01');
    const latestLog = memberLogs[memberLogs.length - 1];
    expect(latestLog.adminNote).toContain('취소');

    // 투영 뷰: 최종 상태는 원래의 '결석'으로 안전하게 복귀됨
    rec = service.reconcileAttendance('sch_20261022').find((r) => r.memberName === '김하은');
    expect(rec?.finalStatus).toBe('결석');
    expect(rec?.isAttendanceCleared).toBe(true);
  });

  it('guarantees append-only behavior for check-in logs', async () => {
    const initialLogsCount = service.getLogs().length;

    const newLog: RawAttendanceLog = {
      id: 'log_test_new',
      scheduleId: 'sch_20261015',
      timestamp: new Date().toISOString(),
      memberId: 'mem_a01',
      memberName: '정유나',
      part: '알토',
      authMethod: 'QR_WEB_CAM',
      isVerifiedLocation: true,
    };

    await service.addCheckInLog(newLog);

    const updatedLogs = service.getLogs();
    expect(updatedLogs.length).toBe(initialLogsCount + 1);
    expect(updatedLogs[updatedLogs.length - 1].id).toBe('log_test_new');
  });

  it('updates or creates RSVP vote without losing prior votes', async () => {
    const newVote: RSVPVote = {
      id: 'v_test_01',
      scheduleId: 'sch_20261022',
      memberId: 'mem_s01',
      memberName: '김하은',
      part: '소프라노',
      status: 'ATTEND',
      timestamp: new Date().toISOString(),
    };

    await service.submitRSVP(newVote);
    const votes = service.getRSVPVotes('sch_20261022');
    expect(votes.some((v) => v.memberId === 'mem_s01' && v.status === 'ATTEND')).toBe(true);
  });

  it('fetches remote data from Google Apps Script endpoint and populates storage', async () => {
    const originalFetch = globalThis.fetch;
    const mockApiResponse = {
      success: true,
      data: {
        members: [
          { id: 'm_remote_1', name: '원격대원', part: '테너', phoneLast4: '9999', role: 'MEMBER', createdAt: '2026-10-01', status: 'ACTIVE' }
        ],
        schedules: [
          { id: 'sch_remote_1', title: '원격일정', date: '2026-10-31', startTime: '19:00', endTime: '21:00', locationName: '원격홀', category: '연주' }
        ],
        rsvpVotes: [],
        recentLogs: [],
        config: { lateGraceMinutes: 15 }
      }
    };

    service.setBackend(createTestSupabaseBackend());
    globalThis.fetch = (async () => ({
      ok: true,
      json: async () => mockApiResponse,
    })) as unknown as typeof fetch;

    try {
      const result = await service.fetchRemoteData();
      expect(result.success).toBe(true);
      expect(result.count?.members).toBe(1);
      expect(service.getMembers()[0].name).toBe('원격대원');
      expect(service.getConfig().lateGraceMinutes).toBe(15);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('normalizes string config values from the server snapshot (late grace "15" becomes 15)', async () => {
    const originalFetch = globalThis.fetch;
    service.setBackend(createTestSupabaseBackend());
    const mockApiResponse = {
      success: true,
      data: {
        members: [],
        schedules: [],
        rsvpVotes: [],
        recentLogs: [],
        config: { lateGraceMinutes: '15', customParts: '["소프라노","테너"]' },
      },
    };
    globalThis.fetch = (async () => ({ ok: true, json: async () => mockApiResponse })) as unknown as typeof fetch;
    try {
      await service.fetchRemoteData();
      expect(service.getConfig().lateGraceMinutes).toBe(15);
      expect(service.getConfig().customParts).toEqual(['소프라노', '테너']);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('calculates cumulative attendance across multiple rehearsal sessions', () => {
    const { sessions, memberSummaries } = service.calculateCumulativeAttendance('2026-09-01', '2026-10-31');

    // Should include 8 schedules in the dataset
    expect(sessions.length).toBe(8);

    // 김하은: 9/17, 9/24, 10/01, 10/08, 10/15 모두 출석
    const kim = memberSummaries.find((m) => m.memberName === '김하은');
    expect(kim).toBeDefined();
    expect(kim?.attended).toBeGreaterThanOrEqual(5);
    expect(kim?.memberStatus).toBe('정단원');
    expect(kim?.joinedAt).toBe('2025-01-10');
  });

  it('updates member status and notes with backward compatibility', async () => {
    const updated = await service.updateMember('mem_s01', {
      memberStatus: '휴단원',
      note: '해외 연수로 일시 휴단',
    });

    expect(updated.memberStatus).toBe('휴단원');
    expect(updated.note).toBe('해외 연수로 일시 휴단');

    const freshMember = service.getMembers().find((m) => m.id === 'mem_s01');
    expect(freshMember?.memberStatus).toBe('휴단원');
  });

  it('dynamically adds and removes custom parts, member statuses, and categories', () => {
    // 1. Dynamic Parts
    expect(service.getParts()).toContain('소프라노');
    service.addPart('바리톤');
    expect(service.getParts()).toContain('바리톤');
    service.removePart('바리톤');
    expect(service.getParts()).not.toContain('바리톤');

    // 2. Dynamic Member Statuses
    expect(service.getMemberStatuses()).toContain('정단원');
    service.addMemberStatus('명예단원');
    expect(service.getMemberStatuses()).toContain('명예단원');
    service.removeMemberStatus('명예단원');
    expect(service.getMemberStatuses()).not.toContain('명예단원');

    // 3. Dynamic Categories
    expect(service.getCategories()).toContain('정기연습');
    service.addCategory('하계MT');
    expect(service.getCategories()).toContain('하계MT');
    service.removeCategory('하계MT');
    expect(service.getCategories()).not.toContain('하계MT');
  });

  it('manages GPS location presets (add, update, delete)', () => {
    const initialCount = service.getLocationPresets().length;
    const newPreset = {
      id: 'loc_test_new',
      name: '새로운 테스트 연습실',
      address: '서울시 강남구 테헤란로 1',
      detailAddress: '지하 1층 대연습실',
      entranceNote: '정문 좌측 계단',
      latitude: 37.5,
      longitude: 127.0,
      radiusMeters: 120,
      isDefault: false,
    };

    service.addLocationPreset(newPreset);
    expect(service.getLocationPresets().length).toBe(initialCount + 1);
    expect(service.getLocationPresets().some((l) => l.id === 'loc_test_new')).toBe(true);

    service.updateLocationPreset('loc_test_new', {
      name: '수정된 테스트 연습실',
      detailAddress: '2층 스튜디오',
      radiusMeters: 150,
    });
    const updated = service.getLocationPresets().find((l) => l.id === 'loc_test_new');
    expect(updated?.name).toBe('수정된 테스트 연습실');
    expect(updated?.detailAddress).toBe('2층 스튜디오');
    expect(updated?.radiusMeters).toBe(150);

    service.deleteLocationPreset('loc_test_new');
    expect(service.getLocationPresets().length).toBe(initialCount);
    expect(service.getLocationPresets().some((l) => l.id === 'loc_test_new')).toBe(false);
  });

  it('allows cancelling an RSVP vote returning member to unvoted state', async () => {
    const scheduleId = 'sch_20261015';
    const memberId = 'mem_test_cancel';

    await service.submitRSVP({
      id: 'vote_cancel_test',
      scheduleId,
      memberId,
      memberName: '테스트단원',
      part: '소프라노',
      status: 'ATTEND',
      timestamp: new Date().toISOString(),
    });

    const votesBefore = service.getRSVPVotes(scheduleId);
    expect(votesBefore.some((v) => v.memberId === memberId)).toBe(true);

    const cancelled = await service.cancelRSVP(scheduleId, memberId);
    expect(cancelled).toBe(true);

    const votesAfter = service.getRSVPVotes(scheduleId);
    expect(votesAfter.some((v) => v.memberId === memberId)).toBe(false);
  });

  it('supports batch deleting and batch updating multiple schedules', async () => {
    await service.addSchedule({
      id: 'sch_batch_1',
      title: '일괄테스트 1',
      date: '2026-11-01',
      startTime: '19:00',
      endTime: '21:00',
      locationName: '합창실 A',
      category: '정기연습',
    });
    await service.addSchedule({
      id: 'sch_batch_2',
      title: '일괄테스트 2',
      date: '2026-11-08',
      startTime: '19:00',
      endTime: '21:00',
      locationName: '합창실 A',
      category: '정기연습',
    });

    expect(service.getSchedules().some((s) => s.id === 'sch_batch_1')).toBe(true);
    expect(service.getSchedules().some((s) => s.id === 'sch_batch_2')).toBe(true);

    // Batch update
    await service.batchUpdateSchedules(['sch_batch_1', 'sch_batch_2'], {
      locationName: '새 연습실 B',
      startTime: '20:00',
    });

    const updated1 = service.getSchedules().find((s) => s.id === 'sch_batch_1');
    const updated2 = service.getSchedules().find((s) => s.id === 'sch_batch_2');
    expect(updated1?.locationName).toBe('새 연습실 B');
    expect(updated1?.startTime).toBe('20:00');
    expect(updated2?.locationName).toBe('새 연습실 B');
    expect(updated2?.startTime).toBe('20:00');

    // Batch delete
    await service.deleteSchedules(['sch_batch_1', 'sch_batch_2']);
    expect(service.getSchedules().some((s) => s.id === 'sch_batch_1')).toBe(false);
    expect(service.getSchedules().some((s) => s.id === 'sch_batch_2')).toBe(false);
  });

  it('keeps a schedule when the server rejects its deletion and preserves the server message', async () => {
    const remoteService = new SheetsService(
      new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'test-key' })
    );
    const schedule = TEST_MOCK_SCHEDULES[0];
    remoteService.seedTestData({ schedules: [schedule], logs: [], rsvpVotes: [] });
    const sendSpy = vi.spyOn(remoteService, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '출석·투표 기록이 있는 일정은 삭제할 수 없어요. 보관하거나 취소해 주세요.',
    });

    await expect(remoteService.deleteSchedule(schedule.id)).rejects.toThrow(
      '출석·투표 기록이 있는 일정은 삭제할 수 없어요. 보관하거나 취소해 주세요.'
    );

    expect(remoteService.getSchedules()).toContainEqual(schedule);
    expect(sendSpy).toHaveBeenCalledWith('DELETE_SCHEDULE', {
      id: schedule.id,
      forceHardDelete: false,
    });
  });

  it('keeps every schedule when the server rejects a batch deletion', async () => {
    const remoteService = new SheetsService(
      new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'test-key' })
    );
    const schedules = TEST_MOCK_SCHEDULES.slice(0, 2);
    remoteService.seedTestData({ schedules, logs: [], rsvpVotes: [] });
    const sendSpy = vi.spyOn(remoteService, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '기록이 있는 일정 1개가 있어 삭제하지 않았어요. 보관하거나 취소해 주세요.',
    });

    await expect(
      remoteService.deleteSchedules(schedules.map((schedule) => schedule.id))
    ).rejects.toThrow(
      '기록이 있는 일정 1개가 있어 삭제하지 않았어요. 보관하거나 취소해 주세요.'
    );

    expect(remoteService.getSchedules()).toEqual(schedules);
    expect(sendSpy).toHaveBeenCalledTimes(1);
    expect(sendSpy).toHaveBeenCalledWith('BATCH_DELETE_SCHEDULES', {
      ids: schedules.map((schedule) => schedule.id),
      forceHardDelete: false,
    });
  });

  it('keeps a local schedule when its only known record is a comment event', async () => {
    const schedule = TEST_MOCK_SCHEDULES[0];
    service.seedTestData({
      schedules: [schedule],
      logs: [],
      rsvpVotes: [],
      comments: [
        {
          id: 'comment_only_record',
          scheduleId: schedule.id,
          memberId: 'mem_s01',
          memberName: '단원',
          part: '소프라노',
          action: 'DELETE',
          timestamp: '2026-11-24 19:00:00',
        },
      ],
    });

    await expect(service.deleteSchedule(schedule.id)).rejects.toThrow(
      '출석·투표 기록이 있는 일정은 삭제할 수 없어요. 보관하거나 취소해 주세요.'
    );

    expect(service.getSchedules()).toContainEqual(schedule);
  });

  it('allows unbindMemberDevice and subsequent bindExistingMember rebinding', async () => {
    const memberId = 'mem_s01'; // 김하은
    const device1 = 'device_uuid_phone_1';
    const device2 = 'device_uuid_phone_2';
    const sendSpy = vi.spyOn(service, 'sendToGoogleSheet');

    sendSpy.mockResolvedValueOnce({ success: true, boundDeviceId: device1 });
    const bound = await service.bindExistingMember(memberId, device1, '010-1111-1234', '1234');
    expect(bound.boundDeviceId).toBe(device1);
    expect(bound.boundDeviceAt).toBeTruthy();

    sendSpy.mockResolvedValueOnce({ success: true });
    await service.unbindMemberDevice(memberId);
    expect(service.getMembers().find((m) => m.id === memberId)?.boundDeviceId).toBeUndefined();

    sendSpy.mockResolvedValueOnce({ success: true, boundDeviceId: device2 });
    const rebound = await service.bindExistingMember(memberId, device2, '010-1111-1234', '1234');
    expect(rebound.boundDeviceId).toBe(device2);
  });

  it('persists both period change and [자동복귀] historyItems through updateMember', async () => {
    const onlineService = new SheetsService(
      new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'test-anon-key' })
    );
    const sendSpy = vi.spyOn(onlineService, 'sendToGoogleSheet').mockResolvedValue({ success: true });
    const member: Member = {
      id: 'mem_auto_ret',
      name: '김복귀',
      part: '소프라노',
      phoneLast4: '1234',
      role: 'MEMBER',
      status: 'ACTIVE',
      createdAt: '2026-01-01T00:00:00+09:00',
      joinedAt: '2026-01-01',
      memberStatus: '정단원',
      statusHistory: [
        {
          id: 'h_init',
          memberId: 'mem_auto_ret',
          status: '정단원',
          part: '소프라노',
          startDate: '2026-01-01',
          endDate: '2999-12-31',
          reason: '초기',
          createdAt: '2026-01-01 00:00:00',
        },
      ],
    };
    onlineService.seedTestData({ members: [member], schedules: [], logs: [], rsvpVotes: [] });

    const h1 = {
      id: 'h_leave',
      memberId: 'mem_auto_ret',
      status: '휴단원' as const,
      part: '소프라노' as const,
      startDate: '2026-12-01',
      endDate: '2027-02-28',
      reason: '휴단',
      createdAt: '2026-12-01 00:00:00',
    };
    const h2 = {
      id: 'h_return',
      memberId: 'mem_auto_ret',
      status: '정단원' as const,
      part: '소프라노' as const,
      startDate: '2027-03-01',
      endDate: '2999-12-31',
      reason: '[자동복귀]',
      createdAt: '2026-12-01 00:00:00',
    };

    const updated = await onlineService.updateMember('mem_auto_ret', { memberStatus: '휴단원' }, h1, [h1, h2]);
    expect(updated.statusHistory?.find((h) => h.id === 'h_init')?.endDate).toBe('2026-11-30');
    expect(updated.statusHistory?.find((h) => h.id === 'h_leave')?.endDate).toBe('2027-02-28');
    expect(updated.statusHistory?.find((h) => h.id === 'h_return')?.startDate).toBe('2027-03-01');
    expect(sendSpy).toHaveBeenCalledWith(
      'UPDATE_MEMBER',
      expect.objectContaining({
        id: 'mem_auto_ret',
        historyItem: h1,
        historyItems: [h1, h2],
      })
    );
  });

  it('reads server-returned id from result.data.id in savePracticePiece and savePracticeTrack', async () => {
    const sendSpy = vi.spyOn(service, 'sendToGoogleSheet');
    sendSpy.mockResolvedValueOnce({
      success: true,
      data: { success: true, id: 'piece_srv_1' },
    });
    const piece = await service.savePracticePiece({ title: '서버ID곡' });
    expect(piece.id).toBe('piece_srv_1');

    sendSpy.mockResolvedValueOnce({
      success: true,
      data: { success: true, id: 'track_srv_1' },
    });
    const track = await service.savePracticeTrack({ pieceId: 'piece_srv_1', label: '합창 MR' });
    expect(track.id).toBe('track_srv_1');
  });

  it('carries over phoneLast4 when merging secondary into canonical with unset 0000', async () => {
    service.seedTestData({
      members: [
        {
          id: 'rep_1',
          name: '김병합',
          part: '테너',
          phoneLast4: '0000',
          phone: '',
          role: 'MEMBER',
          status: 'ACTIVE',
          createdAt: '2026-01-01T00:00:00+09:00',
        },
        {
          id: 'sec_1',
          name: '김병합',
          part: '테너',
          phoneLast4: '7788',
          phone: '010-5555-7788',
          role: 'MEMBER',
          status: 'ACTIVE',
          createdAt: '2026-01-02T00:00:00+09:00',
          boundDeviceId: 'dev_sec',
        },
      ],
      schedules: [],
      logs: [],
      rsvpVotes: [],
    });

    await service.mergeDuplicateMembers('rep_1', 'sec_1');
    const rep = service.getMembers().find((m) => m.id === 'rep_1')!;
    expect(rep.phone).toBe('010-5555-7788');
    expect(rep.phoneLast4).toBe('7788');
    expect(rep.boundDeviceId).toBe('dev_sec');
  });

  it('binds an existing member from a second browser without replacing the first device id', async () => {
    const member = service.getMembers().find((candidate) => candidate.id === 'mem_s01')!;
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: true,
      boundDeviceId: 'device_first',
    });

    const updated = await service.bindExistingMember(
      member.id,
      'device_in_app_browser',
      '010-1234-1234',
      '1234'
    );

    expect(updated.boundDeviceId).toBe('device_first');
    expect(service.getMembers().find((candidate) => candidate.id === member.id)?.boundDeviceId).toBe(
      'device_first'
    );
  });

  it('does not add a member locally unless Sheets confirms registration', async () => {
    const member: Member = {
      id: 'mem_registration_failure',
      name: '등록실패단원',
      part: '알토',
      phone: '010-1234-5678',
      phoneLast4: '5678',
      role: 'MEMBER',
      status: 'ACTIVE',
      joinedAt: '2026-01-01',
      createdAt: '2026-01-01T00:00:00Z',
      memberStatus: '정단원',
    };
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '시트 통신 실패',
    });

    await expect(service.addMember(member)).rejects.toThrow('시트 통신 실패');
    expect(service.getMembers().some((candidate) => candidate.id === member.id)).toBe(false);
  });

  it('registers a new member and binds its device through one confirmed request', async () => {
    const member: Member = {
      id: 'mem_register_and_bind',
      name: '등록연동단원',
      part: '테너',
      phone: '010-1234-5678',
      phoneLast4: '5678',
      role: 'MEMBER',
      status: 'ACTIVE',
      joinedAt: '2026-01-01',
      createdAt: '2026-01-01T00:00:00Z',
      memberStatus: '정단원',
    };
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({ success: true });

    const registered = await service.registerAndBindMember(member, 'device_registration');

    expect(sendSpy).toHaveBeenCalledWith('REGISTER_AND_BIND_MEMBER', {
      member: expect.objectContaining({
        id: member.id,
        boundDeviceId: 'device_registration',
      }),
      deviceId: 'device_registration',
    });
    expect(registered.boundDeviceId).toBe('device_registration');
    expect(service.getMembers().find((candidate) => candidate.id === member.id)?.boundDeviceId)
      .toBe('device_registration');
  });

  it('does not commit an existing member binding when the atomic server request fails', async () => {
    const memberId = 'mem_s01';
    service.seedTestData({
      members: service.getMembers().map((candidate) =>
        candidate.id === memberId
          ? { ...candidate, boundDeviceId: 'device_previous_browser' }
          : candidate
      ),
    });
    const member = service.getMembers().find((candidate) => candidate.id === memberId)!;
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '입력하신 연락처가 단원 명부와 일치하지 않습니다.',
    });

    await expect(
      service.bindExistingMember(member.id, 'device_new', '010-1234-5678', '5678')
    ).rejects.toThrow('입력하신 연락처가 단원 명부와 일치하지 않습니다.');
    expect(sendSpy).toHaveBeenCalledWith('BIND_EXISTING_MEMBER', {
      memberId: member.id,
      deviceId: 'device_new',
      phone: '010-1234-5678',
      phoneLast4: '5678',
    });
    expect(service.getMembers().find((candidate) => candidate.id === member.id)).toEqual(member);
  });

  it('reuses an existing member ID when another browser confirms the account', async () => {
    const memberId = 'mem_s01';
    service.seedTestData({
      members: service.getMembers().map((candidate) =>
        candidate.id === memberId
          ? { ...candidate, boundDeviceId: 'device_previous_browser' }
          : candidate
      ),
    });
    const member = service.getMembers().find((candidate) => candidate.id === memberId)!;
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({ success: true });

    const rebound = await service.bindExistingMember(
      member.id,
      'device_kakao_browser',
      '010-1234-5678',
      '5678'
    );

    expect(sendSpy).toHaveBeenCalledWith('BIND_EXISTING_MEMBER', {
      memberId: member.id,
      deviceId: 'device_kakao_browser',
      phone: '010-1234-5678',
      phoneLast4: '5678',
    });
    expect(rebound.id).toBe(member.id);
    // 새 브라우저가 확인돼도 시트의 첫 연동 기기 값은 그대로 유지된다
    expect(rebound.boundDeviceId).toBe('device_previous_browser');
  });

  it('guarantees 1-person 1-vote for RSVP without duplicating records', async () => {
    const scheduleId = 'sch_20261015';
    const memberId = 'mem_s01';

    const vote1: RSVPVote = {
      id: 'vote_1',
      scheduleId,
      memberId,
      memberName: '김하은',
      part: '소프라노',
      status: 'ATTEND',
      timestamp: new Date().toISOString(),
    };

    await service.submitRSVP(vote1);
    const votesAfter1 = service.getRSVPVotes().filter(
      (v) => v.scheduleId === scheduleId && v.memberId === memberId
    );
    expect(votesAfter1.length).toBe(1);
    expect(votesAfter1[0].status).toBe('ATTEND');

    // Change mind -> ABSENT
    const vote2: RSVPVote = {
      id: 'vote_2',
      scheduleId,
      memberId,
      memberName: '김하은',
      part: '소프라노',
      status: 'ABSENT',
      reason: '갑작스러운 야근',
      timestamp: new Date().toISOString(),
    };

    await service.submitRSVP(vote2);
    const votesAfter2 = service.getRSVPVotes().filter(
      (v) => v.scheduleId === scheduleId && v.memberId === memberId
    );
    expect(votesAfter2.length).toBe(1); // STILL exactly 1 vote! No duplicate rows!
    expect(votesAfter2[0].status).toBe('ABSENT');
    expect(votesAfter2[0].reason).toBe('갑작스러운 야근');
  });

  it('strictly isolates schedule logs by scheduleId without conflating same-date schedules', async () => {
    const scheduleA = await service.addSchedule({
      id: 'sch_20261010_morning',
      title: '10월 오전 연습',
      date: '2026-10-10',
      startTime: '10:00',
      endTime: '12:00',
      locationName: '제1연습실',
      category: '정기연습',
      checkInPin: '1112',
    });

    const scheduleB = await service.addSchedule({
      id: 'sch_20261010_evening',
      title: '10월 저녁 연습',
      date: '2026-10-10',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '제1연습실',
      category: '정기연습',
      checkInPin: '2222',
    });

    await service.addCheckInLog({
      id: 'log_morning_test',
      scheduleId: scheduleA.id,
      timestamp: '2026-10-10T09:55:00',
      memberId: 'mem_s01',
      memberName: '김하은',
      part: '소프라노',
      authMethod: 'QR_WEB_CAM',
      isVerifiedLocation: true,
    });

    expect(service.getLogs(scheduleA.id).length).toBe(1);
    expect(service.getLogs(scheduleB.id).length).toBe(0);

    const recA = service.reconcileMemberAttendance('mem_s01', scheduleA.id);
    expect(recA?.finalStatus).toBe('출석');

    const recB = service.reconcileMemberAttendance('mem_s01', scheduleB.id);
    expect(recB?.finalStatus).toBe('결석');
  });

  it('preserves raw memberId on remote fetch without guessing by memberName', async () => {
    const originalFetch = globalThis.fetch;
    const mockApiResponse = {
      success: true,
      data: {
        members: [
          { id: 'mem_primary_100', name: '이재연', part: '테너', phoneLast4: '4240', role: 'MEMBER', createdAt: '2026-10-01', status: 'ACTIVE' },
          { id: 'mem_other_200', name: '이재연', part: '베이스', phoneLast4: '9999', role: 'MEMBER', createdAt: '2026-10-02', status: 'ACTIVE' }
        ],
        schedules: [
          { id: 'sch_test_canon', title: '테스트일정', date: '2026-10-10', startTime: '19:30', endTime: '21:30', locationName: '연습실', category: '정기연습' }
        ],
        rsvpVotes: [
          { id: 'v_other_1', scheduleId: 'sch_test_canon', memberId: 'mem_other_200', memberName: '이재연', part: '베이스', status: 'ATTEND', timestamp: '2026-10-09T03:00:00Z' }
        ],
        recentLogs: [
          { id: 'l_other_1', scheduleId: 'sch_test_canon', memberId: 'mem_other_200', memberName: '이재연', part: '베이스', timestamp: '2026-10-10T19:20:00', authMethod: 'QR_WEB_CAM', isVerifiedLocation: true }
        ],
        config: {}
      }
    };

    service.setBackend(createTestSupabaseBackend());
    globalThis.fetch = (async () => ({
      ok: true,
      json: async () => mockApiResponse,
    })) as unknown as typeof fetch;

    try {
      await service.fetchRemoteData();

      const votes = service.getRSVPVotes('sch_test_canon');
      expect(votes.length).toBe(1);
      expect(votes[0].memberId).toBe('mem_other_200');

      const logs = service.getLogs('sch_test_canon');
      expect(logs.length).toBe(1);
      expect(logs[0].memberId).toBe('mem_other_200');

      // Same-name member mem_primary_100 does not steal mem_other_200's attendance
      const recPrimary = service.reconcileMemberAttendance('mem_primary_100', 'sch_test_canon');
      expect(recPrimary?.finalStatus).toBe('결석');

      const recOther = service.reconcileMemberAttendance('mem_other_200', 'sch_test_canon');
      expect(recOther?.finalStatus).toBe('출석');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('keeps merge data unchanged when the server rejects the merge and preserves its message', async () => {
    const remoteService = new SheetsService(
      new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'test-key' })
    );
    const canonical: Member = {
      id: 'merge_canonical',
      name: '대표 단원',
      part: '소프라노',
      phoneLast4: '1234',
      role: 'MEMBER',
      status: 'ACTIVE',
      createdAt: '2026-01-01T00:00:00Z',
      joinedAt: '2026-01-01',
    };
    const secondary: Member = { ...canonical, id: 'merge_secondary', name: '보조 단원' };
    const log: RawAttendanceLog = {
      id: 'merge_log',
      scheduleId: 'merge_schedule',
      memberId: secondary.id,
      memberName: secondary.name,
      part: secondary.part,
      timestamp: '2026-10-10 19:30:00',
      authMethod: 'QR_WEB_CAM',
      isVerifiedLocation: true,
    };
    const vote: RSVPVote = {
      id: 'merge_vote',
      scheduleId: 'merge_schedule',
      memberId: secondary.id,
      memberName: secondary.name,
      part: secondary.part,
      status: 'ATTEND',
      timestamp: '2026-10-10 19:30:00',
    };
    remoteService.seedTestData({
      members: [canonical, secondary],
      logs: [log],
      rsvpVotes: [vote],
    });
    const beforeMembers = remoteService.getMembers(true, true);
    const beforeVotes = remoteService.getRSVPVotes();
    const sendSpy = vi.spyOn(remoteService, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '대표 단원은 ACTIVE 상태여야 합니다.',
    });

    await expect(
      remoteService.mergeDuplicateMembers(canonical.id, secondary.id)
    ).rejects.toThrow('대표 단원은 ACTIVE 상태여야 합니다.');

    expect(remoteService.getMembers(true, true)).toEqual(beforeMembers);
    expect(remoteService.getRSVPVotes()).toEqual(beforeVotes);
    expect(remoteService.getLogs()).toEqual([log]);
    expect(sendSpy).toHaveBeenCalledWith('MERGE_MEMBERS', {
      canonicalId: canonical.id,
      secondaryId: secondary.id,
    });
  });

  it('detects duplicate member groups and performs safe consolidation without log deletion', async () => {
    // 1. Add duplicate member with same name and phone
    const memberA = await addMemberConfirmed({
      id: 'mem_jaeyeon_old',
      name: '이재연',
      part: '베이스',
      phoneLast4: '4240',
      phone: '010-1234-4240',
      role: 'MEMBER',
      createdAt: '2026-09-01T00:00:00Z',
      status: 'ACTIVE',
      joinedAt: '2026-09-01',
      memberStatus: '정단원',
    });

    const memberB = await addMemberConfirmed({
      id: 'mem_jaeyeon_new',
      name: '이재연',
      part: '베이스',
      phoneLast4: '4240',
      phone: '010-1234-4240',
      role: 'MEMBER',
      createdAt: '2026-10-15T00:00:00Z',
      status: 'ACTIVE',
      joinedAt: '2026-10-15',
      memberStatus: '정단원',
      boundDeviceId: 'device_uuid_9999',
    });

    // Add a schedule and logs for each ID
    await service.addSchedule({
      id: 'sch_sept_01',
      title: '9월 1차 연습',
      date: '2026-09-05',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '문콰이어 연습실',
      category: '정기연습',
    });

    await service.addSchedule({
      id: 'sch_oct_01',
      title: '10월 1차 연습',
      date: '2026-10-16',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '문콰이어 연습실',
      category: '정기연습',
    });

    // Log under ID A
    await service.addCheckInLog({
      id: 'log_a_1',
      scheduleId: 'sch_sept_01',
      timestamp: '2026-09-05T19:20:00',
      memberId: memberA.id,
      memberName: memberA.name,
      part: memberA.part,
      authMethod: 'QR_WEB_CAM',
      isVerifiedLocation: true,
    });

    // Log and RSVP under ID B
    await service.addCheckInLog({
      id: 'log_b_1',
      scheduleId: 'sch_oct_01',
      timestamp: '2026-10-16T19:25:00',
      memberId: memberB.id,
      memberName: memberB.name,
      part: memberB.part,
      authMethod: 'MANUAL_BY_ADMIN',
      isVerifiedLocation: false,
    });

    await service.submitRSVP({
      id: 'rsvp_b_1',
      scheduleId: 'sch_oct_01',
      memberId: memberB.id,
      memberName: memberB.name,
      part: memberB.part,
      status: 'ATTEND',
      timestamp: '2026-10-15T10:00:00',
    });

    // 2. Duplicate detection
    const duplicateGroups = service.findDuplicateMemberGroups();
    const jaeyeonGroup = duplicateGroups.find((g) => g.name === '이재연' && g.phoneLast4 === '4240');
    expect(jaeyeonGroup).toBeDefined();
    expect(jaeyeonGroup?.members.length).toBe(2);

    // 3. Merge duplicate member B into canonical member A
    const result = await service.mergeDuplicateMembers(memberA.id, memberB.id);
    expect(result.affectedLogsCount).toBe(1);
    expect(result.affectedRsvpCount).toBe(1);

    // Active members should no longer show memberB
    const activeMembers = service.getMembers(false);
    expect(activeMembers.some((m) => m.id === memberB.id)).toBe(false);
    expect(activeMembers.some((m) => m.id === memberA.id)).toBe(true);

    // Full members list with includeMerged=true should show memberB as MERGED
    const allMembers = service.getMembers(true);
    const mergedB = allMembers.find((m) => m.id === memberB.id);
    expect(mergedB?.status).toBe('MERGED');
    expect(mergedB?.mergedIntoId).toBe(memberA.id);

    // Canonical member A inherited device binding from B
    const updatedA = allMembers.find((m) => m.id === memberA.id);
    expect(updatedA?.boundDeviceId).toBe('device_uuid_9999');

    // Raw attendance logs for sch_oct_01 remain immutable (preserve original memberB.id)
    const octLogs = service.getLogs('sch_oct_01');
    expect(octLogs[0].memberId).toBe(memberB.id);

    // Projection view reflects both attendances under canonical memberA via mergedIntoId resolution
    const recSept = service.reconcileAttendance('sch_sept_01').find((r) => r.memberId === memberA.id);
    expect(recSept?.finalStatus).toBe('출석');

    const recOct = service.reconcileAttendance('sch_oct_01').find((r) => r.memberId === memberA.id);
    expect(recOct?.finalStatus).toBe('출석');

    const cumStats = service.calculateCumulativeAttendance();
    const memberASummary = cumStats.memberSummaries.find((s) => s.memberId === memberA.id);
    expect(memberASummary?.attended).toBe(2);
  });

  it('prioritizes dynamic preset coordinates and radius over outdated schedule snapshots', async () => {
    // 1. Add preset
    const presetId = 'loc_incheon_practice';
    await service.addLocationPreset({
      id: presetId,
      name: '인천 연수구 연습실',
      address: '인천 연수구 한나루로 158번길 31',
      latitude: 37.4258,
      longitude: 126.6655,
      radiusMeters: 50,
      isDefault: false,
    });

    // 2. Add schedule with outdated/different snapshot coords (e.g. initial Myeongdong coords)
    const testSch: import('../types/rollbook').Schedule = {
      id: 'sch_relational_test',
      title: '인천 연수구 추가 연습',
      date: '2026-10-25',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '인천 연수구 연습실',
      locationId: presetId,
      targetLat: 37.5665, // Outdated Myeongdong
      targetLon: 126.9780,
      radiusMeters: 100,
      category: '추가연습',
    };
    await service.addSchedule(testSch);

    // 3. Resolve location: Must prioritize preset coords (37.4258, 126.6655, 50m)
    const resolved = service.resolveScheduleLocation(testSch);
    expect(resolved.targetLat).toBe(37.4258);
    expect(resolved.targetLon).toBe(126.6655);
    expect(resolved.radiusMeters).toBe(50);

    // 4. Update preset radius to 200m -> immediately cascades to schedule resolution
    await service.updateLocationPreset(presetId, { radiusMeters: 200 });
    const resolvedAfterUpdate = service.resolveScheduleLocation(testSch);
    expect(resolvedAfterUpdate.radiusMeters).toBe(200);
  });

  it('handles universal activeOnSitePin retrieval and confirmed regeneration', async () => {
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: true,
      message: '환경설정 저장 완료',
    });
    // 서버에서 받은 값이 없으면 기본 PIN을 지어내지 않는다.
    expect(service.getActiveOnSitePin()).toBe('');

    const pin2 = await service.refreshActiveOnSitePin();
    expect(pin2).toBeDefined();
    expect(pin2.length).toBe(4);
    expect(service.getActiveOnSitePin()).toBe(pin2);
  });

  it('does not activate a new on-site PIN unless the config sheet confirms it', async () => {
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });
    vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
      success: false,
      message: '환경설정 저장 실패',
    });
    const currentPin = service.getActiveOnSitePin();

    await expect(service.refreshActiveOnSitePin()).rejects.toThrow('환경설정 저장 실패');
    expect(service.getActiveOnSitePin()).toBe(currentPin);
  });

  it('purges ghost rsvpVotes and attendance logs when members are removed or not present in members list', async () => {
    // Inject a ghost vote for a member who does not exist in service.members
    const scheduleId = 'sch_20261022';
    const ghostVote: RSVPVote = {
      id: 'v_ghost_test',
      scheduleId,
      memberId: 'mem_ghost_9999',
      memberName: '유령단원',
      part: '소프라노',
      status: 'ATTEND',
      timestamp: new Date().toISOString(),
    };

    // Before registering in members, getRSVPVotes must exclude ghost
    // Note: getRSVPVotes uses an inner join with this.members
    const votesBefore = service.getRSVPVotes(scheduleId);
    expect(votesBefore.some((v) => v.memberName === '유령단원')).toBe(false);

    // After member is properly registered via addMember, vote becomes visible
    await addMemberConfirmed({
      id: 'mem_ghost_9999',
      name: '유령단원',
      part: '소프라노',
      phoneLast4: '1234',
      role: 'MEMBER',
      createdAt: '2026-10-01',
      status: 'ACTIVE',
      joinedAt: '2026-10-01',
      memberStatus: '정단원',
      note: '',
    });
    // Add vote explicitly now
    (service as unknown as { rsvpVotes: RSVPVote[] }).rsvpVotes.push(ghostVote);
    const votesAfter = service.getRSVPVotes(scheduleId);
    expect(votesAfter.some((v) => v.memberName === '유령단원')).toBe(true);
  });

  it('supports dynamic state projection when member transitions from 정단원 to 휴단원 and back to 정단원', async () => {
    const memberId = 'mem_transition_test';
    const scheduleId = 'sch_20261029';

    // 1. Register active member as 정단원
    await addMemberConfirmed({
      id: memberId,
      name: '상태변화단원',
      part: '테너',
      phoneLast4: '5678',
      role: 'MEMBER',
      createdAt: '2026-01-01',
      status: 'ACTIVE',
      joinedAt: '2026-01-01',
      memberStatus: '정단원',
      note: '',
    });

    const sch: import('../types/rollbook').Schedule = {
      id: scheduleId,
      title: '미래 정기연습',
      date: '2026-10-29',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '문콰이어 연습실',
      category: '정기연습',
      targetAudienceType: 'ALL',
    };
    await service.addSchedule(sch);

    // Member submits ATTEND vote
    await service.submitRSVP({
      id: 'vote_trans_1',
      scheduleId,
      memberId,
      memberName: '상태변화단원',
      part: '테너',
      status: 'ATTEND',
      timestamp: new Date().toISOString(),
    });

    // As 정단원: isMemberRequiredForSchedule should be true
    const member1 = service.getMembers().find((m) => m.id === memberId)!;
    const { isMemberRequiredForSchedule } = await import('../utils/attendanceStats');
    expect(isMemberRequiredForSchedule(member1, sch.date, sch)).toBe(true);

    // 2. Admin changes status to '휴단원'
    await service.updateMember(memberId, { memberStatus: '휴단원' });
    const member2 = service.getMembers().find((m) => m.id === memberId)!;
    expect(isMemberRequiredForSchedule(member2, sch.date, sch)).toBe(false);

    // Vote is still preserved in append-only storage
    const votes = service.getRSVPVotes(scheduleId);
    expect(votes.some((v) => v.memberId === memberId && v.status === 'ATTEND')).toBe(true);

    // 3. Admin switches member back to '정단원' (복단)
    await service.updateMember(memberId, { memberStatus: '정단원' });
    const member3 = service.getMembers().find((m) => m.id === memberId)!;
    expect(isMemberRequiredForSchedule(member3, sch.date, sch)).toBe(true);
  });

  it('원격 시트 동기화 시 로컬 전용 잔류 데이터를 부활시키지 않고 시트 원본(SSOT)을 100% 그대로 반영한다', async () => {
    service.updateConfig({ sheetsWebAppUrl: 'https://script.google.com/test' });

    // 로컬에만 있던 임시 데이터 추가
    await addMemberConfirmed({
      id: 'mem_local_zombie',
      name: '로컬잔류단원',
      part: '베이스',
      phone: '010-1234-5678',
      phoneLast4: '5678',
      role: 'MEMBER',
      createdAt: '2026-01-01 00:00:00',
      status: 'ACTIVE',
      joinedAt: '2026-01-01',
      memberStatus: '정단원',
      note: '',
    });

    // 원격 시트에는 '이재연' 1명만 존재하고 로컬 잔류 단원이나 가짜 데이터가 없는 상태
    vi.spyOn(globalThis, 'fetch').mockImplementationOnce(() =>
      Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve({
            success: true,
            data: {
              members: [
                {
                  id: 'mem_sheet_real',
                  name: '이재연',
                  part: '베이스',
                  phone: '010-9999-8888',
                  phoneLast4: '8888',
                  role: 'MEMBER',
                  status: 'ACTIVE',
                  joinedAt: '2026-01-01',
                  memberStatus: '정단원',
                },
              ],
              schedules: [],
              rsvpVotes: [],
              logs: [],
              locations: [],
              memberHistory: [],
              programCards: [],
            },
          }),
      } as Response)
    );

    service.setBackend(createTestSupabaseBackend());
    await service.fetchRemoteData();

    const members = service.getMembers();
    expect(members).toHaveLength(1);
    expect(members[0].id).toBe('mem_sheet_real');
    expect(members[0].phone).toBe('010-9999-8888');
    expect(service.getSchedules()).toEqual([]);
    expect(service.getLocationPresets()).toEqual([]);
    expect(service.getProgramCards()).toEqual([]);
  });

  it('출석 로그와 사전투표의 기본 타임스탬프가 한국 표준시(KST: YYYY-MM-DD HH:mm:ss) 형식으로 기록된다', async () => {
    const { getKSTTimestampString } = await import('../utils/date');
    const kstNow = getKSTTimestampString();

    const log = await service.addCheckInLog({
      id: 'log_kst_test',
      timestamp: kstNow,
      scheduleId: 'sch_test',
      memberId: 'mem_test',
      memberName: '단원',
      part: '소프라노',
      authMethod: 'QR_WEB_CAM',
      isVerifiedLocation: true,
    });

    expect(log.timestamp).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(log.timestamp.includes('T')).toBe(false);
    expect(log.timestamp.endsWith('Z')).toBe(false);
  });

  it('단원 삭제 시 활동 로그가 있으면 status=DELETED 로 소프트 삭제하고, 일반 getMembers 목록에서 제외하되 역대 로그는 보존한다', async () => {
    const testMemberId = 'mem_soft_del_test';
    await addMemberConfirmed({
      id: testMemberId,
      name: '소프트삭제단원',
      part: '테너',
      phoneLast4: '9999',
      role: 'MEMBER',
      createdAt: '2026-10-01 10:00:00',
      status: 'ACTIVE',
      joinedAt: '2026-10-01',
      memberStatus: '정단원',
      note: '',
    });

    // 출석 로그 1건 추가
    await service.addCheckInLog({
      id: 'log_del_test',
      scheduleId: 'sch_20261001',
      memberId: testMemberId,
      memberName: '소프트삭제단원',
      part: '테너',
      timestamp: '2026-10-01 19:30:00',
      authMethod: 'QR_WEB_CAM',
      isVerifiedLocation: true,
    });

    // 삭제 실행
    await service.deleteMember(testMemberId);

    // 일반 목록에서는 숨김 처리됨
    const activeList = service.getMembers();
    expect(activeList.some((m) => m.id === testMemberId)).toBe(false);

    // includeDeleted=true 시 보존되어 있음 확인
    const allList = service.getMembers(false, true);
    const softDeleted = allList.find((m) => m.id === testMemberId);
    expect(softDeleted).toBeDefined();
    expect(softDeleted?.status).toBe('DELETED');

    // 과거 출석 원천 로그는 100% 보존됨
    const logs = service.getLogs('sch_20261001');
    expect(logs.some((l) => l.memberId === testMemberId)).toBe(true);
  });

  it('출석 기록이 있는 일정은 삭제하지 않고 서버 거부 문구를 보존한다', async () => {
    const targetScheduleId = 'sch_20261001';
    await expect(service.deleteSchedule(targetScheduleId)).rejects.toThrow(
      '출석·투표 기록이 있는 일정은 삭제할 수 없어요. 보관하거나 취소해 주세요.'
    );

    const schedule = service.getSchedules().find((s) => s.id === targetScheduleId);
    expect(schedule).toBeDefined();
    expect(schedule?.isCancelled).toBeFalsy();
  });

  it('forceHardDelete=true does not bypass the record guard', async () => {
    const targetScheduleId = 'sch_20261001';
    await expect(service.deleteSchedule(targetScheduleId, true)).rejects.toThrow(
      '출석·투표 기록이 있는 일정은 삭제할 수 없어요. 보관하거나 취소해 주세요.'
    );

    const schedule = service.getSchedules().find((s) => s.id === targetScheduleId);
    expect(schedule).toBeDefined();
  });

  describe('단원용 일정 노출 범위 (visibility)', () => {
    const hiddenBass = {
      id: 'sch_hidden_bass',
      title: '베이스 파트연습',
      date: '2026-11-05',
      startTime: '19:30',
      endTime: '21:00',
      locationName: '연습실',
      category: '추가연습',
      visibility: 'TARGETS_ONLY' as const,
      targetAudienceType: 'PARTS' as const,
      targetParts: ['베이스' as const],
    };

    const memberOf = (part: string) => service.getMembers().find((m) => m.part === part)!;

    it('대상이 아닌 단원의 목록에서는 숨기고 관리자 목록(getSchedules)에는 남긴다', async () => {
      await service.addSchedule(hiddenBass);
      const soprano = memberOf('소프라노');
      const bass = memberOf('베이스');

      expect(service.getSchedulesForMember(soprano.id).some((s) => s.id === hiddenBass.id)).toBe(false);
      expect(service.getSchedulesForMember(bass.id).some((s) => s.id === hiddenBass.id)).toBe(true);
      expect(service.getSchedules().some((s) => s.id === hiddenBass.id)).toBe(true);
    });

    it('노출 범위가 없는 기존 일정은 모든 단원에게 그대로 보인다', () => {
      const soprano = memberOf('소프라노');
      expect(service.getSchedulesForMember(soprano.id)).toHaveLength(service.getSchedules().length);
    });

    it('대상이 아니어도 이미 출석 기록이 있으면 본인 목록에 보인다', async () => {
      await service.addSchedule(hiddenBass);
      const soprano = memberOf('소프라노');
      await service.addCheckInLog({
        id: 'log_hidden_manual',
        timestamp: '2026-11-05T19:30:00',
        scheduleId: hiddenBass.id,
        memberId: soprano.id,
        memberName: soprano.name,
        part: soprano.part,
        authMethod: 'MANUAL_BY_ADMIN',
        isVerifiedLocation: true,
        adminNote: '관리자 수동 출석 인정',
      });

      expect(service.getSchedulesForMember(soprano.id).some((s) => s.id === hiddenBass.id)).toBe(true);
    });

    it('단원을 확인할 수 없으면(프로필 없음) 숨김 일정은 보이지 않는다', async () => {
      await service.addSchedule(hiddenBass);
      expect(service.getSchedulesForMember(undefined).some((s) => s.id === hiddenBass.id)).toBe(false);
    });
  });

  describe('Realtime Event Merging', () => {
    it('mergeRealtimeAttendanceLog appends new log, ignores duplicate, and notifies sync listeners', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);

      const log = {
        id: 'log_rt_test_1',
        timestamp: '2026-11-19 19:30:00',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        authMethod: 'QR_WEB_CAM' as const,
        isVerifiedLocation: true,
      };

      service.mergeRealtimeAttendanceLog(log);

      expect(service.getLogs('sch_20261105')).toEqual(
        expect.arrayContaining([expect.objectContaining({ id: 'log_rt_test_1' })])
      );
      expect(syncListener).toHaveBeenCalledTimes(1);

      // Attempt duplicate merge
      service.mergeRealtimeAttendanceLog(log);
      expect(syncListener).toHaveBeenCalledTimes(1);

      unsub();
    });

    it('mergeRealtimeCommentEvent appends comment event, ignores duplicate, and notifies sync listeners', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);

      const commentEvent = {
        id: 'cmt_rt_test_1',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        action: 'CREATE' as const,
        text: '실시간 댓글 테스트입니다',
        timestamp: '2026-11-19 19:31:00',
      };

      service.mergeRealtimeCommentEvent(commentEvent);

      const comments = service.getComments('sch_20261105');
      expect(comments.some((c) => c.id === 'cmt_rt_test_1')).toBe(true);
      expect(syncListener).toHaveBeenCalledTimes(1);

      // Attempt duplicate merge
      service.mergeRealtimeCommentEvent(commentEvent);
      expect(syncListener).toHaveBeenCalledTimes(1);

      unsub();
    });

    it('mergeRealtimeRsvpVote handles INSERT, UPDATE, and DELETE actions', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);

      // INSERT
      service.mergeRealtimeRsvpVote('INSERT', {
        id: 'rsvp_rt_1',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        status: 'ATTEND',
        timestamp: '2026-11-19 10:00:00',
      });

      expect(service.getRSVPVotes('sch_20261105').find((v) => v.memberId === 'mem_s01')?.status).toBe(
        'ATTEND'
      );
      expect(syncListener).toHaveBeenCalledTimes(1);

      // UPDATE
      service.mergeRealtimeRsvpVote('UPDATE', {
        id: 'rsvp_rt_1',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        status: 'ABSENT',
        reason: '개인 사정',
        timestamp: '2026-11-19 12:00:00',
      });

      const updated = service.getRSVPVotes('sch_20261105').find((v) => v.memberId === 'mem_s01');
      expect(updated?.status).toBe('ABSENT');
      expect(updated?.reason).toBe('개인 사정');
      expect(syncListener).toHaveBeenCalledTimes(2);

      // DELETE
      service.mergeRealtimeRsvpVote('DELETE', null, {
        id: 'rsvp_rt_1',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        status: 'ABSENT',
        timestamp: '2026-11-19 12:00:00',
      });

      expect(
        service.getRSVPVotes('sch_20261105').some((v) => v.memberId === 'mem_s01')
      ).toBe(false);
      expect(syncListener).toHaveBeenCalledTimes(3);

      unsub();
    });

    it('mergeRealtimeAttendanceLog handles INSERT, UPDATE, and DELETE actions without poisoning lastSyncedAt', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);
      const initialSyncedAt = service.getSyncState().lastSyncedAt;

      // INSERT
      service.mergeRealtimeAttendanceLog('INSERT', {
        id: 'log_rt_2',
        timestamp: '2026-11-19 19:30:00',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        authMethod: 'QR_WEB_CAM',
        isVerifiedLocation: true,
      });

      expect(service.getLogs('sch_20261105').some((l) => l.id === 'log_rt_2')).toBe(true);
      expect(syncListener).toHaveBeenCalledTimes(1);
      expect(service.getSyncState().lastSyncedAt).toBe(initialSyncedAt);

      // UPDATE
      service.mergeRealtimeAttendanceLog('UPDATE', {
        id: 'log_rt_2',
        timestamp: '2026-11-19 19:35:00',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        authMethod: 'MANUAL_PIN',
        isVerifiedLocation: true,
        adminNote: '지각 처리',
      });

      const updated = service.getLogs('sch_20261105').find((l) => l.id === 'log_rt_2');
      expect(updated?.authMethod).toBe('MANUAL_PIN');
      expect(updated?.adminNote).toBe('지각 처리');
      expect(syncListener).toHaveBeenCalledTimes(2);

      // DELETE
      service.mergeRealtimeAttendanceLog('DELETE', null, {
        id: 'log_rt_2',
        timestamp: '2026-11-19 19:35:00',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        authMethod: 'MANUAL_PIN',
        isVerifiedLocation: true,
      });

      expect(service.getLogs('sch_20261105').some((l) => l.id === 'log_rt_2')).toBe(false);
      expect(syncListener).toHaveBeenCalledTimes(3);

      unsub();
    });

    it('mergeRealtimeCommentEvent handles INSERT, UPDATE, and DELETE actions without poisoning lastSyncedAt', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);
      const initialSyncedAt = service.getSyncState().lastSyncedAt;

      // INSERT
      service.mergeRealtimeCommentEvent('INSERT', {
        id: 'cmt_rt_2',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        action: 'CREATE',
        text: '첫 댓글',
        timestamp: '2026-11-19 19:31:00',
      });

      expect(service.getComments('sch_20261105').some((c) => c.id === 'cmt_rt_2')).toBe(true);
      expect(syncListener).toHaveBeenCalledTimes(1);
      expect(service.getSyncState().lastSyncedAt).toBe(initialSyncedAt);

      // UPDATE
      service.mergeRealtimeCommentEvent('UPDATE', {
        id: 'cmt_rt_2',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        action: 'CREATE',
        text: '수정된 댓글',
        timestamp: '2026-11-19 19:35:00',
      });

      expect(service.getComments('sch_20261105').find((c) => c.id === 'cmt_rt_2')?.text).toBe('수정된 댓글');
      expect(syncListener).toHaveBeenCalledTimes(2);

      // DELETE
      service.mergeRealtimeCommentEvent('DELETE', null, {
        id: 'cmt_rt_2',
        scheduleId: 'sch_20261105',
        memberId: 'mem_s01',
        memberName: '김소프',
        part: '소프라노',
        action: 'DELETE',
        timestamp: '2026-11-19 19:40:00',
      });

      expect(service.getComments('sch_20261105').some((c) => c.id === 'cmt_rt_2')).toBe(false);
      expect(syncListener).toHaveBeenCalledTimes(3);

      unsub();
    });

    it('mergeRealtimeSchedule handles INSERT, UPDATE, and DELETE actions', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);

      // INSERT
      service.mergeRealtimeSchedule('INSERT', {
        id: 'sch_rt_1',
        title: '실시간 생성 일정',
        date: '2026-11-25',
        startTime: '19:30',
        endTime: '21:30',
        locationName: '연습실',
        category: '정기연습',
      });

      expect(service.getSchedules().some((s) => s.id === 'sch_rt_1')).toBe(true);
      expect(syncListener).toHaveBeenCalledTimes(1);

      // UPDATE
      service.mergeRealtimeSchedule('UPDATE', {
        id: 'sch_rt_1',
        title: '실시간 수정 일정',
        date: '2026-11-25',
        startTime: '20:00',
        endTime: '22:00',
        locationName: '연습실',
        category: '정기연습',
      });

      expect(service.getSchedules().find((s) => s.id === 'sch_rt_1')?.title).toBe('실시간 수정 일정');
      expect(syncListener).toHaveBeenCalledTimes(2);

      // DELETE
      service.mergeRealtimeSchedule('DELETE', null, {
        id: 'sch_rt_1',
        title: '실시간 수정 일정',
        date: '2026-11-25',
        startTime: '20:00',
        endTime: '22:00',
        locationName: '연습실',
        category: '정기연습',
      });

      expect(service.getSchedules().some((s) => s.id === 'sch_rt_1')).toBe(false);
      expect(syncListener).toHaveBeenCalledTimes(3);

      unsub();
    });

    it('mergeRealtimeMember handles INSERT, UPDATE, and DELETE actions', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);

      // INSERT
      service.mergeRealtimeMember('INSERT', {
        id: 'mem_rt_1',
        name: '실시간단원',
        part: '테너',
        phoneLast4: '1234',
        role: 'MEMBER',
        createdAt: '2026-11-20',
        status: 'ACTIVE',
      });

      expect(service.getMembers().some((m) => m.id === 'mem_rt_1')).toBe(true);
      expect(syncListener).toHaveBeenCalledTimes(1);

      // UPDATE
      service.mergeRealtimeMember('UPDATE', {
        id: 'mem_rt_1',
        name: '실시간수정단원',
        part: '베이스',
        phoneLast4: '1234',
        role: 'MEMBER',
        createdAt: '2026-11-20',
        status: 'ACTIVE',
      });

      expect(service.getMembers().find((m) => m.id === 'mem_rt_1')?.name).toBe('실시간수정단원');
      expect(service.getMembers().find((m) => m.id === 'mem_rt_1')?.part).toBe('베이스');
      expect(syncListener).toHaveBeenCalledTimes(2);

      // DELETE
      service.mergeRealtimeMember('DELETE', null, {
        id: 'mem_rt_1',
        name: '실시간수정단원',
        part: '베이스',
        phoneLast4: '1234',
        role: 'MEMBER',
        createdAt: '2026-11-20',
        status: 'ACTIVE',
      });

      expect(service.getMembers().some((m) => m.id === 'mem_rt_1')).toBe(false);
      expect(syncListener).toHaveBeenCalledTimes(3);

      unsub();
    });

    it('mergeRealtimeLocation handles INSERT, UPDATE, and DELETE actions', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);

      // INSERT
      service.mergeRealtimeLocation('INSERT', {
        id: 'loc_rt_1',
        name: '실시간연습실',
        latitude: 37.5,
        longitude: 127.0,
        radiusMeters: 100,
      });

      expect(service.getLocationPresets().some((l) => l.id === 'loc_rt_1')).toBe(true);
      expect(syncListener).toHaveBeenCalledTimes(1);

      // UPDATE
      service.mergeRealtimeLocation('UPDATE', {
        id: 'loc_rt_1',
        name: '실시간연습실_수정',
        latitude: 37.6,
        longitude: 127.1,
        radiusMeters: 150,
      });

      expect(service.getLocationPresets().find((l) => l.id === 'loc_rt_1')?.name).toBe('실시간연습실_수정');
      expect(syncListener).toHaveBeenCalledTimes(2);

      // DELETE
      service.mergeRealtimeLocation('DELETE', null, {
        id: 'loc_rt_1',
        name: '실시간연습실_수정',
        latitude: 37.6,
        longitude: 127.1,
        radiusMeters: 150,
      });

      expect(service.getLocationPresets().some((l) => l.id === 'loc_rt_1')).toBe(false);
      expect(syncListener).toHaveBeenCalledTimes(3);

      unsub();
    });

    it('mergeRealtimeProgramCard handles INSERT, UPDATE, and DELETE actions', () => {
      const syncListener = vi.fn();
      const unsub = service.subscribeSync(syncListener);

      // INSERT
      service.mergeRealtimeProgramCard('INSERT', {
        id: 'card_rt_1',
        title: '실시간카드',
        category: '정기연습',
        createdAt: '2026-11-20',
      });

      expect(service.getProgramCards().some((c) => c.id === 'card_rt_1')).toBe(true);
      expect(syncListener).toHaveBeenCalledTimes(1);

      // UPDATE
      service.mergeRealtimeProgramCard('UPDATE', {
        id: 'card_rt_1',
        title: '실시간카드_수정',
        category: '정기연습',
        createdAt: '2026-11-20',
      });

      expect(service.getProgramCards().find((c) => c.id === 'card_rt_1')?.title).toBe('실시간카드_수정');
      expect(syncListener).toHaveBeenCalledTimes(2);

      // DELETE
      service.mergeRealtimeProgramCard('DELETE', null, {
        id: 'card_rt_1',
        title: '실시간카드_수정',
        category: '정기연습',
        createdAt: '2026-11-20',
      });

      expect(service.getProgramCards().some((c) => c.id === 'card_rt_1')).toBe(false);
      expect(syncListener).toHaveBeenCalledTimes(3);

      unsub();
    });
  });

  describe('Admin PIN verification (no local fallback, server-issued tokens)', () => {
    afterEach(() => {
      clearAllAdminTokens();
    });

    it('rejects formerly hardcoded fallback PINs when the server cannot be reached', async () => {
      const supaService = new SheetsService(createTestSupabaseBackend());
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));

      for (const pin of ['1004', '1234', '2315', '2325']) {
        await expect(supaService.verifyAdminPin(pin)).rejects.toThrow();
        await expect(supaService.verifySuperAdminPin(pin)).rejects.toThrow();
      }
    });

    it('rejects when a network error prevents verification', async () => {
      const supaService = new SheetsService(
        new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' })
      );
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('offline'));

      await expect(supaService.verifyAdminPin('1004')).rejects.toThrow();
      expect(getAdminToken('admin')).toBeNull();
    });

    it('stores the server-issued token after a successful Supabase admin login', async () => {
      const supaService = new SheetsService(
        new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' })
      );
      const token = 'a'.repeat(64);
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({ success: true, message: 'ok', data: { token, tier: 'admin' } }),
          { status: 200 }
        )
      );

      await supaService.verifyAdminPin('777001');
      expect(getAdminToken('admin')).toBe(token);
      expect(getAdminToken('super')).toBeNull();
    });

    it('fails Supabase login when the server does not issue a token (migration not applied)', async () => {
      const supaService = new SheetsService(
        new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' })
      );
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ success: true, message: 'ok' }), { status: 200 })
      );

      await expect(supaService.verifySuperAdminPin('990011')).rejects.toThrow('세션');
      expect(getAdminToken('super')).toBeNull();
    });

    it('returns empty secrets instead of invented default PINs when the server refuses', async () => {
      const supaService = new SheetsService(
        new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' })
      );
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(
          JSON.stringify({ success: false, code: 'ADMIN_AUTH_REQUIRED', message: '관리자 인증이 필요합니다.' }),
          { status: 200 }
        )
      );

      const secrets = await supaService.getAdminSecrets();
      expect(secrets.adminPin).toBe('');
      expect(secrets.superAdminPin).toBe('');
    });
  });

  describe('Backend Decoupling & Supabase Active Mode', () => {
    it('isBackendActive and canSync return true for Supabase even if sheetsWebAppUrl is empty', () => {
      const supaBackend = new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' });
      const supaService = new SheetsService(supaBackend);
      supaService.updateConfig({ sheetsWebAppUrl: '' });

      expect(supaService.isBackendActive()).toBe(true);
      expect(supaService.canSync()).toBe(true);
    });

    it('isBackendActive and canSync reflect offline backend state', () => {
      const offlineService = new SheetsService(createOfflineBackend());

      expect(offlineService.isBackendActive()).toBe(false);
      expect(offlineService.canSync()).toBe(false);
    });

    it('Supabase backend fetches remote snapshot without requiring sheetsWebAppUrl', async () => {
      const supaBackend = new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' });
      const supaService = new SheetsService(supaBackend);
      supaService.updateConfig({ sheetsWebAppUrl: '' });

      vi.spyOn(supaBackend, 'requestSnapshot').mockResolvedValue({
        members: [{ id: 'mem_supa_1', name: '수파단원', part: '소프라노', phoneLast4: '1111', role: 'MEMBER', createdAt: '2026-11-20', status: 'ACTIVE' }],
        schedules: [],
        rsvpVotes: [],
        logs: [],
        locations: [],
        programCards: [],
      });

      const res = await supaService.fetchRemoteData();
      expect(res.success).toBe(true);
      expect(supaService.getMembers().some((m) => m.id === 'mem_supa_1')).toBe(true);
    });

    it('Supabase backend dispatches mutations without requiring sheetsWebAppUrl', async () => {
      const supaBackend = new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' });
      const supaService = new SheetsService(supaBackend);
      supaService.updateConfig({ sheetsWebAppUrl: '' });

      const callActionSpy = vi.spyOn(supaBackend, 'callAction').mockResolvedValue({ success: true });

      await supaService.addCheckInLog({
        id: 'log_supa_1',
        timestamp: '2026-11-20 19:30:00',
        scheduleId: 'sch_1',
        memberId: 'mem_1',
        memberName: '홍길동',
        part: '소프라노',
        authMethod: 'MANUAL_PIN',
        isVerifiedLocation: true,
      }, '1234');

      expect(callActionSpy).toHaveBeenCalledWith(
        'RECORD_ATTENDANCE',
        expect.objectContaining({ id: 'log_supa_1', checkInPin: '1234' })
      );
    });
  });

  describe('Practice Catalog & Media Management (P2a-04)', () => {

    it('refreshPracticeCatalog updates and caches catalog in Supabase mode', async () => {
      const supaBackend = new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' });
      const supaService = new SheetsService(supaBackend);

      vi.spyOn(supaService, 'sendToGoogleSheet').mockResolvedValue({
        success: true,
        data: {
          pieces: [{ id: 'p1', title: '아리랑', isArchived: false, createdAt: '2026-11-20', updatedAt: '2026-11-20' }],
          tracks: [{ id: 't1', pieceId: 'p1', label: 'MR', kind: 'MR', source: 'r2', orderIndex: 0, isArchived: false, createdAt: '2026-11-20', updatedAt: '2026-11-20' }],
          programPieces: [{ programId: 'card1', pieceId: 'p1', orderIndex: 0, isArchived: false }],
        },
      });

      const catalog = await supaService.refreshPracticeCatalog();
      expect(catalog.pieces).toHaveLength(1);
      expect(catalog.pieces[0].title).toBe('아리랑');
      expect(supaService.getPracticeCatalog().pieces).toHaveLength(1);
    });

    it('savePracticePiece throws error on failure and does not mutate local catalog', async () => {
      const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
        success: false,
        message: '서버 에러',
      });

      await expect(service.savePracticePiece({ title: '실패할 곡' })).rejects.toThrow('서버 에러');
      expect(service.getPracticeCatalog().pieces).toHaveLength(0);
      expect(sendSpy).toHaveBeenCalledWith('SAVE_PRACTICE_PIECE', expect.objectContaining({ title: '실패할 곡' }));
    });

    it('setPracticePieceArchived and setPracticeTrackArchived send archive actions only and never delete', async () => {
      const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({ success: true });

      // Seed local piece and track
      await service.savePracticePiece({ id: 'p1', title: '곡1' });
      await service.savePracticeTrack({ id: 't1', pieceId: 'p1', label: '트랙1' });

      await service.setPracticePieceArchived('p1', true);
      expect(sendSpy).toHaveBeenCalledWith('SET_PRACTICE_PIECE_ARCHIVED', { id: 'p1', isArchived: true });
      expect(service.getPracticeCatalog().pieces.find((p) => p.id === 'p1')?.isArchived).toBe(true);

      await service.setPracticeTrackArchived('t1', true);
      expect(sendSpy).toHaveBeenCalledWith('SET_PRACTICE_TRACK_ARCHIVED', { id: 't1', isArchived: true });
      expect(service.getPracticeCatalog().tracks.find((t) => t.id === 't1')?.isArchived).toBe(true);

      // Verify no DELETE actions were dispatched
      const actions = sendSpy.mock.calls.map((c) => c[0]);
      expect(actions.some((a) => a.includes('DELETE'))).toBe(false);
    });

    it('setProgramPieces and reorderPracticeTracks update local ordering upon server confirmation', async () => {
      vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({ success: true });

      await service.setProgramPieces('card1', ['p1', 'p2']);
      const catalog1 = service.getPracticeCatalog();
      expect(catalog1.programPieces.map((pp) => pp.pieceId)).toEqual(['p1', 'p2']);
      expect(catalog1.programPieces.map((pp) => pp.orderIndex)).toEqual([0, 1]);

      // Archive p1 by excluding it
      await service.setProgramPieces('card1', ['p2']);
      const catalog2 = service.getPracticeCatalog();
      expect(catalog2.programPieces.find((pp) => pp.pieceId === 'p1')?.isArchived).toBe(true);
      expect(catalog2.programPieces.find((pp) => pp.pieceId === 'p2')?.isArchived).toBe(false);

      // Reorder tracks
      await service.savePracticeTrack({ id: 't1', pieceId: 'p2', label: '1번', orderIndex: 0 });
      await service.savePracticeTrack({ id: 't2', pieceId: 'p2', label: '2번', orderIndex: 1 });

      await service.reorderPracticeTracks('p2', ['t2', 't1']);
      const tracks = service.getPracticeCatalog().tracks.filter((t) => t.pieceId === 'p2');
      expect(tracks.find((t) => t.id === 't2')?.orderIndex).toBe(0);
      expect(tracks.find((t) => t.id === 't1')?.orderIndex).toBe(1);
    });

    it('reorderPracticeTracks does not change local track order when server returns failure', async () => {
      vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({ success: true });
      await service.savePracticeTrack({ id: 't1', pieceId: 'p2', label: '1번', orderIndex: 0 });
      await service.savePracticeTrack({ id: 't2', pieceId: 'p2', label: '2번', orderIndex: 1 });

      // Server rejects due to duplicate tracks or other error
      vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
        success: false,
        message: '중복된 트랙이 있습니다.',
      });

      await expect(service.reorderPracticeTracks('p2', ['t2', 't2'])).rejects.toThrow(
        '중복된 트랙이 있습니다.'
      );

      const tracks = service.getPracticeCatalog().tracks.filter((t) => t.pieceId === 'p2');
      expect(tracks.find((t) => t.id === 't1')?.orderIndex).toBe(0);
      expect(tracks.find((t) => t.id === 't2')?.orderIndex).toBe(1);
    });

    it('savePracticePiece passes scoreStorageKey and scoreSizeBytes, savePracticeTrack passes sizeBytes', async () => {
      const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({ success: true });

      await service.savePracticePiece({
        id: 'p_media',
        title: '미디어 곡',
        scoreStorageKey: '2026/score/media1.pdf',
        scoreSizeBytes: 2048,
      });
      expect(sendSpy).toHaveBeenCalledWith(
        'SAVE_PRACTICE_PIECE',
        expect.objectContaining({
          scoreStorageKey: '2026/score/media1.pdf',
          scoreSizeBytes: 2048,
        })
      );

      await service.savePracticeTrack({
        id: 't_media',
        pieceId: 'p_media',
        label: '트랙1',
        sizeBytes: 10485760,
      });
      expect(sendSpy).toHaveBeenCalledWith(
        'SAVE_PRACTICE_TRACK',
        expect.objectContaining({
          sizeBytes: 10485760,
        })
      );
    });

    it('getMediaUsage parses usage stats on Supabase', async () => {
      const supaBackend = new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'anon-key' });
      const supaService = new SheetsService(supaBackend);
      vi.spyOn(supaService, 'sendToGoogleSheet').mockResolvedValue({
        success: true,
        data: {
          tracksBytes: 5000000,
          scoresBytes: 2000000,
          totalBytes: 7000000,
        },
      });

      const usage = await supaService.getMediaUsage();
      expect(usage).toEqual({
        tracksBytes: 5000000,
        scoresBytes: 2000000,
        totalBytes: 7000000,
      });
    });

    it('savePerformance, setPerformanceArchived and setPerformancePieces delegate to sendToGoogleSheet', async () => {
      const sendSpy = vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({ success: true, data: { id: 'perf_1' } });

      const res = await service.savePerformance({ title: '정기공연' });
      expect(res).toEqual({ success: true, id: 'perf_1' });
      expect(sendSpy).toHaveBeenCalledWith('SAVE_PERFORMANCE', { title: '정기공연' });

      await service.setPerformanceArchived('perf_1', true);
      expect(sendSpy).toHaveBeenCalledWith('SET_PERFORMANCE_ARCHIVED', { performanceId: 'perf_1', archived: true });

      await service.setPerformancePieces('perf_1', ['p1', 'p2']);
      expect(sendSpy).toHaveBeenCalledWith('SET_PERFORMANCE_PIECES', { performanceId: 'perf_1', pieceIds: ['p1', 'p2'] });
    });

    it('deletePerformance 성공 시 로컬 programCards에서 해당 performanceId를 undefined로 정리하고 스토리지에 저장한다', async () => {
      service.seedTestData({
        programCards: [
          {
            id: 'card_linked_1',
            title: '봄 연주회 카드',
            category: '연주',
            createdAt: '2026-12-18T00:00:00+09:00',
            performanceId: 'perf_del_1',
          },
          {
            id: 'card_linked_2',
            title: '가을 연주회 카드',
            category: '연주',
            createdAt: '2026-12-18T00:00:00+09:00',
            performanceId: 'perf_keep_2',
          },
          {
            id: 'card_unlinked',
            title: '일반 정기연습 카드',
            category: '정기연습',
            createdAt: '2026-12-18T00:00:00+09:00',
          },
        ],
      });

      const sendSpy = vi
        .spyOn(service, 'sendToGoogleSheet')
        .mockResolvedValue({ success: true, message: '' });

      await service.deletePerformance('perf_del_1');

      expect(sendSpy).toHaveBeenCalledWith('DELETE_PERFORMANCE', { performanceId: 'perf_del_1' });
      const cards = service.getProgramCards();
      expect(cards.find((c) => c.id === 'card_linked_1')?.performanceId).toBeUndefined();
      expect(cards.find((c) => c.id === 'card_linked_2')?.performanceId).toBe('perf_keep_2');
      expect(cards.find((c) => c.id === 'card_unlinked')?.performanceId).toBeUndefined();

      // 스토리지에도 정리된 상태가 반영되었는지 확인 (새 인스턴스 로드로 검증)
      const reloaded = new SheetsService(createOfflineBackend());
      expect(reloaded.getProgramCards().find((c) => c.id === 'card_linked_1')?.performanceId).toBeUndefined();
      expect(reloaded.getProgramCards().find((c) => c.id === 'card_linked_2')?.performanceId).toBe('perf_keep_2');
    });

    it('deletePerformance 실패 시 로컬 programCards의 performanceId를 유지한다', async () => {
      service.seedTestData({
        programCards: [
          {
            id: 'card_linked_fail',
            title: '삭제 실패 카드',
            category: '연주',
            createdAt: '2026-12-18T00:00:00+09:00',
            performanceId: 'perf_fail_1',
          },
        ],
      });

      vi.spyOn(service, 'sendToGoogleSheet').mockResolvedValue({
        success: false,
        message: '공연 삭제에 실패했습니다.',
      });

      await expect(service.deletePerformance('perf_fail_1')).rejects.toThrow('공연 삭제에 실패했습니다.');
      expect(service.getProgramCards().find((c) => c.id === 'card_linked_fail')?.performanceId).toBe('perf_fail_1');
    });
  });
});

