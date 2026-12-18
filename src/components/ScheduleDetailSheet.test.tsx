import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { ScheduleDetailSheet } from './ScheduleDetailSheet';
import { sheetsService } from '../services/sheets';
import type { LocationPreset, Member, RawAttendanceLog, RSVPVote, Schedule } from '../types/rollbook';

class MockElement {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  childNodes: any[] = [];
  style: any = {};
  ownerDocument: any;
  textContent = '';

  constructor(tag = 'DIV') {
    this.nodeName = tag;
    this.tagName = tag;
    this.ownerDocument = (globalThis as any).document;
  }

  appendChild(child: any) {
    this.childNodes.push(child);
    return child;
  }

  removeChild(child: any) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    return child;
  }

  insertBefore(child: any) {
    this.childNodes.push(child);
    return child;
  }

  addEventListener() {}
  removeEventListener() {}
  setAttribute() {}
  removeAttribute() {}
  focus() {}
  querySelectorAll() {
    return [];
  }
}

function findNodes(root: any, predicate: (node: any) => boolean): any[] {
  const result: any[] = [];
  if (!root) return result;
  if (predicate(root)) result.push(root);
  if (root.childNodes) {
    for (const child of root.childNodes) {
      result.push(...findNodes(child, predicate));
    }
  }
  return result;
}

function getAllText(node: any): string {
  if (!node) return '';
  let str = '';
  if (node.textContent) str += node.textContent;
  if (node.nodeType === 3 && node.nodeValue) str += node.nodeValue;
  if (node.childNodes) {
    for (const c of node.childNodes) {
      str += getAllText(c);
    }
  }
  return str;
}

function clickNode(node: any) {
  const reactPropsKey = Object.keys(node).find((k) => k.startsWith('__reactProps'));
  if (reactPropsKey && typeof node[reactPropsKey]?.onClick === 'function') {
    node[reactPropsKey].onClick({ preventDefault: () => {}, stopPropagation: () => {} });
  } else if (typeof node.onclick === 'function') {
    node.onclick({ preventDefault: () => {}, stopPropagation: () => {} });
  }
}

