import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('leaflet', () => ({
  default: {
    map: vi.fn(),
    tileLayer: vi.fn(),
    marker: vi.fn(),
    circle: vi.fn(),
    icon: vi.fn(),
  },
}));

vi.mock('./components/audio/FullPlayer', () => ({
  FullPlayer: ({
    onOpenScore,
  }: {
    onOpenScore?: (piece: {
      id: string;
      title: string;
      scoreUrl: string;
      isArchived: boolean;
      createdAt: string;
      updatedAt: string;
    }) => void;
  }) =>
    React.createElement(
      'button',
      {
        type: 'button',
        className: 'test-full-player-open-external-score',
        onClick: () =>
          onOpenScore?.({
            id: 'piece_external',
            title: '외부 악보 곡',
            scoreUrl: 'https://scores.example.test/external.pdf',
            isArchived: false,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
          }),
      },
      '외부 악보 열기'
    ),
}));

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { bindDeviceProfile, clearDeviceProfile } from './services/auth';
import { sheetsService } from './services/sheets';
import type { BoundDeviceProfile, Schedule } from './types/rollbook';

class MockElement {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  childNodes: any[] = [];
  attributes: Record<string, string> = {};
  style: any = {};
  ownerDocument: any;
  textContent = '';
  srcObject: any = null;
  videoWidth = 640;
  videoHeight = 480;
  readyState = 4;
  HAVE_ENOUGH_DATA = 4;
  scrollLeft = 0;
  scrollWidth = 0;
  clientWidth = 0;
  offsetWidth = 0;
  offsetLeft = 0;

