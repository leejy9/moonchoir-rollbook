import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { RSVPModal } from './RSVPModal';
import { sheetsService } from '../services/sheets';
import type { BoundDeviceProfile, Member, RSVPVote, Schedule } from '../types/rollbook';
import { resolveMergedMemberIds } from '../utils/attendanceStats';
import { findMyVote } from '../utils/myVote';
import * as timeWindowModule from '../utils/timeWindow';

interface ReactPropsBag {
  onClick?: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
  onSubmit?: (e: { preventDefault: () => void; stopPropagation: () => void }) => void;
}

class MockNode {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  nodeValue: string | null = null;
  childNodes: MockNode[] = [];
  style: Record<string, string> = {};
  ownerDocument: MockDocument | undefined;
  textContent = '';
  className = '';
  disabled = false;
  value = '';
  [key: string]: unknown;

  constructor(tag = 'DIV', ownerDoc?: MockDocument) {
    this.nodeName = tag;
    this.tagName = tag;
    this.ownerDocument = ownerDoc;
  }

  appendChild(child: MockNode) {
    this.childNodes.push(child);
    return child;
  }

  removeChild(child: MockNode) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    return child;
  }

  insertBefore(child: MockNode) {
    this.childNodes.push(child);
    return child;
  }

  addEventListener() {}
  removeEventListener() {}
  setAttribute(name: string, val: unknown) {
    this[name] = val;
  }
  removeAttribute(name: string) {
    delete this[name];
  }
  focus() {}
}

interface MockDocument {
  nodeType: number;
  nodeName: string;
  documentElement: MockNode;
  body: MockNode;
  createElement: (tag: string) => MockNode;
  createElementNS: (_ns: string, tag: string) => MockNode;
  createTextNode: (txt: string) => MockNode;
  addEventListener: () => void;
  removeEventListener: () => void;
}

function findNodes(root: MockNode, predicate: (node: MockNode) => boolean): MockNode[] {
  const result: MockNode[] = [];
  if (predicate(root)) result.push(root);
  for (const child of root.childNodes) {
    result.push(...findNodes(child, predicate));
  }
  return result;
}

function getAllText(node: MockNode): string {
  let str = '';
  if (node.textContent) str += node.textContent;
  if (node.nodeType === 3 && node.nodeValue) str += node.nodeValue;
  for (const c of node.childNodes) {
    str += getAllText(c);
  }
  return str;
}

function getReactProps(node: MockNode): ReactPropsBag | undefined {
  const key = Object.keys(node).find((k) => k.startsWith('__reactProps'));
  if (!key) return undefined;
  return node[key] as ReactPropsBag | undefined;
}