describe('ScheduleDetailSheet Component', () => {
  const mockMember: Member = {
    id: 'mem_01',
    name: '김하은',
    part: '소프라노',
    phoneLast4: '1234',
    role: 'MEMBER',
    status: 'ACTIVE',
    createdAt: '2026-01-01',
    joinedAt: '2026-01-01',
  };

  const mockSchedules: Schedule[] = [
    {
      id: 'sch_multi_1',
      title: '파트 연습',
      category: '추가연습',
      date: '2026-11-20',
      startTime: '17:00',
      endTime: '18:30',
      locationName: '문콰이어 제1연습실',
      targetLat: 37.5665,
      targetLon: 126.978,
    },
    {
      id: 'sch_multi_2',
      title: '정기 연습',
      category: '정기연습',
      date: '2026-11-20',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '문콰이어 제1연습실',
      targetLat: 37.5665,
      targetLon: 126.978,
    },
  ];

  it('renders single schedule directly with dialog role and aria attributes', () => {
    const single = [mockSchedules[0]];
    const html = renderToString(
      <ScheduleDetailSheet
        isOpen={true}
        date="2026-11-20"
        schedules={single}
        member={mockMember}
        onClose={() => {}}
      />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('파트 연습');
    expect(html).toContain('17:00 ~ 18:30');
    expect(html).toContain('문콰이어 제1연습실');
  });

  it('renders multi-schedule picker list when 2+ schedules exist without scheduleId', () => {
    const html = renderToString(
      <ScheduleDetailSheet
        isOpen={true}
        date="2026-11-20"
        schedules={mockSchedules}
        member={mockMember}
        onClose={() => {}}
      />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('해당 일자에 2개의 일정이 있습니다');
    expect(html).toContain('파트 연습');
    expect(html).toContain('정기 연습');
  });

  it('renders specific schedule directly when scheduleId is provided', () => {
    const html = renderToString(
      <ScheduleDetailSheet
        isOpen={true}
        date="2026-11-20"
        scheduleId="sch_multi_2"
        schedules={mockSchedules}
        member={mockMember}
        onClose={() => {}}
      />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('정기 연습');
    expect(html).toContain('19:30 ~ 21:30');
    expect(html).not.toContain('해당 일자에 2개의 일정이 있습니다');
  });

  it('displays "볼 수 없는 일정입니다" when unknown scheduleId is passed', () => {
    const html = renderToString(
      <ScheduleDetailSheet
        isOpen={true}
        date="2026-11-20"
        scheduleId="non_existent_id"
        schedules={mockSchedules}
        member={mockMember}
        onClose={() => {}}
      />
    );

    expect(html).toContain('볼 수 없는 일정입니다');
  });

  it('renders nothing when isOpen is false', () => {
    const html = renderToString(
      <ScheduleDetailSheet
        isOpen={false}
        date="2026-11-20"
        schedules={mockSchedules}
        member={mockMember}
        onClose={() => {}}
      />
    );

    expect(html).toBe('');
  });

  it('has close button with >= 44px min touch target and aria-label', () => {
    const html = renderToString(
      <ScheduleDetailSheet
        isOpen={true}
        date="2026-11-20"
        schedules={mockSchedules}
        member={mockMember}
        onClose={() => {}}
      />
    );

    expect(html).toMatch(/aria-label="닫기"[^>]*style="[^"]*min-width:44px[^"]*min-height:44px/);
  });

  it('preserves single schedule direct render across new array reference rerenders', () => {
    const single = [mockSchedules[0]];
    const html1 = renderToString(
      <ScheduleDetailSheet
        isOpen={true}
        date="2026-11-20"
        schedules={single}
        member={mockMember}
        onClose={() => {}}
      />
    );
    expect(html1).toContain('파트 연습');

    // Rerender with a completely fresh array instance (e.g. from Realtime)
    const newRef = [...single];
    const html2 = renderToString(
      <ScheduleDetailSheet
        isOpen={true}
        date="2026-11-20"
        schedules={newRef}
        member={mockMember}
        onClose={() => {}}
      />
    );
    expect(html2).toContain('파트 연습');
  });

  describe('interactive multi-schedule selection preservation across rerenders (N3)', () => {
    let container: MockElement;
    let root: any;

    beforeEach(() => {
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
      (globalThis as any).Element = MockElement;
      (globalThis as any).HTMLElement = MockElement;
      (globalThis as any).HTMLIFrameElement = class extends MockElement {};

      const storageMap = new Map<string, string>();
      vi.stubGlobal('localStorage', {
        getItem: (key: string) => storageMap.get(key) ?? null,
        setItem: (key: string, val: string) => storageMap.set(key, val),
        removeItem: (key: string) => storageMap.delete(key),
        clear: () => storageMap.clear(),
      });

      const mockDoc = {
        nodeType: 9,
        nodeName: '#document',
        documentElement: new MockElement('HTML'),
        body: new MockElement('BODY'),
        createElement: (tag: string) => new MockElement(tag.toUpperCase()),
        createElementNS: (_: any, tag: string) => new MockElement(tag.toUpperCase()),
        createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text, ownerDocument: mockDoc }),
        createComment: () => ({ nodeType: 8, ownerDocument: mockDoc }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        activeElement: null,
        visibilityState: 'visible',
      };

      const mockWin = {
        document: mockDoc,
        Element: MockElement,
        HTMLElement: MockElement,
        HTMLIFrameElement: MockElement,
        matchMedia: vi.fn(() => ({
          matches: false,
          addListener: vi.fn(),
          removeListener: vi.fn(),
        })),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
      };
      (mockDoc as any).defaultView = mockWin;

      vi.stubGlobal('document', mockDoc);
      vi.stubGlobal('window', mockWin);

      container = new MockElement('DIV');
      root = createRoot(container as any);
    });

    afterEach(() => {
      act(() => {
        root?.unmount();
      });
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('keeps the user-picked schedule when schedules are re-sent as a new array', async () => {
      // 1. 같은 날짜에 일정 2개를 넘겨 렌더 → 목록이 보임
      await act(async () => {
        root.render(
          <ScheduleDetailSheet
            isOpen={true}
            date="2026-11-20"
            schedules={mockSchedules}
            member={mockMember}
            onClose={() => {}}
          />
        );
      });

      let text = getAllText(container);
      expect(text).toContain('해당 일자에 2개의 일정이 있습니다');
      expect(text).toContain('파트 연습');
      expect(text).toContain('정기 연습');

      // 2. 두 번째 일정 버튼 클릭 → 두 번째 일정 상세가 보임
      const buttons = findNodes(container, (n) => n.tagName === 'BUTTON');
      const secondScheduleBtn = buttons.find((btn) => getAllText(btn).includes('정기 연습'));
      expect(secondScheduleBtn).toBeDefined();

      await act(async () => {
        clickNode(secondScheduleBtn);
      });

      text = getAllText(container);
      expect(text).toContain('정기 연습');
      expect(text).toContain('19:30 ~ 21:30');
      expect(text).not.toContain('해당 일자에 2개의 일정이 있습니다');

      // 3. 같은 내용의 새 배열([...schedules])로 다시 렌더 → 여전히 두 번째 일정 상세가 보임
      const newArrayRef = [...mockSchedules];
      await act(async () => {
        root.render(
          <ScheduleDetailSheet
            isOpen={true}
            date="2026-11-20"
            schedules={newArrayRef}
            member={mockMember}
            onClose={() => {}}
          />
        );
      });

      text = getAllText(container);
      expect(text).toContain('정기 연습');
      expect(text).toContain('19:30 ~ 21:30');
      expect(text).not.toContain('해당 일자에 2개의 일정이 있습니다');
    });

    it('returns to the list when the picked schedule disappears', async () => {
      // 1. 일정 2개로 렌더 후 두 번째 일정 선택
      await act(async () => {
        root.render(
          <ScheduleDetailSheet
            isOpen={true}
            date="2026-11-20"
            schedules={mockSchedules}
            member={mockMember}
            onClose={() => {}}
          />
        );
      });

      const buttons = findNodes(container, (n) => n.tagName === 'BUTTON');
      const secondScheduleBtn = buttons.find((btn) => getAllText(btn).includes('정기 연습'));
      expect(secondScheduleBtn).toBeDefined();

      await act(async () => {
        clickNode(secondScheduleBtn);
      });

      let text = getAllText(container);
      expect(text).toContain('정기 연습');

      // 2. 두 번째를 뺀 배열(일정 1개만 남음)로 다시 렌더 → 남은 1개의 상세가 보임(일정이 1개면 바로 상세라는 기존 규칙)
      const singleRemaining = [mockSchedules[0]];
      await act(async () => {
        root.render(
          <ScheduleDetailSheet
            isOpen={true}
            date="2026-11-20"
            schedules={singleRemaining}
            member={mockMember}
            onClose={() => {}}
          />
        );
      });

      text = getAllText(container);
      expect(text).toContain('파트 연습');
      expect(text).toContain('17:00 ~ 18:30');
      expect(text).not.toContain('정기 연습');
      expect(text).not.toContain('해당 일자에 2개의 일정이 있습니다');
    });
  });

  describe('CTA & location guide boundary cases (A-1)', () => {
    const todaySchedule: Schedule = {
      id: 'sch_today_a1',
      title: '정기연습',
      category: '정기연습',
      date: '2026-12-18',
      startTime: '19:30',
      endTime: '21:30',
      locationId: 'loc_main',
      locationName: '문콰이어 연습실',
      description: '악보 꼭 지참해 주세요.',
      targetAudienceType: 'ALL',
    };

    const presets: LocationPreset[] = [
      {
        id: 'loc_default',
        name: '기본 장소',
        address: '서울시 강남구 1',
        detailAddress: '기본 9층',
        entranceNote: '기본 안내문',
        latitude: 37.5,
        longitude: 127.0,
        radiusMeters: 200,
        isDefault: true,
      },
      {
        id: 'loc_main',
        name: '문콰이어 연습실',
        address: '서울시 종로구 2',
        detailAddress: '대경빌딩 4층 대연습실',
        entranceNote: '1번 출구 직진\n우측 지하 계단',
        latitude: 37.5665,
        longitude: 126.978,
        radiusMeters: 200,
      },
    ];

    const seedState = (opts: {
      members?: Member[];
      schedules?: Schedule[];
      logs?: RawAttendanceLog[];
      rsvpVotes?: RSVPVote[];
      locations?: LocationPreset[];
    }) => {
      sheetsService.seedTestData({
        members: opts.members ?? [mockMember],
        schedules: opts.schedules ?? [todaySchedule],
        logs: opts.logs ?? [],
        rsvpVotes: opts.rsvpVotes ?? [],
        locations: opts.locations ?? presets,
      });
    };

    beforeEach(() => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date('2026-12-18T19:10:00+09:00'));
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    it('renders CHECKIN_OPEN button below description for required member and calls onOpenQRScanner', () => {
      seedState({});
      const html = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={mockMember}
          onClose={() => {}}
          onOpenQRScanner={() => {}}
        />
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('QR 찍기 / PIN 출석');
      const descIdx = html.indexOf('schedule-desc-box');
      const ctaIdx = html.indexOf('action-buttons-stack');
      const tallyIdx = html.indexOf('home-rsvp-tally');
      expect(descIdx).toBeGreaterThan(-1);
      expect(ctaIdx).toBeGreaterThan(descIdx);
      if (tallyIdx !== -1) {
        expect(tallyIdx).toBeGreaterThan(ctaIdx);
      }
    });

    it('renders voluntary checkin label when member is not required', () => {
      const voluntarySchedule: Schedule = {
        ...todaySchedule,
        targetAudienceType: 'PARTS',
        targetParts: ['베이스'],
      };
      seedState({ schedules: [voluntarySchedule] });
      const html = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[voluntarySchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('자율 참여 출석');
    });

    it('renders ATTENDED status badge without action button when already checked in on time', () => {
      const log: RawAttendanceLog = {
        id: 'log_on_time',
        scheduleId: todaySchedule.id,
        memberId: mockMember.id,
        memberName: mockMember.name,
        part: mockMember.part,
        timestamp: '2026-12-18T19:15:00+09:00',
        authMethod: 'QR_WEB_CAM',
        isVerifiedLocation: true,
      };
      seedState({ logs: [log] });
      const html = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('출석 완료 19:15');
      expect(html).not.toContain('QR 찍기 / PIN 출석');
    });

    it('renders LATE warning badge without action button when checked in late', () => {
      vi.setSystemTime(new Date('2026-12-18T19:50:00+09:00'));
      const lateLog: RawAttendanceLog = {
        id: 'log_late',
        scheduleId: todaySchedule.id,
        memberId: mockMember.id,
        memberName: mockMember.name,
        part: mockMember.part,
        timestamp: '2026-12-18T19:45:00+09:00',
        authMethod: 'QR_WEB_CAM',
        isVerifiedLocation: true,
      };
      seedState({ logs: [lateLog] });
      const html = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('출석(지각) 19:45');
      expect(html).toContain('status-indicator-dot late');
      expect(html).not.toContain('QR 찍기 / PIN 출석');
    });

    it('renders OFFLINE disabled button when navigator.onLine is false, and treats undefined as online', () => {
      seedState({});
      vi.stubGlobal('navigator', { onLine: false });
      const offlineHtml = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');
      expect(offlineHtml).toContain('인터넷 연결 후 출석할 수 있어요');
      expect(offlineHtml).toContain('disabled=""');

      vi.stubGlobal('navigator', {});
      const nodeHtml = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');
      expect(nodeHtml).toContain('QR 찍기 / PIN 출석');
    });

    it('renders RSVP_NEW and RSVP_EDIT for future schedules', () => {
      const futureSchedule: Schedule = {
        ...todaySchedule,
        id: 'sch_future_a1',
        date: '2026-12-25',
      };
      seedState({ schedules: [futureSchedule], rsvpVotes: [] });
      const newHtml = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-25"
          schedules={[futureSchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');
      expect(newHtml).toContain('참석 투표하기');

      const attendVote: RSVPVote = {
        id: 'vote_1',
        scheduleId: futureSchedule.id,
        memberId: mockMember.id,
        memberName: mockMember.name,
        part: mockMember.part,
        status: 'ATTEND',
        timestamp: '2026-12-18T12:00:00+09:00',
      };
      seedState({ schedules: [futureSchedule], rsvpVotes: [attendVote] });
      const editHtml = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-25"
          schedules={[futureSchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');
      expect(editHtml).toContain('투표 수정 · 현재 참석');
    });

    it('renders CANCELLED, EXCUSED, and CLOSED_ABSENT status badges without action buttons', () => {
      const cancelledSchedule: Schedule = { ...todaySchedule, isCancelled: true };
      seedState({ schedules: [cancelledSchedule] });
      const cancelHtml = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[cancelledSchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');
      expect(cancelHtml).toContain('취소된 일정');
      expect(cancelHtml).not.toContain('QR 찍기 / PIN 출석');

      vi.setSystemTime(new Date('2026-12-19T10:00:00+09:00'));
      const excusedVote: RSVPVote = {
        id: 'vote_exc',
        scheduleId: todaySchedule.id,
        memberId: mockMember.id,
        memberName: mockMember.name,
        part: mockMember.part,
        status: 'ABSENT',
        reason: '출장',
        timestamp: '2026-12-17T12:00:00+09:00',
      };
      seedState({ rsvpVotes: [excusedVote] });
      const excusedHtml = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');
      expect(excusedHtml).toContain('사유 결석 처리됨');

      seedState({ rsvpVotes: [] });
      const absentHtml = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');
      expect(absentHtml).toContain('출석 마감 · 미출석');
    });

    it('resolves attendance and RSVP accurately for merged member aliases (memberAliasIds.has)', () => {
      const repMember: Member = {
        ...mockMember,
        id: 'm_new',
        name: '김하은',
        status: 'ACTIVE',
      };
      const oldMember: Member = {
        ...mockMember,
        id: 'm_old',
        name: '김하은(구)',
        status: 'MERGED',
        mergedIntoId: 'm_new',
      };
      const logUnderOldId: RawAttendanceLog = {
        id: 'log_old_id',
        scheduleId: todaySchedule.id,
        memberId: 'm_old',
        memberName: oldMember.name,
        part: oldMember.part,
        timestamp: '2026-12-18T19:15:00+09:00',
        authMethod: 'QR_WEB_CAM',
        isVerifiedLocation: true,
      };
      seedState({ members: [repMember, oldMember], logs: [logUnderOldId] });

      const html = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={oldMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('출석 완료 19:15');
    });

    it('renders CTA right after info grid when description is empty', () => {
      const noDescSchedule: Schedule = { ...todaySchedule, description: undefined };
      seedState({ schedules: [noDescSchedule] });
      const html = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[noDescSchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');

      expect(html).not.toContain('schedule-desc-box');
      expect(html).toContain('QR 찍기 / PIN 출석');
      expect(html.indexOf('action-buttons-stack')).toBeGreaterThan(html.indexOf('schedule-info-grid'));
    });

    it('renders detailAddress and entranceNote from preset and omits block when unregistered', () => {
      seedState({});
      const html = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[todaySchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('대경빌딩 4층 대연습실');
      expect(html).toContain('찾아오는 길');
      expect(html).toContain('1번 출구 직진\n우측 지하 계단');

      const unknownLocSchedule: Schedule = {
        ...todaySchedule,
        id: 'sch_unknown_loc',
        locationId: undefined,
        locationName: '외부 카페',
      };
      seedState({ schedules: [unknownLocSchedule] });
      const unknownHtml = renderToString(
        <ScheduleDetailSheet
          isOpen={true}
          date="2026-12-18"
          schedules={[unknownLocSchedule]}
          member={mockMember}
          onClose={() => {}}
        />
      ).replace(/<!-- -->/g, '');

      expect(unknownHtml).not.toContain('schedule-location-details');
      expect(unknownHtml).not.toContain('기본 9층');
      expect(unknownHtml).not.toContain('기본 안내문');
    });

    it('invokes onOpenQRScanner/onOpenRSVP on click and does not throw when callbacks are omitted', async () => {
      const mockDoc = {
        nodeType: 9,
        nodeName: '#document',
        documentElement: new MockElement('HTML'),
        body: new MockElement('BODY'),
        createElement: (tag: string) => new MockElement(tag.toUpperCase()),
        createElementNS: (_: unknown, tag: string) => new MockElement(tag.toUpperCase()),
        createTextNode: (text: string) => ({ nodeType: 3, nodeValue: text, ownerDocument: mockDoc }),
        createComment: () => ({ nodeType: 8, ownerDocument: mockDoc }),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        activeElement: null,
        visibilityState: 'visible',
      };
      const mockWin = {
        document: mockDoc,
        Element: MockElement,
        HTMLElement: MockElement,
        HTMLIFrameElement: MockElement,
        matchMedia: vi.fn(() => ({ matches: false, addListener: vi.fn(), removeListener: vi.fn() })),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        setTimeout: globalThis.setTimeout.bind(globalThis),
        clearTimeout: globalThis.clearTimeout.bind(globalThis),
        setInterval: globalThis.setInterval.bind(globalThis),
        clearInterval: globalThis.clearInterval.bind(globalThis),
      };
      vi.stubGlobal('document', mockDoc);
      vi.stubGlobal('window', mockWin);
      vi.stubGlobal('Element', MockElement);
      vi.stubGlobal('HTMLElement', MockElement);
      vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

      const container = new MockElement('DIV');
      const root = createRoot(container as unknown as Element);

      const onOpenQRScanner = vi.fn();
      seedState({});
      await act(async () => {
        root.render(
          <ScheduleDetailSheet
            isOpen={true}
            date="2026-12-18"
            schedules={[todaySchedule]}
            member={mockMember}
            onClose={() => {}}
            onOpenQRScanner={onOpenQRScanner}
          />
        );
      });

      const qrBtn = findNodes(container, (n) => n.tagName === 'BUTTON').find((btn) =>
        getAllText(btn).includes('QR 찍기 / PIN 출석')
      );
      expect(qrBtn).toBeDefined();
      await act(async () => {
        clickNode(qrBtn);
      });
      expect(onOpenQRScanner).toHaveBeenCalledWith(todaySchedule.id);

      // Re-render without callbacks: clicking must not throw
      await act(async () => {
        root.render(
          <ScheduleDetailSheet
            isOpen={true}
            date="2026-12-18"
            schedules={[todaySchedule]}
            member={mockMember}
            onClose={() => {}}
          />
        );
      });
      const qrBtnNoCb = findNodes(container, (n) => n.tagName === 'BUTTON').find((btn) =>
        getAllText(btn).includes('QR 찍기 / PIN 출석')
      );
      expect(qrBtnNoCb).toBeDefined();
      expect(() => clickNode(qrBtnNoCb)).not.toThrow();

      // Future schedule RSVP click
      const futureSchedule: Schedule = { ...todaySchedule, id: 'sch_future_click', date: '2026-12-25' };
      const onOpenRSVP = vi.fn();
      seedState({ schedules: [futureSchedule] });
      await act(async () => {
        root.render(
          <ScheduleDetailSheet
            isOpen={true}
            date="2026-12-25"
            schedules={[futureSchedule]}
            member={mockMember}
            onClose={() => {}}
            onOpenRSVP={onOpenRSVP}
          />
        );
      });
      const rsvpBtn = findNodes(container, (n) => n.tagName === 'BUTTON').find((btn) =>
        getAllText(btn).includes('참석 투표하기')
      );
      expect(rsvpBtn).toBeDefined();
      await act(async () => {
        clickNode(rsvpBtn);
      });
      expect(onOpenRSVP).toHaveBeenCalledWith(futureSchedule);

      act(() => {
        root.unmount();
      });
    });
  });
});