  get children() {
    return this.childNodes.filter((n) => n && n.nodeType === 1);
  }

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
  setAttribute(name: string, value: string) {
    this.attributes[name] = String(value);
  }
  removeAttribute(name: string) {
    delete this.attributes[name];
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
  focus() {}
  scrollTo() {}
  getContext() {
    return {
      drawImage: vi.fn(),
      getImageData: vi.fn(() => ({
        data: new Uint8ClampedArray(4),
        width: 1,
        height: 1,
      })),
    };
  }
  play() {
    return Promise.resolve();
  }
  pause() {}
}

class MockHTMLIFrameElement extends MockElement {}

function findNodeByClass(root: MockElement, className: string): MockElement | null {
  const propsKey = Object.keys(root).find((key) => key.startsWith('__reactProps'));
  if (propsKey) {
    const props = Reflect.get(root, propsKey);
    if (
      props &&
      typeof props === 'object' &&
      'className' in props &&
      props.className === className
    ) {
      return root;
    }
  }
  for (const child of root.childNodes) {
    if (child instanceof MockElement) {
      const found = findNodeByClass(child, className);
      if (found) return found;
    }
  }
  return null;
}

interface HistoryEntry {
  state: any;
  title: string;
  url: string;
}

describe('App Route Overlays (C2: QR & RSVP)', () => {
  let historyStack: HistoryEntry[];
  let historyIndex: number;
  let listeners: Record<string, Set<EventListener>>;
  let stopTrackSpy: any;

  const mockProfile: BoundDeviceProfile = {
    memberId: 'mem_target_01',
    name: '김단원',
    part: '소프라노',
    phoneLast4: '1234',
    boundAt: '2026-10-17T10:00:00Z',
  };

  const normalSchedule: Schedule = {
    id: 'sch_active_qr',
    title: '정기연습',
    category: '정기연습',
    date: '2026-11-21',
    startTime: '19:30',
    endTime: '21:30',
    locationName: '문콰이어 연습실',
    targetLat: 37.5665,
    targetLon: 126.978,
  };

  const hiddenSchedule: Schedule = {
    id: 'sch_hidden_target_only',
    title: '타겟 전용 비공개 연습',
    category: '기타',
    date: '2026-11-21',
    startTime: '14:00',
    endTime: '16:00',
    locationName: '제2연습실',
    visibility: 'TARGETS_ONLY',
    targetMemberIds: ['mem_other_user'], // mockProfile is NOT in targetMemberIds
  };

  beforeEach(() => {
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
    (globalThis as any).Element = MockElement;
    (globalThis as any).HTMLElement = MockElement;
    (globalThis as any).HTMLIFrameElement = MockHTMLIFrameElement;

    const storageMap = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => storageMap.get(key) ?? null,
      setItem: (key: string, val: string) => storageMap.set(key, val),
      removeItem: (key: string) => storageMap.delete(key),
      clear: () => storageMap.clear(),
    });

    historyStack = [{ state: null, title: '', url: '#/today' }];
    historyIndex = 0;
    listeners = {
      hashchange: new Set(),
      popstate: new Set(),
    };

    const mockLocation = {
      get hash() {
        return historyStack[historyIndex]?.url ?? '';
      },
      set hash(val: string) {
        if (historyStack[historyIndex]) {
          historyStack[historyIndex].url = val;
        }
      },
      pathname: '/',
      search: '',
      href: 'http://localhost/#/today',
    };

    const mockHistory = {
      get state() {
        return historyStack[historyIndex]?.state ?? null;
      },
      pushState: vi.fn((state: any, title: string, url?: string | URL | null) => {
        const urlStr = String(url ?? '');
        historyIndex++;
        historyStack = historyStack.slice(0, historyIndex);
        historyStack.push({ state, title, url: urlStr });
      }),
      replaceState: vi.fn((state: any, title: string, url?: string | URL | null) => {
        const urlStr = String(url ?? '');
        if (historyStack[historyIndex]) {
          historyStack[historyIndex] = { state, title, url: urlStr };
        }
      }),
      back: vi.fn(() => {
        if (historyIndex > 0) {
          historyIndex--;
          const event = { type: 'popstate', state: historyStack[historyIndex]?.state } as unknown as Event;
          act(() => {
            listeners.popstate.forEach((cb) => cb(event));
            listeners.hashchange.forEach((cb) => cb(event));
          });
        }
      }),
    };

    stopTrackSpy = vi.fn();
    const mockMediaStream = {
      getTracks: () => [{ stop: stopTrackSpy }],
    };

    const htmlElement = new MockElement('HTML');
    htmlElement.style = {
      setProperty: vi.fn(),
      removeProperty: vi.fn(),
    };

    (globalThis as any).requestAnimationFrame = vi.fn(() => 1);
    (globalThis as any).cancelAnimationFrame = vi.fn();

    const mockDoc = {
      nodeType: 9,
      nodeName: '#document',
      documentElement: htmlElement,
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

    vi.stubGlobal('document', mockDoc);
    vi.stubGlobal('location', mockLocation);
    vi.stubGlobal('history', mockHistory);
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(mockMediaStream),
      },
      geolocation: {
        getCurrentPosition: vi.fn(),
      },
    });
    const mockGetComputedStyle = vi.fn(() => ({ columnGap: '0px' }));
    vi.stubGlobal('getComputedStyle', mockGetComputedStyle);
    vi.stubGlobal('window', {
      document: mockDoc,
      location: mockLocation,
      history: mockHistory,
      open: vi.fn(),
      navigator: (globalThis as any).navigator,
      getComputedStyle: mockGetComputedStyle,
      addEventListener: vi.fn((event: string, cb: EventListener) => {
        if (!listeners[event]) listeners[event] = new Set();
        listeners[event].add(cb);
      }),
      removeEventListener: vi.fn((event: string, cb: EventListener) => {
        listeners[event]?.delete(cb);
      }),
      dispatchEvent: vi.fn((event: Event) => {
        listeners[event.type]?.forEach((cb) => cb(event));
        return true;
      }),
      HTMLIFrameElement: MockHTMLIFrameElement,
      requestAnimationFrame: vi.fn(),
      cancelAnimationFrame: vi.fn(),
      setInterval: globalThis.setInterval.bind(globalThis),
      clearInterval: globalThis.clearInterval.bind(globalThis),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      matchMedia: vi.fn(() => ({
        matches: false,
        addListener: vi.fn(),
        removeListener: vi.fn(),
      })),
    });

    // Mock sheetsService data
    vi.spyOn(sheetsService, 'refreshRemoteData').mockResolvedValue(true);
    vi.spyOn(sheetsService, 'getSchedules').mockReturnValue([normalSchedule, hiddenSchedule]);
    vi.spyOn(sheetsService, 'getMembers').mockReturnValue([
      {
        id: mockProfile.memberId,
        name: mockProfile.name,
        part: mockProfile.part,
        phoneLast4: mockProfile.phoneLast4,
        role: 'MEMBER',
        status: 'ACTIVE',
        createdAt: '2026-01-01',
        joinedAt: '2026-01-01',
      },
    ]);
    vi.spyOn(sheetsService, 'getSchedulesForMember').mockImplementation((memberId) => {
      if (memberId === mockProfile.memberId) {
        return [normalSchedule]; // hiddenSchedule is excluded for mockProfile
      }
      return [normalSchedule, hiddenSchedule];
    });
    vi.spyOn(sheetsService, 'getRSVPVotes').mockReturnValue([]);
    vi.spyOn(sheetsService, 'getMemberActivity').mockResolvedValue(null);
    vi.spyOn(sheetsService, 'fetchSeenState').mockResolvedValue([]);
    vi.spyOn(sheetsService, 'refreshPracticeCatalog').mockResolvedValue(
      sheetsService.getPracticeCatalog()
    );

