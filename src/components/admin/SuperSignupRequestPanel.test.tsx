import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  changeInput,
  clickEl,
  collectByTag,
  getTextContent,
  mountMockDom,
  type MountedTestRoot,
} from '../../__tests__/mockDom';
import type { SignupRequestRecord } from '../../services/memberSignupRequests';
import { sheetsService } from '../../services/sheets';
import { SuperAdminDashboard } from './SuperAdminDashboard';
import { SuperSignupRequestPanel } from './SuperSignupRequestPanel';

const SAMPLE_REQUESTS: SignupRequestRecord[] = [
  {
    id: 101,
    name: '박신입',
    phone: '010-1111-2222',
    part: '소프라노',
    gender: '여성',
    status: 'PENDING',
    memberStatus: '',
    memberId: null,
    createdAt: '2026-12-15 10:30:00',
    resolvedAt: null,
    resolvedNote: '',
  },
  {
    id: 102,
    name: '최승인',
    phone: '010-3333-4444',
    part: '테너',
    gender: '남성',
    status: 'APPROVED',
    memberStatus: '준단원',
    memberId: 'mem_20261215',
    createdAt: '2026-12-14 09:00:00',
    resolvedAt: '2026-12-14 10:00:00',
    resolvedNote: '',
  },
  {
    id: 103,
    name: '이보류',
    phone: '010-5555-6666',
    part: '알토',
    gender: '',
    status: 'CUSTOM_STATE',
    memberStatus: '',
    memberId: null,
    createdAt: '2026-12-13 08:00:00',
    resolvedAt: '2026-12-13 09:00:00',
    resolvedNote: '확인 필요',
  },
];