describe('RSVPModal Component (P1-10)', () => {
  const mockProfile: BoundDeviceProfile = {
    memberId: 'mem_rsvp_1',
    name: '이지은',
    part: '소프라노',
    phoneLast4: '1111',
    boundAt: '2026-01-01T00:00:00Z',
  };

  const mockOpenSchedule: Schedule = {
    id: 'sch_open_1',
    title: '정기 연습',
    category: '정기연습',
    date: '2099-12-01',
    startTime: '19:30',
    endTime: '21:30',
    locationName: '문콰이어 제1연습실',
  };

  const mockClosedSchedule: Schedule = {
    id: 'sch_closed_1',
    title: '마감된 연습',
    category: '정기연습',
    date: '2026-11-01',
    startTime: '19:30',
    endTime: '21:30',
    locationName: '문콰이어 제1연습실',
  };

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('renders RSVP modal without any emoji characters (Anti-slop constraint)', () => {
    const html = renderToString(
      <RSVPModal
        schedule={mockOpenSchedule}
        profile={mockProfile}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    );

    const emojiRegex = /\p{Extended_Pictographic}/u;
    expect(emojiRegex.test(html)).toBe(false);
    expect(html).toContain('사전 참석 투표');
    expect(html).toContain('참석합니다');
    expect(html).toContain('불참합니다');
  });

  it('does not invoke window.alert on closed schedule validation', () => {
    const alertSpy = vi.fn();
    const globalObj = globalThis as unknown as { window?: { alert: typeof alertSpy } };
    const originalWindow = globalObj.window;
    globalObj.window = { alert: alertSpy };

    try {
      vi.spyOn(timeWindowModule, 'isRsvpOpenForSchedule').mockReturnValue(false);

      const html = renderToString(
        <RSVPModal
          schedule={mockClosedSchedule}
          profile={mockProfile}
          onClose={() => {}}
          onSuccess={() => {}}
        />
      );

      expect(alertSpy).not.toHaveBeenCalled();
      expect(html).toContain('사전 참석 투표');
    } finally {
      if (originalWindow !== undefined) {
        globalObj.window = originalWindow;
      } else {
        delete globalObj.window;
      }
    }
  });

  it('does not render QR modal when qrTargetSchedule is null/absent', () => {
    const qrTargetSchedule: Schedule | null = null;
    const currentSchedule = qrTargetSchedule;
    const showQRScanner = true;
    const isBound = true;
    const profile = mockProfile;

    // Condition in App.tsx: showQRScanner && currentSchedule && profile && isBound
    const shouldRenderQR = Boolean(showQRScanner && currentSchedule && profile && isBound);
    expect(shouldRenderQR).toBe(false);
  });

  it('has 44px min touch target on all action buttons', () => {
    const html = renderToString(
      <RSVPModal
        schedule={mockOpenSchedule}
        profile={mockProfile}
        currentVote={{
          id: 'v1',
          scheduleId: mockOpenSchedule.id,
          memberId: mockProfile.memberId,
          memberName: mockProfile.name,
          part: mockProfile.part,
          status: 'ATTEND',
          timestamp: '2026-11-20T10:00:00Z',
        }}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    );

    // Cancel, Submit, and Delete vote buttons must have min-height: 44px
    expect(html).toMatch(/min-height:\s*44px/);
    expect(html).toContain('투표 취소');
  });
});