    bindDeviceProfile(
      mockProfile.memberId,
      mockProfile.name,
      mockProfile.part,
      mockProfile.phoneLast4
    );
  });

  afterEach(() => {
    clearDeviceProfile();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('popstate closes QRScannerModal and stops camera stream track', async () => {
    // 1. Initial state at #/today
    historyStack = [{ state: null, title: '', url: '#/today' }];
    historyIndex = 0;

    const container = new MockElement('DIV');
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(React.createElement(App));
    });

    // 2. Open QR Scanner overlay via history push
    await act(async () => {
      historyIndex++;
      historyStack.push({
        state: { mcOverlay: true },
        title: '',
        url: '#/today?qr=1&sid=sch_active_qr',
      });
      const event = { type: 'popstate', state: { mcOverlay: true } } as unknown as Event;
      listeners.popstate.forEach((cb) => cb(event));
      listeners.hashchange.forEach((cb) => cb(event));
    });

    // Wait for camera initialization
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // Camera track should have been requested
    expect(navigator.mediaDevices.getUserMedia).toHaveBeenCalled();

    // 3. User taps back (popstate occurs, returns to #/today)
    await act(async () => {
      window.history.back();
    });

    expect(window.location.hash).toBe('#/today');
    expect(stopTrackSpy).toHaveBeenCalled();

    act(() => {
      root.unmount();
    });
  });

  it('does not render modal for hidden (TARGETS_ONLY) schedule and closes overlay', async () => {
    // Deep link directly into hidden schedule
    historyStack = [
      {
        state: null,
        title: '',
        url: '#/today?qr=1&sid=sch_hidden_target_only',
      },
    ];
    historyIndex = 0;

    const container = new MockElement('DIV');
    const root = createRoot(container as any);

    await act(async () => {
      root.render(React.createElement(App));
    });

    // Camera track should NOT be requested for hidden schedule
    expect(navigator.mediaDevices.getUserMedia).not.toHaveBeenCalled();

    act(() => {
      root.unmount();
    });
  });

  it('popstate closes RSVPModal', async () => {
    // Initial state at #/today
    historyStack = [{ state: null, title: '', url: '#/today' }];
    historyIndex = 0;

    const container = new MockElement('DIV');
    const root = createRoot(container as any);

    await act(async () => {
      root.render(React.createElement(App));
    });

    // Open RSVP overlay
    await act(async () => {
      historyIndex++;
      historyStack.push({
        state: { mcOverlay: true },
        title: '',
        url: '#/today?rsvp=1&sid=sch_active_qr',
      });
      const event = { type: 'popstate', state: { mcOverlay: true } } as unknown as Event;
      listeners.popstate.forEach((cb) => cb(event));
      listeners.hashchange.forEach((cb) => cb(event));
    });

    // Popstate back
    await act(async () => {
      window.history.back();
    });

    expect(window.location.hash).toBe('#/today');

    act(() => {
      root.unmount();
    });
  });

  it('replaces scheduleSheet overlay with qr from studio tab and returns to studio in one close (A-1)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-21T19:10:00+09:00'));

    const findNodes = (
      node: MockElement,
      pred: (n: MockElement) => boolean
    ): MockElement[] => {
      const out: MockElement[] = [];
      if (pred(node)) out.push(node);
      for (const child of node.childNodes) {
        if (child && typeof child === 'object' && child.nodeType === 1) {
          out.push(...findNodes(child as MockElement, pred));
        }
      }
      return out;
    };
    const getText = (node: unknown): string => {
      if (!node || typeof node !== 'object') return '';
      const el = node as {
        nodeType?: number;
        nodeValue?: string;
        textContent?: string;
        childNodes?: unknown[];
      };
      if (el.nodeType === 3) return el.nodeValue ?? '';
      return (el.textContent ?? '') + (el.childNodes ?? []).map(getText).join('');
    };
    const clickEl = (node: MockElement) => {
      const propsKey = Object.keys(node).find((k) => k.startsWith('__reactProps'));
      const props = propsKey
        ? (node as unknown as Record<string, { onClick?: (e: unknown) => void }>)[propsKey]
        : undefined;
      props?.onClick?.({ preventDefault: () => {}, stopPropagation: () => {} });
    };

    historyStack = [
      { state: null, title: '', url: '#/studio' },
      { state: { mcOverlay: true }, title: '', url: '#/home?d=2026-11-21&sheet=1&sid=sch_active_qr' },
    ];
    historyIndex = 1;

    const container = new MockElement('DIV');
    const root = createRoot(container as unknown as Element);

    try {
      await act(async () => {
        root.render(React.createElement(App));
      });

      const dialog = findNodes(container, (n) => n.getAttribute('role') === 'dialog')[0];
      expect(dialog).toBeDefined();
      const qrBtn = dialog
        ? findNodes(dialog, (n) => n.tagName === 'BUTTON').find((btn) =>
            getText(btn).includes('QR 찍기 / PIN 출석')
          )
        : undefined;
      expect(qrBtn).toBeDefined();

      // Clicking CTA replaces overlay instead of pushing a second overlay entry
      await act(async () => {
        if (qrBtn) clickEl(qrBtn);
      });

      expect(historyIndex).toBe(1);
      expect(window.location.hash).toContain('qr=1');
      expect(window.location.hash).toContain('sid=sch_active_qr');

      // Single back/close returns directly to #/studio (not back to scheduleSheet)
      await act(async () => {
        window.history.back();
      });
      expect(window.location.hash).toBe('#/studio');
    } finally {
      act(() => {
        root.unmount();
      });
      vi.useRealTimers();
    }
  });

  it('passes canonical activityModel.currentMember to ScheduleDetailSheet for old-ID bound merged member (A-1)', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-21T19:10:00+09:00'));

    const getText = (node: unknown): string => {
      if (!node || typeof node !== 'object') return '';
      const el = node as {
        nodeType?: number;
        nodeValue?: string;
        textContent?: string;
        childNodes?: unknown[];
      };
      if (el.nodeType === 3) return el.nodeValue ?? '';
      return (el.textContent ?? '') + (el.childNodes ?? []).map(getText).join('');
    };

    const repMember = {
      id: 'm_new',
      name: '김단원',
      part: '소프라노',
      phoneLast4: '1234',
      role: 'MEMBER' as const,
      status: 'ACTIVE' as const,
      memberStatus: '정단원' as const,
      createdAt: '2026-01-01',
      joinedAt: '2026-01-01',
    };
    const oldMember = {
      id: 'm_old',
      name: '김단원(구)',
      part: '소프라노',
      phoneLast4: '1234',
      role: 'MEMBER' as const,
      status: 'MERGED' as const,
      mergedIntoId: 'm_new',
      memberStatus: '정단원' as const,
      createdAt: '2025-01-01',
      joinedAt: '2025-01-01',
    };
    const customSchedule: Schedule = {
      ...normalSchedule,
      id: 'sch_merged_target',
      targetAudienceType: 'CUSTOM_MEMBERS',
      targetMemberIds: ['m_new'],
    };

    bindDeviceProfile('m_old', '김단원(구)', '소프라노', '1234');
    vi.spyOn(sheetsService, 'getMembers').mockImplementation((includeMerged?: boolean) =>
      includeMerged ? [repMember, oldMember] : [repMember]
    );
    vi.spyOn(sheetsService, 'getSchedules').mockReturnValue([customSchedule]);
    vi.spyOn(sheetsService, 'getSchedulesForMember').mockReturnValue([customSchedule]);
    vi.spyOn(sheetsService, 'reconcileAttendance').mockReturnValue([]);

    historyStack = [
      {
        state: { mcOverlay: true },
        title: '',
        url: '#/home?d=2026-11-21&sheet=1&sid=sch_merged_target',
      },
    ];
    historyIndex = 0;

    const container = new MockElement('DIV');
    const root = createRoot(container as unknown as Element);

    try {
      await act(async () => {
        root.render(React.createElement(App));
      });

      const findDialog = (node: MockElement): MockElement | undefined => {
        if (node.getAttribute('role') === 'dialog') return node;
        for (const child of node.childNodes) {
          if (child && typeof child === 'object' && child.nodeType === 1) {
            const found = findDialog(child as MockElement);
            if (found) return found;
          }
        }
        return undefined;
      };
      const dialog = findDialog(container);
      expect(dialog).toBeDefined();
      const text = getText(dialog);
      // Representative m_new is in targetMemberIds, so merged old-ID member must see 필참 + QR CTA
      expect(text).toContain('필참');
      expect(text).toContain('QR 찍기 / PIN 출석');
    } finally {
      act(() => {
        root.unmount();
      });
      vi.useRealTimers();
    }
  });

  it('opens a single-piece external score in a new tab from the full player', async () => {
    historyStack = [{ state: null, title: '', url: '#/studio?player=1' }];
    historyIndex = 0;

    const container = new MockElement('DIV');
    const root = createRoot(container as any);
    await act(async () => {
      root.render(React.createElement(App));
    });

    const button = findNodeByClass(container, 'test-full-player-open-external-score');
    expect(button).not.toBeNull();
    if (!button) throw new Error('External score action was not rendered');
    const propsKey = Object.keys(button).find((key) => key.startsWith('__reactProps'));
    if (!propsKey) throw new Error('External score action has no React props');

    await act(async () => {
      const props = Reflect.get(button, propsKey);
      if (!props || typeof props !== 'object' || !('onClick' in props) || typeof props.onClick !== 'function') {
        throw new Error('External score action has no click handler');
      }
      props.onClick();
    });

    expect(window.open).toHaveBeenCalledWith(
      'https://scores.example.test/external.pdf',
      '_blank',
      'noopener,noreferrer'
    );
    act(() => root.unmount());
  });
});
