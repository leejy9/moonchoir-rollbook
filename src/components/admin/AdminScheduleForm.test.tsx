import { describe, it, expect, vi, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { AdminScheduleForm } from './AdminScheduleForm';
import type { LocationPreset, Member, Schedule, ProgramCard } from '../../types/rollbook';

vi.mock('../RoundTimePicker', () => ({
  RoundTimePicker: ({ id, value, onChange }: { id?: string; value: string; onChange: (v: string) => void }) => (
    <input id={id} value={value} onChange={(e) => onChange(e.target.value)} />
  ),
}));

interface MockReactProps {
  onChange?: (e: { target: { value: string } }) => void;
  onSubmit?: (e: { preventDefault: () => void }) => void;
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

function collectText(node: MockNode): string {
  if (node.nodeType === 3) return node.nodeValue || '';
  return (node.textContent || '') + node.childNodes.map(collectText).join('');
}

describe('AdminScheduleForm Component', () => {
  const dummyLocations: LocationPreset[] = [
    { id: 'loc_1', name: '서초 연습실', latitude: 37.5, longitude: 127.0, radiusMeters: 100, isDefault: true },
    { id: 'loc_hall', name: '아트홀', latitude: 37.6, longitude: 127.1, radiusMeters: 150 },
  ];
  const dummyMembers: Member[] = [
    {
      id: 'mem_1',
      name: '이단원',
      part: 'Alto',
      phoneLast4: '5678',
      status: 'ACTIVE',
      role: 'MEMBER',
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];
  const dummyCards: ProgramCard[] = [
    {
      id: 'card_1',
      title: '2026 하반기 정기연습',
      category: '정기연습',
      defaultLocationId: 'loc_1',
      defaultStartTime: '19:30',
      defaultEndTime: '21:30',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00Z',
    },
    {
      id: 'card_perf',
      title: '2026 봄 정기연주회',
      category: '연주',
      defaultLocationId: 'loc_hall',
      defaultStartTime: '19:00',
      defaultEndTime: '21:00',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00Z',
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

  it('renders creation form with mode tabs when editingSchedule is null', () => {
    const html = renderToString(
      <AdminScheduleForm
        editingSchedule={null}
        programCards={dummyCards}
        dynamicCategories={['정기연습', '추가연습', '연주']}
        dynamicParts={['Soprano', 'Alto', 'Tenor', 'Bass']}
        locationPresets={dummyLocations}
        members={dummyMembers}
        onSave={vi.fn()}
        onCancelEdit={vi.fn()}
        onOpenCreateCard={vi.fn()}
        onOpenEditCard={vi.fn()}
        onOpenLocationPickerModal={vi.fn()}
      />
    );

    expect(html).toContain('일정 등록');
    expect(html).toContain('단일');
    expect(html).toContain('매주');
    expect(html).toContain('주기');
    expect(html).toContain('직접선택');
    expect(html).toContain('카드');
    expect(html).toContain('Soprano, Alto, Tenor, Bass');
  });

  it('renders edit form when editingSchedule is provided', () => {
    const sampleSchedule: Schedule = {
      id: 'sch_1',
      title: '모차르트 집중 연습 1회차',
      date: '2026-10-22',
      startTime: '19:30',
      endTime: '21:30',
      locationName: '서초 연습실',
      category: '정기연습',
    };

    const html = renderToString(
      <AdminScheduleForm
        editingSchedule={sampleSchedule}
        programCards={dummyCards}
        dynamicCategories={['정기연습']}
        dynamicParts={['Soprano']}
        locationPresets={dummyLocations}
        members={dummyMembers}
        onSave={vi.fn()}
        onCancelEdit={vi.fn()}
        onOpenCreateCard={vi.fn()}
        onOpenEditCard={vi.fn()}
        onOpenLocationPickerModal={vi.fn()}
      />
    );

    expect(html).toContain('일정 수정');
    expect(html).toContain('모차르트 집중 연습 1회차');
    expect(html).toContain('← 뒤로');
    expect(html).toContain('저장');
  });

  it('does not overwrite practice time/location when selecting a performance card while category is practice (R2-2a)', async () => {
    const { container, root } = mountDom();
    const onSave = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      root.render(
        <AdminScheduleForm
          editingSchedule={null}
          programCards={dummyCards}
          dynamicCategories={['정기연습', '추가연습', '연주']}
          dynamicParts={['Soprano', 'Alto']}
          locationPresets={dummyLocations}
          members={dummyMembers}
          performanceCategories={['연주']}
          defaultPracticeStartTime="19:30"
          onSave={onSave}
          onCancelEdit={vi.fn()}
          onOpenCreateCard={vi.fn()}
          onOpenEditCard={vi.fn()}
          onOpenLocationPickerModal={vi.fn()}
        />
      );
    });

    const cardSelect = findNode(container, (n) => n.tagName === 'SELECT' && n.id === 'sch-program-card');
    expect(cardSelect).toBeTruthy();

    await act(async () => {
      getReactProps(cardSelect!).onChange?.({ target: { value: 'card_perf' } });
    });

    // Notice should appear and practice time/location must remain intact (19:30~21:30, 서초 연습실)
    expect(collectText(container)).toContain('공연 카드와 연결되었어요. 연습 시간·장소를 확인해 주세요.');

    const locSelect = findNode(container, (n) => n.tagName === 'SELECT' && n.id === 'sch-loc-select');
    expect(getReactProps(locSelect!).value).toBe('loc_1');

    const form = findNode(container, (n) => n.tagName === 'FORM');
    await act(async () => {
      await getReactProps(form!).onSubmit?.({ preventDefault: () => {} });
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    const created = onSave.mock.calls[0][0].schedules[0];
    expect(created.programId).toBe('card_perf');
    expect(created.category).toBe('정기연습');
    expect(created.startTime).toBe('19:30');
    expect(created.endTime).toBe('21:30');
    expect(created.locationName).toBe('서초 연습실');
  });

  it('restores default practice time and location when switching category from performance to practice on a linked performance card (R2-2b)', async () => {
    const { container, root } = mountDom();
    const onSave = vi.fn().mockResolvedValue(undefined);
    const linkedPerfSchedule: Schedule = {
      id: 'sch_perf_1',
      title: '2026 봄 정기연주회',
      date: '2026-05-20',
      startTime: '19:00',
      endTime: '21:00',
      locationId: 'loc_hall',
      locationName: '아트홀',
      category: '연주',
      programId: 'card_perf',
    };

    await act(async () => {
      root.render(
        <AdminScheduleForm
          editingSchedule={linkedPerfSchedule}
          programCards={dummyCards}
          dynamicCategories={['정기연습', '추가연습', '연주']}
          dynamicParts={['Soprano', 'Alto']}
          locationPresets={dummyLocations}
          members={dummyMembers}
          performanceCategories={['연주']}
          defaultPracticeStartTime="19:30"
          onSave={onSave}
          onCancelEdit={vi.fn()}
          onOpenCreateCard={vi.fn()}
          onOpenEditCard={vi.fn()}
          onOpenLocationPickerModal={vi.fn()}
        />
      );
    });

    const catSelect = findNode(container, (n) => n.tagName === 'SELECT' && n.id === 'sch-category');
    expect(catSelect).toBeTruthy();

    await act(async () => {
      getReactProps(catSelect!).onChange?.({ target: { value: '정기연습' } });
    });

    expect(collectText(container)).toContain('공연 카드와 연결되었어요. 연습 시간·장소를 확인해 주세요.');

    const locSelect = findNode(container, (n) => n.tagName === 'SELECT' && n.id === 'sch-loc-select');
    expect(getReactProps(locSelect!).value).toBe('loc_1');

    const form = findNode(container, (n) => n.tagName === 'FORM');
    await act(async () => {
      await getReactProps(form!).onSubmit?.({ preventDefault: () => {} });
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    const updates = onSave.mock.calls[0][0].updates;
    expect(updates.category).toBe('정기연습');
    expect(updates.startTime).toBe('19:30');
    expect(updates.endTime).toBe('21:30');
    expect(updates.locationName).toBe('서초 연습실');
  });

  it('preserves user-edited time (14:00~17:00) when selecting a program card afterward (R2-2)', async () => {
    const { container, root } = mountDom();
    const onSave = vi.fn().mockResolvedValue(undefined);

    await act(async () => {
      root.render(
        <AdminScheduleForm
          editingSchedule={null}
          programCards={dummyCards}
          dynamicCategories={['정기연습', '추가연습', '연주']}
          dynamicParts={['Soprano', 'Alto']}
          locationPresets={dummyLocations}
          members={dummyMembers}
          performanceCategories={['연주']}
          defaultPracticeStartTime="19:30"
          onSave={onSave}
          onCancelEdit={vi.fn()}
          onOpenCreateCard={vi.fn()}
          onOpenEditCard={vi.fn()}
          onOpenLocationPickerModal={vi.fn()}
        />
      );
    });

    // Simulate user editing start and end times via RoundTimePicker inputs
    const startInput = findNode(container, (n) => n.tagName === 'INPUT' && n.id === 'sch-start');
    const endInput = findNode(container, (n) => n.tagName === 'INPUT' && n.id === 'sch-end');
    expect(startInput).toBeTruthy();
    expect(endInput).toBeTruthy();

    await act(async () => {
      getReactProps(startInput!).onChange?.({ target: { value: '14:00' } });
      getReactProps(endInput!).onChange?.({ target: { value: '17:00' } });
    });

    // Now select regular practice card (which has defaultStartTime 19:30, defaultEndTime 21:30)
    const cardSelect = findNode(container, (n) => n.tagName === 'SELECT' && n.id === 'sch-program-card');
    await act(async () => {
      getReactProps(cardSelect!).onChange?.({ target: { value: 'card_1' } });
    });

    const form = findNode(container, (n) => n.tagName === 'FORM');
    await act(async () => {
      await getReactProps(form!).onSubmit?.({ preventDefault: () => {} });
    });

    expect(onSave).toHaveBeenCalledTimes(1);
    const created = onSave.mock.calls[0][0].schedules[0];
    expect(created.startTime).toBe('14:00');
    expect(created.endTime).toBe('17:00');
  });
});
