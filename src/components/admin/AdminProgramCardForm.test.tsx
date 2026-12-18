import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { AdminProgramCardForm } from './AdminProgramCardForm';
import type { ProgramCard, LocationPreset, Member, Performance } from '../../types/rollbook';

interface MockReactProps {
  onChange?: (e: { target: { value: string } }) => void;
  onSubmit?: (e: { preventDefault: () => void }) => void;
  onClick?: (e: { preventDefault: () => void }) => void;
  id?: string;
  value?: string;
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
  id = '';
  value = '';
  disabled = false;
  selected = false;
  defaultSelected = false;
  [key: string]: unknown;

  get options(): MockNode[] {
    return this.childNodes.filter((c) => c.tagName === 'OPTION');
  }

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

  insertBefore(newNode: MockNode, refNode: MockNode | null) {
    const idx = refNode ? this.childNodes.indexOf(refNode) : -1;
    if (idx === -1) this.childNodes.push(newNode);
    else this.childNodes.splice(idx, 0, newNode);
    return newNode;
  }

  setAttribute(name: string, val: string) {
    this[name] = val;
  }

  removeAttribute(name: string) {
    delete this[name];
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

function findNode(root: MockNode, predicate: (n: MockNode) => boolean): MockNode | null {
  if (predicate(root)) return root;
  for (const child of root.childNodes) {
    const found = findNode(child, predicate);
    if (found) return found;
  }
  return null;
}

describe('AdminProgramCardForm Component', () => {
  const dummyLocations: LocationPreset[] = [
    { id: 'loc_1', name: '문콰이어 연습실', latitude: 37.5, longitude: 127.0, radiusMeters: 100 },
  ];
  const dummyMembers: Member[] = [
    {
      id: 'mem_1',
      name: '김합창',
      part: 'Soprano',
      phoneLast4: '1234',
      status: 'ACTIVE',
      role: 'MEMBER',
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];
  const dummyPerformances: Performance[] = [
    {
      id: 'perf_1',
      title: '2026 봄 정기연주회',
      performanceDate: '2026-05-20',
      venue: '아트홀',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00Z',
      updatedAt: '2026-01-01T00:00:00Z',
    },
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

  afterEach(async () => {
    if (activeRoot) {
      await act(async () => {
        activeRoot?.unmount();
      });
      activeRoot = null;
    }
    restoreGlobals?.();
    restoreGlobals = null;
  });

  it('renders creation form when initialCard is null', () => {
    const html = renderToString(
      <AdminProgramCardForm
        initialCard={null}
        dynamicCategories={['정기연습', '추가연습', '연주']}
        dynamicParts={['Soprano', 'Alto', 'Tenor', 'Bass']}
        locationPresets={dummyLocations}
        members={dummyMembers}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(html).toContain('카드 등록');
    expect(html).toContain('저장');
    expect(html).toContain('← 뒤로');
    expect(html).toContain('구분');
    expect(html).toContain('Soprano, Alto, Tenor, Bass');
    expect(html).toContain('기본 연습 시간');
    expect(html).toContain('기본 연습 장소');
    expect(html).toContain('연결된 공연 (선택)');
  });

  it('renders edit form with initialCard values and performance labels for performance category', () => {
    const sampleCard: ProgramCard = {
      id: 'card_123',
      title: '2026 가을 정기연주회',
      category: '연주',
      description: '연주회 프로젝트 묶음',
      defaultStartTime: '18:00',
      defaultEndTime: '21:00',
      targetAudienceType: 'ALL',
      isArchived: false,
      createdAt: '2026-10-18T10:00:00Z',
      performanceId: 'perf_1',
    };

    const html = renderToString(
      <AdminProgramCardForm
        initialCard={sampleCard}
        dynamicCategories={['정기연습', '추가연습', '연주']}
        dynamicParts={['Soprano', 'Alto', 'Tenor', 'Bass']}
        locationPresets={dummyLocations}
        members={dummyMembers}
        performances={dummyPerformances}
        performanceCategories={['연주']}
        onSave={vi.fn()}
        onCancel={vi.fn()}
      />
    );

    expect(html).toContain('카드 수정');
    expect(html).toContain('2026 가을 정기연주회');
    expect(html).toContain('연주회 프로젝트 묶음');
    expect(html).toContain('공연 시간');
    expect(html).toContain('공연장');
    expect(html).toContain('2026 봄 정기연주회');
  });

  it('displays success banner if successMessage is provided', () => {
    const html = renderToString(
      <AdminProgramCardForm
        initialCard={null}
        dynamicCategories={['정기연습']}
        dynamicParts={['Soprano']}
        locationPresets={dummyLocations}
        members={dummyMembers}
        onSave={vi.fn()}
        onCancel={vi.fn()}
        successMessage="카드 저장이 완료되었습니다!"
      />
    );

    expect(html).toContain('카드 저장이 완료되었습니다!');
  });

  it('preserves created performance ID on partial failure so retry does not create duplicate performance (R2-1)', async () => {
    const { container, root } = mountDom();
    const createdPerf: Performance = {
      id: 'perf_created_1',
      title: '2026 봄 정기연주회',
      performanceDate: '2026-05-20',
      venue: '아트홀',
      isArchived: false,
      createdAt: '2026-12-18T00:00:00Z',
      updatedAt: '2026-12-18T00:00:00Z',
    };
    const onCreatePerformance = vi.fn().mockResolvedValue(createdPerf);
    const onSave = vi
      .fn()
      .mockRejectedValueOnce(new Error('네트워크 오류'))
      .mockResolvedValueOnce(undefined);

    await act(async () => {
      root.render(
        <AdminProgramCardForm
          initialCard={null}
          dynamicCategories={['정기연습', '연주']}
          dynamicParts={['Soprano', 'Alto']}
          locationPresets={dummyLocations}
          members={dummyMembers}
          performances={dummyPerformances}
          performanceCategories={['연주']}
          onCreatePerformance={onCreatePerformance}
          onSave={onSave}
          onCancel={vi.fn()}
        />
      );
    });

    const titleInput = findNode(container, (n) => n.tagName === 'INPUT' && n.id === 'card-title');
    expect(titleInput).toBeTruthy();
    await act(async () => {
      getReactProps(titleInput!).onChange?.({ target: { value: '2026 봄 정기연주회' } });
    });

    const perfSelect = findNode(container, (n) => n.tagName === 'SELECT' && n.id === 'card-performance');
    expect(perfSelect).toBeTruthy();
    await act(async () => {
      getReactProps(perfSelect!).onChange?.({ target: { value: '__NEW_PERFORMANCE__' } });
    });

    const form = findNode(container, (n) => n.tagName === 'FORM');
    expect(form).toBeTruthy();

    // 1st submit: onCreatePerformance succeeds, onSave rejects
    await act(async () => {
      await getReactProps(form!).onSubmit?.({ preventDefault: () => {} });
    });

    expect(onCreatePerformance).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].performanceId).toBe('perf_created_1');

    // Dropdown should now hold the created performance ID
    const updatedPerfSelect = findNode(container, (n) => n.tagName === 'SELECT' && n.id === 'card-performance');
    expect(getReactProps(updatedPerfSelect!).value).toBe('perf_created_1');

    // 2nd submit (retry): must NOT call onCreatePerformance again
    await act(async () => {
      await getReactProps(form!).onSubmit?.({ preventDefault: () => {} });
    });

    expect(onCreatePerformance).toHaveBeenCalledTimes(1);
    expect(onSave).toHaveBeenCalledTimes(2);
    expect(onSave.mock.calls[1][0].performanceId).toBe('perf_created_1');
  });

  it('sends empty string performanceId when unlinking an existing linked card', async () => {
    const { container, root } = mountDom();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const linkedCard: ProgramCard = {
      id: 'card_linked',
      title: '2026 봄 정기연주회',
      category: '연주',
      defaultStartTime: '19:00',
      defaultEndTime: '21:00',
      targetAudienceType: 'ALL',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00Z',
      performanceId: 'perf_1',
    };

    await act(async () => {
      root.render(
        <AdminProgramCardForm
          initialCard={linkedCard}
          dynamicCategories={['정기연습', '연주']}
          dynamicParts={['Soprano', 'Alto']}
          locationPresets={dummyLocations}
          members={dummyMembers}
          performances={dummyPerformances}
          performanceCategories={['연주']}
          onSave={onSave}
          onCancel={vi.fn()}
        />
      );
    });

    const perfSelect = findNode(container, (n) => n.tagName === 'SELECT' && n.id === 'card-performance');
    expect(perfSelect).toBeTruthy();
    await act(async () => {
      getReactProps(perfSelect!).onChange?.({ target: { value: '' } });
    });

    const form = findNode(container, (n) => n.tagName === 'FORM');
    await act(async () => {
      await getReactProps(form!).onSubmit?.({ preventDefault: () => {} });
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    expect(onSave.mock.calls[0][0].performanceId).toBe('');
  });
});
