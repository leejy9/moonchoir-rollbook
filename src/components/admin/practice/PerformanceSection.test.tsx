import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { PerformanceSection } from './PerformanceSection';
import { PerformancePieceOrderView } from './PerformancePieceOrderView';
import { PieceListSection } from './PieceListSection';
import type { AppConfig, Performance, PracticeCatalog, ProgramCard, Schedule } from '../../../types/rollbook';
import { buildPerformanceScopes } from '../../../utils/practiceScope';
import { sheetsService } from '../../../services/sheets';

interface MockReactProps {
  onClick?: (e: { preventDefault?: () => void }) => void;
  onPointerDown?: (e: {
    pointerId: number;
    clientY: number;
    preventDefault: () => void;
    currentTarget: {
      setPointerCapture?: (id: number) => void;
      releasePointerCapture?: (id: number) => void;
    };
  }) => void;
  onPointerMove?: (e: { pointerId: number; clientY: number }) => void;
  onPointerUp?: (e: {
    pointerId: number;
    clientY: number;
    currentTarget: {
      releasePointerCapture?: (id: number) => void;
    };
  }) => void;
  'aria-label'?: string;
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
  dataset: Record<string, string> = {};
  mockRect = { top: 0, bottom: 50, height: 50 };
  [key: string]: unknown;

  constructor(tag = 'DIV', ownerDoc?: MockDocument) {
    this.nodeName = tag;
    this.tagName = tag;
    this.ownerDocument = ownerDoc;
  }

  appendChild(child: MockNode) {
    const existing = this.childNodes.indexOf(child);
    if (existing !== -1) this.childNodes.splice(existing, 1);
    this.childNodes.push(child);
    return child;
  }

  removeChild(child: MockNode) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    return child;
  }

  insertBefore(newNode: MockNode, refNode: MockNode | null) {
    const existing = this.childNodes.indexOf(newNode);
    if (existing !== -1) this.childNodes.splice(existing, 1);
    const idx = refNode ? this.childNodes.indexOf(refNode) : -1;
    if (idx === -1) this.childNodes.push(newNode);
    else this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }

  setAttribute(name: string, val: string) {
    this[name] = val;
    if (name === 'class') {
      this.className = val;
    }
    if (name.startsWith('data-')) {
      const camel = name
        .slice(5)
        .replace(/-([a-z])/g, (_, ch: string) => ch.toUpperCase());
      this.dataset[camel] = val;
    }
  }

  removeAttribute(name: string) {
    delete this[name];
  }

  getBoundingClientRect() {
    return this.mockRect;
  }

  querySelectorAll(selector: string): MockNode[] {
    const results: MockNode[] = [];
    const walk = (node: MockNode) => {
      if (selector === '[data-index]' && node.dataset.index !== undefined) {
        results.push(node);
      }
      for (const child of node.childNodes) {
        walk(child);
      }
    };
    walk(this);
    return results;
  }

  addEventListener() {}
  removeEventListener() {}
}

class MockDocument {
  nodeType = 9;
  documentElement = new MockNode('HTML', this);
  body = new MockNode('BODY', this);
  addEventListener() {}
  removeEventListener() {}
  createElement(tag: string) {
    return new MockNode(tag.toUpperCase(), this);
  }
  createElementNS(_ns: string, tag: string) {
    return new MockNode(tag.toUpperCase(), this);
  }
  createTextNode(text: string) {
    const node = new MockNode('#text', this);
    node.nodeType = 3;
    node.nodeValue = text;
    return node;
  }
  createComment(text: string) {
    const node = new MockNode('#comment', this);
    node.nodeType = 8;
    node.nodeValue = text;
    return node;
  }
}

function getReactProps(node: MockNode): MockReactProps {
  const key = Object.keys(node).find((k) => k.startsWith('__reactProps$'));
  return (key ? (node[key] as MockReactProps) : {}) ?? {};
}

