import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRoot } from 'react-dom/client';
import { StudioTour, type StudioTourStep } from './StudioTour';
import {
  STUDIO_TOUR_STORAGE_KEY,
  SCORE_TOUR_STORAGE_KEY,
  hasCompletedStudioTour,
  markStudioTourCompleted,
  resetStudioTour,
} from './studioTourStorage';

class MockEl {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  childNodes: MockEl[] = [];
  style: Record<string, unknown> & { setProperty: (k: string, v: string) => void } = {
    setProperty: (k: string, v: string) => {
      this.style[k] = v;
    },
  };
  ownerDocument: unknown;
  textContent = '';
  attributes: Record<string, string> = {};
  className = '';
  classListSet = new Set<string>();
  classList = {
    add: (cls: string) => this.classListSet.add(cls),
    remove: (cls: string) => this.classListSet.delete(cls),
    contains: (cls: string) => this.classListSet.has(cls),
  };
  focused = false;

  constructor(tag = 'DIV', doc?: unknown) {
    this.nodeName = tag;
    this.tagName = tag;
    this.ownerDocument = doc;
  }
  appendChild(c: MockEl) {
    this.childNodes.push(c);
    return c;
  }
  removeChild(c: MockEl) {
    const i = this.childNodes.indexOf(c);
    if (i !== -1) this.childNodes.splice(i, 1);
    return c;
  }
  insertBefore(c: MockEl) {
    this.childNodes.push(c);
    return c;
  }
  addEventListener() {}
  removeEventListener() {}
  focus() {
    this.focused = true;
  }
  getBoundingClientRect() {
    return { top: 80, bottom: 124, left: 260, right: 374, width: 114, height: 44 };
  }
  dispatchEvent(event: { type: string }) {
    const key = Object.keys(this).find((k) => k.startsWith('__reactProps'));
    if (key) {
      const handlerName = 'on' + event.type.charAt(0).toUpperCase() + event.type.slice(1);
      const props = (this as unknown as Record<string, Record<string, unknown>>)[key];
      if (typeof props?.[handlerName] === 'function') {
        (props[handlerName] as (e: unknown) => void)(event);
      }
    }
    return true;
  }
  setAttribute(name: string, val: string) {
    this.attributes[name] = String(val);
    if (name === 'class') this.className = String(val);
  }
  getAttribute(name: string): string | null {
    return name === 'class'
      ? this.className || this.attributes[name] || null
      : this.attributes[name] ?? null;
  }
  removeAttribute(name: string) {
    delete this.attributes[name];
  }
}

function collectText(el: MockEl): string {
  return (el.textContent || '') + el.childNodes.map(collectText).join('');
}

function findButtonByText(el: MockEl, text: string): MockEl | null {
  if (el.tagName === 'BUTTON' && collectText(el).trim() === text) return el;
  for (const c of el.childNodes) {
    const found = findButtonByText(c, text);
    if (found) return found;
  }
  return null;
}

function findByRole(el: MockEl, role: string): MockEl | null {
  if (el.getAttribute('role') === role) return el;
  for (const c of el.childNodes) {
    const found = findByRole(c, role);
    if (found) return found;
  }
  return null;
}