describe('SuperSignupRequestPanel & SuperAdminDashboard tab (Plan 26d R8)', () => {
  let mounted: MountedTestRoot;

  beforeEach(() => {
    vi.restoreAllMocks();
    mounted = mountMockDom();
  });

  afterEach(() => {
    mounted.cleanup();
  });

  it('splits pending/resolved, renders unknown status raw, approves with status & refreshRemoteData, and reports pendingCount', async () => {
    const listSpy = vi
      .spyOn(sheetsService, 'superListSignupRequests')
      .mockResolvedValue({ success: true, pendingCount: 1, requests: SAMPLE_REQUESTS });
    const approveSpy = vi
      .spyOn(sheetsService, 'superApproveSignupRequest')
      .mockResolvedValue({ success: true, memberId: 'mem_new_101' });
    const refreshSpy = vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    vi.spyOn(sheetsService, 'getMemberStatuses').mockReturnValue(['정단원', '준단원', '객원']);
    const onPendingCount = vi.fn();

    await act(async () => {
      mounted.root.render(<SuperSignupRequestPanel onPendingCount={onPendingCount} />);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(listSpy).toHaveBeenCalledTimes(1);
    expect(onPendingCount).toHaveBeenCalledWith(1);

    const text = getTextContent(mounted.container);
    expect(text).toContain('박신입');
    expect(text).toContain('010-1111-2222');
    expect(text).toContain('처리된 신청 (2)');
    // 처리된 신청은 기본 접힘
    expect(text).not.toContain('CUSTOM_STATE');

    // 펼치면 UNKNOWN 상태 원문 표시
    const toggleResolvedBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('처리된 신청 (2)')
    )!;
    act(() => clickEl(toggleResolvedBtn));
    const expandedText = getTextContent(mounted.container);
    expect(expandedText).toContain('최승인');
    expect(expandedText).toContain('승인');
    expect(expandedText).toContain('CUSTOM_STATE');

    // 승인 버튼 클릭 -> 인라인 단원 상태 선택 -> 승인 확정
    const approveBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '승인'
    )!;
    act(() => clickEl(approveBtn));

    const defaultChip = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '준단원'
    )!;
    expect(defaultChip.getAttribute('aria-pressed')).toBe('true');

    const regularChip = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '정단원'
    )!;
    act(() => clickEl(regularChip));

    const confirmApproveBtn = collectByTag(mounted.container, 'button').find(
      (b) => getTextContent(b).trim() === '승인 확정'
    )!;
    await act(async () => {
      clickEl(confirmApproveBtn);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(approveSpy).toHaveBeenCalledWith(101, '정단원');
    expect(refreshSpy).toHaveBeenCalledWith({ force: true });
    expect(listSpy).toHaveBeenCalledTimes(2);
  });

  it('handles reject flow, ALREADY_RESOLVED, NAME_TAKEN, and empty pending list', async () => {
    const listSpy = vi
      .spyOn(sheetsService, 'superListSignupRequests')
      .mockResolvedValueOnce({ success: true, pendingCount: 1, requests: [SAMPLE_REQUESTS[0]] })
      .mockResolvedValueOnce({ success: true, pendingCount: 1, requests: [SAMPLE_REQUESTS[0]] })
      .mockResolvedValueOnce({ success: true, pendingCount: 0, requests: [] });
    vi.spyOn(sheetsService, 'superApproveSignupRequest').mockResolvedValueOnce({
      success: false,
      code: 'NAME_TAKEN',
      message: '중복',
    });
    const rejectSpy = vi
      .spyOn(sheetsService, 'superRejectSignupRequest')
      .mockResolvedValueOnce({ success: false, code: 'ALREADY_RESOLVED', message: '이미 처리됨' })
      .mockResolvedValueOnce({ success: true });
    const refreshSpy = vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);

    await act(async () => {
      mounted.root.render(<SuperSignupRequestPanel />);
      await Promise.resolve();
    });

    // NAME_TAKEN on approve
    act(() =>
      clickEl(collectByTag(mounted.container, 'button').find((b) => getTextContent(b).trim() === '승인')!)
    );
    await act(async () => {
      clickEl(
        collectByTag(mounted.container, 'button').find((b) => getTextContent(b).trim() === '승인 확정')!
      );
      await Promise.resolve();
    });
    expect(getTextContent(mounted.container)).toContain(
      '같은 이름의 단원이 이미 있어 승인할 수 없습니다. 거절하거나 운영진이 정리해 주세요.'
    );

    // Cancel approve -> open reject -> ALREADY_RESOLVED reloads
    act(() =>
      clickEl(collectByTag(mounted.container, 'button').find((b) => getTextContent(b).trim() === '취소')!)
    );
    act(() =>
      clickEl(collectByTag(mounted.container, 'button').find((b) => getTextContent(b).trim() === '거절')!)
    );
    const noteInput = collectByTag(mounted.container, 'input').find(
      (i) => i.getAttribute('id') === 'srp-reject-note-101'
    )!;
    act(() => changeInput(noteInput, '연락처 확인 불가'));
    await act(async () => {
      clickEl(
        collectByTag(mounted.container, 'button').find((b) => getTextContent(b).trim() === '거절 확정')!
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(rejectSpy).toHaveBeenNthCalledWith(1, 101, '연락처 확인 불가');
    expect(getTextContent(mounted.container)).toContain('이미 처리된 신청입니다.');

    // Reject succeeds -> reloads empty list without refreshRemoteData
    act(() =>
      clickEl(collectByTag(mounted.container, 'button').find((b) => getTextContent(b).trim() === '거절')!)
    );
    await act(async () => {
      clickEl(
        collectByTag(mounted.container, 'button').find((b) => getTextContent(b).trim() === '거절 확정')!
      );
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(listSpy).toHaveBeenCalledTimes(3);
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(getTextContent(mounted.container)).toContain('대기 중인 가입 신청이 없습니다.');
  });

  it('SuperAdminDashboard opens 가입 신청 tab and displays pending count badge', async () => {
    vi.spyOn(sheetsService, 'superListSignupRequests').mockResolvedValue({
      success: true,
      pendingCount: 3,
      requests: [SAMPLE_REQUESTS[0]],
    });

    act(() => {
      mounted.root.render(
        <SuperAdminDashboard onBackToHome={vi.fn()} onDataChanged={vi.fn()} />
      );
    });

    const tabBtn = collectByTag(mounted.container, 'button').find((b) =>
      getTextContent(b).includes('가입 신청')
    )!;
    expect(tabBtn).toBeDefined();

    await act(async () => {
      clickEl(tabBtn);
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(getTextContent(mounted.container)).toContain('가입 신청 관리');
    expect(getTextContent(tabBtn)).toContain('3');
  });
});