function collectNodes(root: MockNode, predicate: (n: MockNode) => boolean, acc: MockNode[] = []): MockNode[] {
  if (predicate(root)) acc.push(root);
  for (const child of root.childNodes) {
    collectNodes(child, predicate, acc);
  }
  return acc;
}

function collectText(node: MockNode): string {
  if (node.nodeType === 3) return node.nodeValue || '';
  if (node.childNodes.length === 0) return node.textContent || '';
  return node.childNodes.map(collectText).join('');
}

describe('PerformanceSection, PerformancePieceOrderView & PieceListSection (V3-15 / Plan 29 C-3)', () => {
  const dummyPerformances: Performance[] = [
    {
      id: 'perf_up',
      title: '미래 공연',
      performanceDate: '2026-12-25',
      venue: '세종문화회관',
      isArchived: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    {
      id: 'perf_past',
      title: '과거 공연',
      performanceDate: '2026-01-01',
      venue: '예술의전당',
      isArchived: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    {
      id: 'perf_archived',
      title: '보관된 공연',
      performanceDate: '2026-12-30',
      venue: '',
      isArchived: true,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    {
      id: 'perf_folder',
      title: '상시 연습 폴더',
      performanceDate: '',
      venue: '',
      isArchived: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
  ];

  const dummyCatalog: PracticeCatalog = {
    pieces: [
      { id: 'p1', title: '첫째 곡', composer: '작곡가 1', scoreUrl: 'https://example.com/1.pdf', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
      { id: 'p2', title: '둘째 곡', composer: '작곡가 2', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
      { id: 'p3', title: '셋째 곡', composer: '작곡가 3', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    ],
    tracks: [
      { id: 't1', pieceId: 'p1', label: '가이드', kind: '가이드', source: 'r2', orderIndex: 0, isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
      { id: 't2', pieceId: 'p2', label: '영상', kind: '참고영상', source: 'youtube', url: 'https://youtu.be/dQw4w9WgXcQ', orderIndex: 0, isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
    ],
    programPieces: [],
    performances: dummyPerformances,
    performancePieces: [
      { performanceId: 'perf_up', pieceId: 'p1', orderIndex: 0, isArchived: false },
      { performanceId: 'perf_up', pieceId: 'p2', orderIndex: 1, isArchived: false },
      { performanceId: 'perf_up', pieceId: 'p3', orderIndex: 2, isArchived: false },
    ],
  };

  const dummyCards: ProgramCard[] = [
    { id: 'card_1', title: '연주 카드', category: '연주', performanceId: 'perf_up', isArchived: false, createdAt: '2026-01-01' },
  ];

  const dummySchedules: Schedule[] = [
    { id: 'sch_1', title: '정기연습', date: '2026-12-20', startTime: '19:30', endTime: '21:30', locationName: '연습실', category: '정기연습', programId: 'card_1', isArchived: false, isCancelled: false },
    { id: 'sch_2', title: '취소연습', date: '2026-12-21', startTime: '19:30', endTime: '21:30', locationName: '연습실', category: '정기연습', programId: 'card_1', isArchived: false, isCancelled: true },
  ];

  let activeRoot: Root | null = null;
  let restoreGlobals: (() => void) | null = null;

  function mountDom() {
    const doc = new MockDocument();
    const g = globalThis as unknown as {
      document?: unknown;
      window?: unknown;
      Element?: unknown;
      HTMLElement?: unknown;
      HTMLIFrameElement?: unknown;
      IS_REACT_ACT_ENVIRONMENT?: boolean;
    };
    const prevDoc = g.document;
    const prevWin = g.window;
    const prevElement = g.Element;
    const prevHTMLElement = g.HTMLElement;
    const prevHTMLIFrameElement = g.HTMLIFrameElement;
    const prevAct = g.IS_REACT_ACT_ENVIRONMENT;
    const MockIFrame = class extends MockNode {};
    g.document = doc;
    g.Element = MockNode;
    g.HTMLElement = MockNode;
    g.HTMLIFrameElement = MockIFrame;
    g.window = {
      document: doc,
      Element: MockNode,
      HTMLElement: MockNode,
      HTMLIFrameElement: MockIFrame,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    g.IS_REACT_ACT_ENVIRONMENT = true;
    const container = doc.createElement('div');
    doc.body.appendChild(container);
    activeRoot = createRoot(container as unknown as Element);
    restoreGlobals = () => {
      g.document = prevDoc;
      g.window = prevWin;
      g.Element = prevElement;
      g.HTMLElement = prevHTMLElement;
      g.HTMLIFrameElement = prevHTMLIFrameElement;
      g.IS_REACT_ACT_ENVIRONMENT = prevAct;
    };
    return { container, root: activeRoot };
  }

  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(async () => {
    if (activeRoot) {
      await act(async () => {
        activeRoot?.unmount();
      });
      activeRoot = null;
    }
    vi.useRealTimers();
    restoreGlobals?.();
    restoreGlobals = null;
  });

  it('renders performance list with upcoming cards, dateless folder, past grayzone accordion, and + 공연 button', () => {
    const rawHtml = renderToString(
      <PerformanceSection
        catalog={dummyCatalog}
        programCards={dummyCards}
        schedules={dummySchedules}
        onDataChanged={vi.fn()}
      />
    );
    const html = rawHtml.replace(/<!-- -->/g, '');

    expect(html).toContain('미래 공연');
    expect(html).toContain('상시 연습 폴더');
    expect(html).toContain('과거 공연');
    expect(html).toContain('지난 공연 (1)');
    expect(html).toContain('<details class="performance-past-details">');
    expect(html).toContain('곡 3개 · 악보 1/3 · 음원 1/3 · 연결 일정 1건');
    expect(html).toContain('+ 공연');
    expect(html).toContain('보관함 (1)');
    // Active view does not render archived performance by default
    expect(html).not.toContain('보관된 공연');
  });

  it('ensures archived performances are NOT in member practice scope dropdown (spec §10.4)', () => {
    const scopes = buildPerformanceScopes(dummyCatalog, '2026-11-20');
    const scopeIds = scopes.map((s) => s.id);

    expect(scopeIds).toContain('perf_up');
    expect(scopeIds).not.toContain('perf_archived');
  });

  it('boundary disabling for piece order buttons (↑ disabled for first, ↓ disabled for last) and drag handle present', () => {
    const html = renderToString(
      <PerformancePieceOrderView
        performance={dummyPerformances[0]}
        catalog={dummyCatalog}
        onBack={vi.fn()}
        onEditPerformance={vi.fn()}
        onDataChanged={vi.fn()}
      />
    );

    expect(html).toContain('미래 공연');
    expect(html.replace(/<!-- -->/g, '')).toContain('공연 곡 순서 (3곡)');
    expect(html).toContain('첫째 곡');
    expect(html).toContain('둘째 곡');
    expect(html).toContain('셋째 곡');
    expect(html).toContain('aria-label="순서 끌어 옮기기"');
    expect(html).toContain('data-index="0"');
    expect(html).toContain('data-index="2"');

    // Matches the disabled up button for first piece
    const upDisabled = /<button[^>]*disabled[^>]*aria-label="위로 이동"|<button[^>]*aria-label="위로 이동"[^>]*disabled/.test(html);
    expect(upDisabled).toBe(true);

    // Matches the disabled down button for last piece
    const downDisabled = /<button[^>]*disabled[^>]*aria-label="아래로 이동"|<button[^>]*aria-label="아래로 이동"[^>]*disabled/.test(html);
    expect(downDisabled).toBe(true);
  });

  it('disables drag handle when performance is archived or has 1 or fewer pieces (Plan 29 R4)', () => {
    // 1) Archived performance
    const archivedHtml = renderToString(
      <PerformancePieceOrderView
        performance={dummyPerformances[2]}
        catalog={{
          ...dummyCatalog,
          performancePieces: [
            { performanceId: 'perf_archived', pieceId: 'p1', orderIndex: 0, isArchived: false },
            { performanceId: 'perf_archived', pieceId: 'p2', orderIndex: 1, isArchived: false },
          ],
        }}
        onBack={vi.fn()}
        onEditPerformance={vi.fn()}
        onDataChanged={vi.fn()}
      />
    );
    const archivedHandleDisabled =
      /<button[^>]*disabled[^>]*aria-label="순서 끌어 옮기기"|<button[^>]*aria-label="순서 끌어 옮기기"[^>]*disabled/.test(
        archivedHtml
      );
    expect(archivedHandleDisabled).toBe(true);

    // 2) Active performance with only 1 piece
    const singleHtml = renderToString(
      <PerformancePieceOrderView
        performance={dummyPerformances[0]}
        catalog={{
          ...dummyCatalog,
          performancePieces: [
            { performanceId: 'perf_up', pieceId: 'p1', orderIndex: 0, isArchived: false },
          ],
        }}
        onBack={vi.fn()}
        onEditPerformance={vi.fn()}
        onDataChanged={vi.fn()}
      />
    );
    const singleHandleDisabled =
      /<button[^>]*disabled[^>]*aria-label="순서 끌어 옮기기"|<button[^>]*aria-label="순서 끌어 옮기기"[^>]*disabled/.test(
        singleHtml
      );
    expect(singleHandleDisabled).toBe(true);
  });

  it('rolls back localOverride and shows error message when setPerformancePieces throws after drag drop (Plan 29 R4)', async () => {
    vi.useFakeTimers();
    const setOrderSpy = vi
      .spyOn(sheetsService, 'setPerformancePieces')
      .mockRejectedValueOnce(new Error('network error'));

    const { container, root } = mountDom();

    await act(async () => {
      root.render(
        <PerformancePieceOrderView
          performance={dummyPerformances[0]}
          catalog={dummyCatalog}
          onBack={vi.fn()}
          onEditPerformance={vi.fn()}
          onDataChanged={vi.fn()}
        />
      );
    });

    const rows = container.querySelectorAll('[data-index]');
    expect(rows).toHaveLength(3);
    rows[0].mockRect = { top: 0, bottom: 50, height: 50 };
    rows[1].mockRect = { top: 50, bottom: 100, height: 50 };
    rows[2].mockRect = { top: 100, bottom: 150, height: 50 };

    const handles = collectNodes(
      container,
      (n) => n.tagName === 'BUTTON' && getReactProps(n)['aria-label'] === '순서 끌어 옮기기'
    );
    expect(handles).toHaveLength(3);

    // Drag index 0 down to index 2 (clientY = 125)
    act(() => {
      getReactProps(handles[0]).onPointerDown?.({
        pointerId: 1,
        clientY: 25,
        preventDefault: vi.fn(),
        currentTarget: { setPointerCapture: vi.fn() },
      });
    });
    act(() => {
      getReactProps(handles[0]).onPointerMove?.({
        pointerId: 1,
        clientY: 125,
      });
    });
    act(() => {
      getReactProps(handles[0]).onPointerUp?.({
        pointerId: 1,
        clientY: 125,
        currentTarget: { releasePointerCapture: vi.fn() },
      });
    });

    // Optimistic reorder immediately moves 첫째 곡 to index 2
    const optimisticTitles = collectNodes(container, (n) => n.className === 'program-order-title').map(collectText);
    expect(optimisticTitles).toEqual(['둘째 곡', '셋째 곡', '첫째 곡']);

    // Flush 300ms debounce timer and rejected promise
    await act(async () => {
      await vi.advanceTimersByTimeAsync(350);
    });

    expect(setOrderSpy).toHaveBeenCalledWith('perf_up', ['p2', 'p3', 'p1']);

    // Reverted back to server order & error alert shown
    const rolledBackTitles = collectNodes(container, (n) => n.className === 'program-order-title').map(collectText);
    expect(rolledBackTitles).toEqual(['첫째 곡', '둘째 곡', '셋째 곡']);

    const alertNodes = collectNodes(container, (n) => n.role === 'alert');
    expect(alertNodes).toHaveLength(1);
    expect(collectText(alertNodes[0])).toContain('저장하지 못했어요');
  });

  it('excludes archived pieces from piece count and places past performances in grayzone accordion (Plan 29 intentional change from V3-16)', () => {
    const catalogWithArchivedPiece: PracticeCatalog = {
      pieces: [
        { id: 'p1', title: '활성 곡', composer: '', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
        { id: 'p2', title: '보관된 곡', composer: '', isArchived: true, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
      ],
      tracks: [],
      programPieces: [],
      performances: [dummyPerformances[1]], // Past performance: '과거 공연'
      performancePieces: [
        { performanceId: 'perf_past', pieceId: 'p1', orderIndex: 0, isArchived: false },
        { performanceId: 'perf_past', pieceId: 'p2', orderIndex: 1, isArchived: false },
      ],
    };

    const rawHtml = renderToString(
      <PerformanceSection catalog={catalogWithArchivedPiece} onDataChanged={vi.fn()} />
    );
    const html = rawHtml.replace(/<!-- -->/g, '');

    // 1) Piece count is 1 (excluding archived piece p2)
    expect(html).toContain('곡 1개');
    expect(html).not.toContain('곡 2개');

    // 2) Past performance is inside collapsed <details> grayzone with is-past class
    expect(html).toContain('<details class="performance-past-details">');
    expect(html).toContain('지난 공연 (1)');
    expect(html).toContain('performance-card is-past');
  });

  it('renders PieceListSection with 4 quick filter chips, performance badges, and missing asset status chips', () => {
    const dummyConfig: AppConfig = {
      rehearsalDay: '목요일',
      startTime: '19:30',
      lateGraceMinutes: 10,
      defaultLat: 37.5,
      defaultLon: 127.0,
      defaultRadius: 100,
      adminPin: '1234',
    };

    const html = renderToString(
      <PieceListSection
        catalog={dummyCatalog}
        config={dummyConfig}
        currentScopeId="ALL"
        onSelectScope={vi.fn()}
        searchQuery=""
        onSearchChange={vi.fn()}
        showArchived={false}
        onToggleArchived={vi.fn()}
        onSelectPiece={vi.fn()}
        onAddNewPiece={vi.fn()}
      />
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('전체');
    expect(html).toContain('악보 없음');
    expect(html).toContain('음원 없음');
    expect(html).toContain('공연 미배정');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('piece-perf-badge');
    expect(html).toContain('미래 공연');
    expect(html).toContain('음원 1');
  });

  it('ensures pieces linked to archived performances are NOT treated as "공연 미정" (V3-16 §4-3)', () => {
    const catalogWithArchivedPerf: PracticeCatalog = {
      pieces: [
        { id: 'p_linked_to_archived', title: '과거 보관 공연 수록곡', composer: '', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
        { id: 'p_unassigned', title: '진짜 미정 곡', composer: '', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
      ],
      tracks: [],
      programPieces: [],
      performances: [dummyPerformances[2]], // Archived performance: 'perf_archived'
      performancePieces: [
        { performanceId: 'perf_archived', pieceId: 'p_linked_to_archived', orderIndex: 0, isArchived: false },
      ],
    };

    const scopes = buildPerformanceScopes(catalogWithArchivedPerf, '2026-11-20');
    const unassignedScope = scopes.find((s) => s.id === 'UNASSIGNED');

    // Only p_unassigned is in unassignedCount (1), not p_linked_to_archived
    expect(unassignedScope).toBeDefined();
    expect(unassignedScope?.pieceCount).toBe(1);
  });
});