describe('StudioTour (Plan 32 §3)', () => {
  let store: Map<string, string>;
  let origDoc: unknown;
  let origWin: unknown;
  let mockDoc: {
    createElement: (tag: string) => MockEl;
    createElementNS: (_ns: string, tag: string) => MockEl;
    createTextNode: (t?: string) => MockEl;
    documentElement: MockEl;
    body: MockEl;
    head: MockEl;
    activeElement: null;
    keydownListeners: Array<(e: { key: string; preventDefault: () => void }) => void>;
    addEventListener: (ev: string, cb: (e: { key: string; preventDefault: () => void }) => void) => void;
    removeEventListener: (ev: string, cb: (e: { key: string; preventDefault: () => void }) => void) => void;
  };

  beforeEach(() => {
    store = new Map<string, string>();
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    };
    origDoc = (globalThis as unknown as { document: unknown }).document;
    origWin = (globalThis as unknown as { window: unknown }).window;

    mockDoc = {
      createElement: (tag: string) => new MockEl(tag.toUpperCase(), mockDoc),
      createElementNS: (_ns: string, tag: string) => new MockEl(tag.toUpperCase(), mockDoc),
      createTextNode: (t = '') => {
        const el = new MockEl('#TEXT', mockDoc);
        el.textContent = t;
        return el;
      },
      documentElement: new MockEl('HTML'),
      body: new MockEl('BODY'),
      head: new MockEl('HEAD'),
      activeElement: null,
      keydownListeners: [],
      addEventListener: (ev, cb) => {
        if (ev === 'keydown') mockDoc.keydownListeners.push(cb);
      },
      removeEventListener: (ev, cb) => {
        if (ev === 'keydown') {
          const i = mockDoc.keydownListeners.indexOf(cb);
          if (i !== -1) mockDoc.keydownListeners.splice(i, 1);
        }
      },
    };

    (globalThis as unknown as { document: unknown }).document = mockDoc;
    (globalThis as unknown as { window: unknown }).window = {
      document: mockDoc,
      localStorage: mockStorage,
      innerWidth: 390,
      innerHeight: 844,
      HTMLIFrameElement: MockEl,
      addEventListener: () => {},
      removeEventListener: () => {},
    };
    (globalThis as unknown as { localStorage: unknown }).localStorage = mockStorage;
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });

  afterEach(() => {
    (globalThis as unknown as { document: unknown }).document = origDoc;
    (globalThis as unknown as { window: unknown }).window = origWin;
  });

  const makeSteps = (includeThirdTarget = true): StudioTourStep[] => {
    const t1 = new MockEl('DIV', mockDoc) as unknown as HTMLElement;
    const t2 = new MockEl('BUTTON', mockDoc) as unknown as HTMLElement;
    const t3 = new MockEl('BUTTON', mockDoc) as unknown as HTMLElement;
    return [
      {
        id: 'view-mode',
        title: '보기 방식',
        description: '격자와 목록 중 편한 모양으로 바꿔요.',
        getTarget: () => t1,
      },
      {
        id: 'play-all',
        title: '전체 재생',
        description: '곡을 골라 이어 듣고, 악보도 이어서 볼 수 있어요.',
        getTarget: () => t2,
      },
      {
        id: 'piece-card',
        title: '곡 카드',
        description: '악보를 열면 공연 전체를 이어서 볼 수 있어요.',
        getTarget: () => (includeThirdTarget ? t3 : null),
      },
    ];
  };

  it('starts when storage key is absent and saves "1" upon clicking "완료"', async () => {
    const container = new MockEl('DIV', mockDoc);
    const root = createRoot(container as unknown as HTMLElement);
    const steps = makeSteps(true);

    await act(async () => {
      root.render(<StudioTour steps={steps} enabled />);
    });

    const dialog = findByRole(container, 'dialog');
    expect(dialog).not.toBeNull();
    expect(collectText(container)).toContain('보기 방식');

    const next1 = findButtonByText(container, '다음');
    expect(next1?.focused).toBe(true);
    await act(async () => {
      next1?.dispatchEvent({ type: 'click' });
    });
    expect(collectText(container)).toContain('전체 재생');

    const next2 = findButtonByText(container, '다음');
    await act(async () => {
      next2?.dispatchEvent({ type: 'click' });
    });
    expect(collectText(container)).toContain('곡 카드');

    const doneBtn = findButtonByText(container, '완료');
    expect(doneBtn).not.toBeNull();
    await act(async () => {
      doneBtn?.dispatchEvent({ type: 'click' });
    });

    expect(findByRole(container, 'dialog')).toBeNull();
    expect(store.get(STUDIO_TOUR_STORAGE_KEY)).toBe('1');

    await act(async () => {
      root.unmount();
    });
  });

  it('does not start when storage key is already "1"', async () => {
    store.set(STUDIO_TOUR_STORAGE_KEY, '1');
    const container = new MockEl('DIV', mockDoc);
    const root = createRoot(container as unknown as HTMLElement);

    await act(async () => {
      root.render(<StudioTour steps={makeSteps(true)} enabled />);
    });

    expect(findByRole(container, 'dialog')).toBeNull();

    await act(async () => {
      root.unmount();
    });
  });

  it('uses the supplied storage key without affecting the studio guide', async () => {
    const container = new MockEl('DIV', mockDoc);
    const root = createRoot(container as unknown as HTMLElement);

    await act(async () => {
      root.render(
        <StudioTour
          steps={makeSteps(true)}
          enabled
          storageKey={SCORE_TOUR_STORAGE_KEY}
        />
      );
    });

    await act(async () => {
      findButtonByText(container, '건너뛰기')?.dispatchEvent({ type: 'click' });
    });

    expect(store.get(SCORE_TOUR_STORAGE_KEY)).toBe('1');
    expect(store.has(STUDIO_TOUR_STORAGE_KEY)).toBe(false);

    await act(async () => {
      root.unmount();
    });
  });

  it('saves "1" and closes on "건너뛰기" or Escape key', async () => {
    const container = new MockEl('DIV', mockDoc);
    const root = createRoot(container as unknown as HTMLElement);

    await act(async () => {
      root.render(<StudioTour steps={makeSteps(true)} enabled />);
    });

    const skipBtn = findButtonByText(container, '건너뛰기');
    expect(skipBtn).not.toBeNull();
    await act(async () => {
      skipBtn?.dispatchEvent({ type: 'click' });
    });

    expect(findByRole(container, 'dialog')).toBeNull();
    expect(store.get(STUDIO_TOUR_STORAGE_KEY)).toBe('1');

    await act(async () => {
      root.unmount();
    });
  });

  it('saves "1" and closes when Escape is pressed', async () => {
    const container = new MockEl('DIV', mockDoc);
    const root = createRoot(container as unknown as HTMLElement);

    await act(async () => {
      root.render(<StudioTour steps={makeSteps(true)} enabled />);
    });

    await act(async () => {
      mockDoc.keydownListeners.forEach((listener) =>
        listener({ key: 'Escape', preventDefault: () => {} })
      );
    });

    expect(findByRole(container, 'dialog')).toBeNull();
    expect(store.get(STUDIO_TOUR_STORAGE_KEY)).toBe('1');

    await act(async () => {
      root.unmount();
    });
  });

  it('skips steps whose target element is missing (e.g. 0 pieces)', async () => {
    const container = new MockEl('DIV', mockDoc);
    const root = createRoot(container as unknown as HTMLElement);
    const steps = makeSteps(false);

    await act(async () => {
      root.render(<StudioTour steps={steps} enabled />);
    });

    expect(collectText(container)).toContain('보기 방식');
    await act(async () => {
      findButtonByText(container, '다음')?.dispatchEvent({ type: 'click' });
    });
    expect(collectText(container)).toContain('전체 재생');
    await act(async () => {
      findButtonByText(container, '다음')?.dispatchEvent({ type: 'click' });
      await Promise.resolve();
    });
    expect(collectText(container)).toContain('전체 재생');
    expect(findButtonByText(container, '완료')).not.toBeNull();
    expect(collectText(container)).not.toContain('곡 카드');

    await act(async () => {
      root.unmount();
    });
  });

  it('runs step callbacks on entry, advance, and dismissal', async () => {
    const container = new MockEl('DIV', mockDoc);
    const root = createRoot(container as unknown as HTMLElement);
    const exits: ('next' | 'dismiss')[] = [];
    const onEnter = vi.fn();
    const onExit = (reason: 'next' | 'dismiss') => exits.push(reason);
    const steps = makeSteps(true).map((step, index) =>
      index < 2 ? { ...step, onEnter, onExit } : step
    );

    await act(async () => {
      root.render(<StudioTour steps={steps} enabled />);
    });
    expect(onEnter).toHaveBeenCalledOnce();

    await act(async () => {
      findButtonByText(container, '다음')?.dispatchEvent({ type: 'click' });
    });
    expect(exits).toEqual(['next']);

    await act(async () => {
      findButtonByText(container, '건너뛰기')?.dispatchEvent({ type: 'click' });
    });
    expect(exits).toEqual(['next', 'dismiss']);

    await act(async () => {
      root.unmount();
    });
  });

  it('renders each line of a multiline description', async () => {
    const container = new MockEl('DIV', mockDoc);
    const root = createRoot(container as unknown as HTMLElement);
    const steps = makeSteps(true);
    steps[0].description = '첫째 줄\n둘째 줄';

    await act(async () => {
      root.render(<StudioTour steps={steps} enabled />);
    });

    expect(collectText(container)).toContain('첫째 줄\n둘째 줄');

    await act(async () => {
      root.unmount();
    });
  });

  it('resetStudioTour clears moonchoir_studio_tour_v1 so tour can replay', () => {
    markStudioTourCompleted();
    markStudioTourCompleted(SCORE_TOUR_STORAGE_KEY);
    expect(hasCompletedStudioTour()).toBe(true);
    expect(store.get(STUDIO_TOUR_STORAGE_KEY)).toBe('1');
    expect(hasCompletedStudioTour(SCORE_TOUR_STORAGE_KEY)).toBe(true);

    resetStudioTour();
    resetStudioTour(SCORE_TOUR_STORAGE_KEY);
    expect(hasCompletedStudioTour()).toBe(false);
    expect(hasCompletedStudioTour(SCORE_TOUR_STORAGE_KEY)).toBe(false);
    expect(store.has(STUDIO_TOUR_STORAGE_KEY)).toBe(false);
    expect(store.has(SCORE_TOUR_STORAGE_KEY)).toBe(false);
  });
});