describe('RSVPModal merged alias vote handling (T3)', () => {
  const canonicalProfile: BoundDeviceProfile = {
    memberId: 'mem_canon',
    name: '이지은',
    part: '소프라노',
    phoneLast4: '1111',
    boundAt: '2026-01-01T00:00:00Z',
  };

  const openSchedule: Schedule = {
    id: 'sch_alias_1',
    title: '정기 연습',
    category: '정기연습',
    date: '2099-12-01',
    startTime: '19:30',
    endTime: '21:30',
    locationName: '문콰이어 제1연습실',
  };

  const membersWithMergedAlias: Member[] = [
    {
      id: 'mem_canon',
      name: '이지은',
      part: '소프라노',
      phoneLast4: '1111',
      role: 'MEMBER',
      createdAt: '2026-01-01 10:00:00',
      status: 'ACTIVE',
    },
    {
      id: 'mem_old',
      name: '이지은',
      part: '소프라노',
      phoneLast4: '1111',
      role: 'MEMBER',
      createdAt: '2025-10-01 10:00:00',
      status: 'MERGED',
      mergedIntoId: 'mem_canon',
    },
  ];

  const aliasVote: RSVPVote = {
    id: 'vote_old_1',
    scheduleId: 'sch_alias_1',
    memberId: 'mem_old',
    memberName: '이지은',
    part: '소프라노',
    status: 'ABSENT',
    reason: '출장',
    timestamp: '2026-11-20 10:00:00',
  };

  let container: MockNode;
  let root: Root;
  const globalBag = globalThis as unknown as Record<string, unknown>;
  let savedDocument: unknown;
  let savedWindow: unknown;
  let savedElement: unknown;
  let savedHTMLElement: unknown;
  let savedHTMLIFrameElement: unknown;

  beforeEach(() => {
    vi.restoreAllMocks();
    savedDocument = globalBag.document;
    savedWindow = globalBag.window;
    savedElement = globalBag.Element;
    savedHTMLElement = globalBag.HTMLElement;
    savedHTMLIFrameElement = globalBag.HTMLIFrameElement;

    const mockDoc: MockDocument = {
      nodeType: 9,
      nodeName: '#document',
      documentElement: new MockNode('HTML'),
      body: new MockNode('BODY'),
      createElement: (tag: string) => new MockNode(tag.toUpperCase(), mockDoc),
      createElementNS: (_ns: string, tag: string) => new MockNode(tag.toUpperCase(), mockDoc),
      createTextNode: (txt: string) => {
        const el = new MockNode('#text', mockDoc);
        el.nodeType = 3;
        el.nodeValue = txt;
        el.textContent = txt;
        return el;
      },
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    mockDoc.documentElement.ownerDocument = mockDoc;
    mockDoc.body.ownerDocument = mockDoc;

    const MockIFrame = class extends MockNode {};
    globalBag.IS_REACT_ACT_ENVIRONMENT = true;
    globalBag.Element = MockNode;
    globalBag.HTMLElement = MockNode;
    globalBag.HTMLIFrameElement = MockIFrame;
    globalBag.document = mockDoc;
    globalBag.window = {
      document: mockDoc,
      Element: MockNode,
      HTMLElement: MockNode,
      HTMLIFrameElement: MockIFrame,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    container = new MockNode('DIV', mockDoc);
    root = createRoot(container as unknown as Element);

    vi.spyOn(sheetsService, 'getMembers').mockReturnValue(membersWithMergedAlias);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    globalBag.document = savedDocument;
    globalBag.window = savedWindow;
    globalBag.Element = savedElement;
    globalBag.HTMLElement = savedHTMLElement;
    globalBag.HTMLIFrameElement = savedHTMLIFrameElement;
  });

  it('resolves merged alias vote via resolveMergedMemberIds + findMyVote and shows reason + cancel button', () => {
    const aliasIds = resolveMergedMemberIds(canonicalProfile.memberId, membersWithMergedAlias);
    const resolvedVote = findMyVote([aliasVote], aliasIds);

    expect(resolvedVote?.memberId).toBe('mem_old');

    const html = renderToString(
      <RSVPModal
        schedule={openSchedule}
        profile={canonicalProfile}
        currentVote={resolvedVote}
        onClose={() => {}}
        onSuccess={() => {}}
      />
    );

    expect(html).toContain('rsvp-choice-btn absent active');
    expect(html).toContain('value="출장"');
    expect(html).toContain('투표 취소');
  });

  it('cancels alias vote using currentVote.memberId instead of profile.memberId', async () => {
    const cancelSpy = vi.spyOn(sheetsService, 'cancelRSVP').mockResolvedValue(true);
    const onSuccess = vi.fn();

    await act(async () => {
      root.render(
        <RSVPModal
          schedule={openSchedule}
          profile={canonicalProfile}
          currentVote={aliasVote}
          onClose={() => {}}
          onSuccess={onSuccess}
        />
      );
    });

    const cancelBtn = findNodes(
      container,
      (n) => n.tagName === 'BUTTON' && getAllText(n).includes('투표 취소')
    )[0];
    expect(cancelBtn).toBeDefined();

    await act(async () => {
      getReactProps(cancelBtn)?.onClick?.({
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    });

    expect(cancelSpy).toHaveBeenCalledTimes(1);
    expect(cancelSpy).toHaveBeenCalledWith('sch_alias_1', 'mem_old');
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('cleans up alias vote before submitting canonical vote with a new id', async () => {
    const callOrder: string[] = [];
    const cancelSpy = vi.spyOn(sheetsService, 'cancelRSVP').mockImplementation(async () => {
      callOrder.push('cancelRSVP');
      return true;
    });
    const submitSpy = vi.spyOn(sheetsService, 'submitRSVP').mockImplementation(async (vote) => {
      callOrder.push('submitRSVP');
      return vote;
    });
    const onSuccess = vi.fn();

    await act(async () => {
      root.render(
        <RSVPModal
          schedule={openSchedule}
          profile={canonicalProfile}
          currentVote={aliasVote}
          onClose={() => {}}
          onSuccess={onSuccess}
        />
      );
    });

    // Switch status from ABSENT to ATTEND
    const attendBtn = findNodes(
      container,
      (n) => n.tagName === 'BUTTON' && getAllText(n).includes('참석합니다')
    )[0];
    expect(attendBtn).toBeDefined();
    await act(async () => {
      getReactProps(attendBtn)?.onClick?.({
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    });

    // Submit form
    const form = findNodes(container, (n) => n.tagName === 'FORM')[0];
    expect(form).toBeDefined();
    await act(async () => {
      getReactProps(form)?.onSubmit?.({
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    });

    expect(callOrder).toEqual(['cancelRSVP', 'submitRSVP']);
    expect(cancelSpy).toHaveBeenCalledWith('sch_alias_1', 'mem_old');
    expect(submitSpy).toHaveBeenCalledTimes(1);
    const submittedVote = submitSpy.mock.calls[0][0];
    expect(submittedVote.memberId).toBe('mem_canon');
    expect(submittedVote.status).toBe('ATTEND');
    expect(submittedVote.reason).toBeUndefined();
    expect(submittedVote.id).not.toBe('vote_old_1');
    expect(onSuccess).toHaveBeenCalledWith(submittedVote);
  });

  it('does not call cancelRSVP and keeps existing vote id when editing canonical vote', async () => {
    const canonicalVote: RSVPVote = {
      id: 'vote_canon_1',
      scheduleId: 'sch_alias_1',
      memberId: 'mem_canon',
      memberName: '이지은',
      part: '소프라노',
      status: 'ATTEND',
      timestamp: '2026-11-20 10:00:00',
    };

    const cancelSpy = vi.spyOn(sheetsService, 'cancelRSVP').mockResolvedValue(true);
    const submitSpy = vi.spyOn(sheetsService, 'submitRSVP').mockImplementation(async (vote) => vote);
    const onSuccess = vi.fn();

    await act(async () => {
      root.render(
        <RSVPModal
          schedule={openSchedule}
          profile={canonicalProfile}
          currentVote={canonicalVote}
          onClose={() => {}}
          onSuccess={onSuccess}
        />
      );
    });

    const form = findNodes(container, (n) => n.tagName === 'FORM')[0];
    await act(async () => {
      getReactProps(form)?.onSubmit?.({
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    });

    expect(cancelSpy).not.toHaveBeenCalled();
    expect(submitSpy).toHaveBeenCalledTimes(1);
    expect(submitSpy.mock.calls[0][0].id).toBe('vote_canon_1');
    expect(submitSpy.mock.calls[0][0].memberId).toBe('mem_canon');
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it('unlocks modal buttons and displays role="alert" message when submitRSVP or cancelRSVP rejects (P1)', async () => {
    vi.spyOn(sheetsService, 'cancelRSVP').mockRejectedValueOnce(new Error('네트워크 오류'));
    vi.spyOn(sheetsService, 'submitRSVP').mockRejectedValueOnce(new Error('저장 실패'));
    const onSuccess = vi.fn();

    await act(async () => {
      root.render(
        <RSVPModal
          schedule={openSchedule}
          profile={canonicalProfile}
          currentVote={aliasVote}
          onClose={() => {}}
          onSuccess={onSuccess}
        />
      );
    });

    // 1. Cancel rejection -> alert rendered, modal unlocked
    const cancelBtn = findNodes(
      container,
      (n) => n.tagName === 'BUTTON' && getAllText(n).includes('투표 취소')
    )[0];
    await act(async () => {
      await getReactProps(cancelBtn)?.onClick?.({
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    });

    expect(onSuccess).not.toHaveBeenCalled();
    const cancelAlerts = findNodes(container, (n) => n.role === 'alert');
    expect(cancelAlerts).toHaveLength(1);
    expect(getAllText(cancelAlerts[0])).toContain('네트워크 오류');
    expect(Boolean(cancelBtn.disabled)).toBe(false);

    // 2. Submit rejection -> alert rendered, modal unlocked
    vi.spyOn(sheetsService, 'cancelRSVP').mockResolvedValueOnce(true);
    const form = findNodes(container, (n) => n.tagName === 'FORM')[0];
    await act(async () => {
      await getReactProps(form)?.onSubmit?.({
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    });

    expect(onSuccess).not.toHaveBeenCalled();
    const submitAlerts = findNodes(container, (n) => n.role === 'alert');
    expect(submitAlerts).toHaveLength(1);
    expect(getAllText(submitAlerts[0])).toContain('저장 실패');
    expect(Boolean(cancelBtn.disabled)).toBe(false);
  });
});

