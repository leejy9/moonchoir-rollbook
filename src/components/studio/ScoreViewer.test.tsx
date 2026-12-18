import { act } from 'react';
import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createRoot } from 'react-dom/client';
import { ScoreViewer } from './ScoreViewer';
import { ScoreViewOptionsMenu } from './ScoreViewOptionsMenu';
import { sheetsService } from '../../services/sheets';
import {
  PREFERENCE_KEYS,
  readPreferenceState,
  resetStorage,
  writePreference,
} from '../../services/sheetsStorage';
import { isScoreViewOptions } from '../../utils/scoreViewOptions';
import { AudioPlayerContext, type AudioPlayerContextValue, type QueueSource } from '../audio/audioPlayerContext';
import type { AppConfig, PracticePiece } from '../../types/rollbook';
import type { PlayableTrackItem } from '../../utils/audioQueue';

class MockElement {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  childNodes: MockElement[] = [];
  style: Record<string, string> = {};
  ownerDocument: unknown;
  textContent = '';
  eventListeners: Record<string, ((e: unknown) => void)[]> = {};
  attributes: Record<string, string> = {};

  constructor(tag = 'DIV', doc?: unknown) {
    this.nodeName = tag;
    this.tagName = tag;
    this.ownerDocument = doc || (globalThis as unknown as { document: unknown })?.document;
  }

  appendChild(child: MockElement) {
    this.childNodes.push(child);
    return child;
  }

  removeChild(child: MockElement) {
    const idx = this.childNodes.indexOf(child);
    if (idx !== -1) this.childNodes.splice(idx, 1);
    return child;
  }

  insertBefore(child: MockElement) {
    this.childNodes.push(child);
    return child;
  }

  addEventListener(event: string, handler: (e: unknown) => void) {
    if (!this.eventListeners[event]) this.eventListeners[event] = [];
    this.eventListeners[event].push(handler);
  }

  removeEventListener(event: string, handler: (e: unknown) => void) {
    const arr = this.eventListeners[event];
    if (arr) {
      const idx = arr.indexOf(handler);
      if (idx !== -1) arr.splice(idx, 1);
    }
  }

  dispatchEvent(event: { type: string }) {
    this.eventListeners[event.type]?.forEach((cb) => cb(event));
    return true;
  }

  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  closest(selector: string) {
    return selector === '[data-guide-tour]' && this.attributes['data-guide-tour'] !== undefined
      ? this
      : null;
  }
  removeAttribute() {}
  focus() {}
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 400, height: 600, right: 400, bottom: 600, x: 0, y: 0, toJSON: () => ({}) };
  }
}

class MockHTMLIFrameElement extends MockElement {}

function createPlayingTrack(pieceId: string): PlayableTrackItem {
  return {
    track: {
      id: `track_${pieceId}`,
      pieceId,
      label: 'MR',
      kind: 'MR',
      source: 'r2',
      orderIndex: 0,
      storageKey: `audio/${pieceId}.m4a`,
      url: '',
      isArchived: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    },
    pieceTitle: pieceId,
    playbackUrl: `https://media.test.workers.dev/audio/${pieceId}.m4a`,
  };
}

function createPlayerContext(
  currentTrack: PlayableTrackItem | null,
  queueSource: QueueSource
): AudioPlayerContextValue {
  return {
    currentTrack,
    queue: currentTrack ? [currentTrack] : [],
    currentIndex: currentTrack ? 0 : -1,
    queueSource,
    isPlaying: Boolean(currentTrack),
    isBlocked: false,
    playbackSpeed: 1,
    repeatMode: 'off',
    playTrack: vi.fn(),
    playQueue: vi.fn(),
    playQueueIndex: vi.fn(),
    togglePlay: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    seekTo: vi.fn(),
    seekRelative: vi.fn(),
    setSpeed: vi.fn(),
    cycleSpeed: vi.fn(),
    cycleRepeat: vi.fn(),
    previousTrack: vi.fn(),
    nextTrack: vi.fn(),
    closePlayer: vi.fn(),
    audioElementRef: { current: null },
  };
}

function findNodesByClass(root: MockElement, className: string): MockElement[] {
  const found: MockElement[] = [];
  const reactPropsKey = Object.keys(root).find((key) => key.startsWith('__reactProps'));
  if (reactPropsKey) {
    const props = (root as unknown as Record<string, Record<string, unknown>>)[reactPropsKey];
    if (typeof props.className === 'string' && props.className.split(' ').includes(className)) {
      found.push(root);
    }
  }
  if (!Array.isArray(root.childNodes)) return found;
  for (const child of root.childNodes) {
    found.push(...findNodesByClass(child, className));
  }
  return found;
}

function clickNode(node: MockElement): void {
  const propsKey = Object.keys(node).find((key) => key.startsWith('__reactProps'));
  if (!propsKey) throw new Error('Node has no React props');
  const props = (node as unknown as Record<string, { onClick?: () => void }>)[propsKey];
  if (!props.onClick) throw new Error('Node has no click handler');
  props.onClick();
}

function getNodeProps(node: MockElement): Record<string, unknown> {
  const propsKey = Object.keys(node).find((key) => key.startsWith('__reactProps'));
  if (!propsKey) throw new Error('Node has no React props');
  return (node as unknown as Record<string, Record<string, unknown>>)[propsKey];
}

function findNodeByAriaLabel(nodes: MockElement[], label: string): MockElement {
  const node = nodes.find((candidate) => getNodeProps(candidate)['aria-label'] === label);
  if (!node) throw new Error(`Could not find node with aria-label "${label}"`);
  return node;
}

// Track mocked PDFViewer instances
interface MockPDFViewerInstance {
  setDocument: ReturnType<typeof vi.fn>;
  currentPageNumber: number;
  currentScaleValue: string;
  currentScale: number;
  scrollMode: number;
  spreadMode: number;
  scrollModeWrites: number[];
  spreadModeWrites: number[];
  increaseScale: ReturnType<typeof vi.fn>;
  decreaseScale: ReturnType<typeof vi.fn>;
  updateScale: ReturnType<typeof vi.fn>;
}

let lastMockViewer: MockPDFViewerInstance | null = null;
let viewerConstructCount = 0;
let lastEventBus: { on: (event: string, handler: (data?: unknown) => void) => void; emit: (event: string, data?: unknown) => void } | null = null;
let pdfjsLibAtViewerInit: unknown = null;
let mockNumPages = 5;
const mockTaskDestroy = vi.fn();
const mockDocCleanup = vi.fn();

vi.mock('pdfjs-dist', () => ({
  GlobalWorkerOptions: { workerSrc: '' },
  getDocument: vi.fn().mockImplementation(() => ({
    promise: Promise.resolve({
      numPages: mockNumPages,
      cleanup: mockDocCleanup,
    }),
    destroy: mockTaskDestroy,
  })),
}));

vi.mock('pdfjs-dist/web/pdf_viewer.mjs', () => {
  return {
    EventBus: class {
      private handlers: Record<string, ((data?: unknown) => void)[]> = {};
      constructor() {
        pdfjsLibAtViewerInit = (globalThis as { pdfjsLib?: unknown }).pdfjsLib;
        if (!pdfjsLibAtViewerInit) {
          throw new TypeError("Cannot destructure property 'AbortException' of 'globalThis.pdfjsLib'");
        }
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        lastEventBus = this;
      }
      on(event: string, handler: (data?: unknown) => void) {
        if (!this.handlers[event]) this.handlers[event] = [];
        this.handlers[event].push(handler);
      }
      emit(event: string, data?: unknown) {
        this.handlers[event]?.forEach((h) => h(data));
      }
    },
    PDFViewer: class implements MockPDFViewerInstance {
      currentPageNumber = 1;
      currentScaleValue = 'auto';
      currentScale = 1.0;
      private _scrollMode = 0;
      private _spreadMode = 0;
      scrollModeWrites: number[] = [];
      spreadModeWrites: number[] = [];
      get scrollMode() {
        return this._scrollMode;
      }
      set scrollMode(mode: number) {
        this._scrollMode = mode;
        this.scrollModeWrites.push(mode);
      }
      get spreadMode() {
        return this._spreadMode;
      }
      set spreadMode(mode: number) {
        this._spreadMode = mode;
        this.spreadModeWrites.push(mode);
      }
      setDocument = vi.fn((doc: unknown) => {
        if (doc) this.currentPageNumber = 1;
      });
      increaseScale = vi.fn();
      decreaseScale = vi.fn();
      updateScale = vi.fn();
      constructor() {
        if (!(globalThis as { pdfjsLib?: unknown }).pdfjsLib) {
          throw new TypeError("Cannot destructure property 'AbortException' of 'globalThis.pdfjsLib'");
        }
        viewerConstructCount += 1;
        // eslint-disable-next-line @typescript-eslint/no-this-alias
        lastMockViewer = this;
      }
    },
  };
});

vi.mock('pdfjs-dist/web/pdf_viewer.css', () => ({}));
vi.mock('pdfjs-dist/build/pdf.worker.min.mjs?url', () => ({ default: 'mock-worker-url' }));

function setupMockDom() {
  const mockWin: Record<string, unknown> = {
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    HTMLIFrameElement: MockHTMLIFrameElement,
    HTMLElement: MockElement,
    Element: MockElement,
  };

  const mockDoc: Record<string, unknown> = {
    nodeType: 9,
    nodeName: '#document',
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    activeElement: null,
    visibilityState: 'visible',
    defaultView: mockWin,
  };
  mockWin.document = mockDoc;
  mockDoc.documentElement = new MockElement('HTML', mockDoc);
  mockDoc.body = new MockElement('BODY', mockDoc);
  mockDoc.createElement = (tag: string) => new MockElement(tag.toUpperCase(), mockDoc);
  mockDoc.createElementNS = (_: unknown, tag: string) => new MockElement(tag.toUpperCase(), mockDoc);
  mockDoc.createTextNode = (text: string) => ({ nodeType: 3, nodeValue: text, ownerDocument: mockDoc });
  mockDoc.createComment = () => ({ nodeType: 8, ownerDocument: mockDoc });

  vi.stubGlobal('document', mockDoc);
  vi.stubGlobal('window', mockWin);

  const container = new MockElement('DIV', mockDoc);
  return { mockDoc, mockWin, container };
}

describe('ScoreViewer Component (J7 / Plan 24 T2-T3)', () => {
  const originalOpen = typeof window !== 'undefined' ? window.open : undefined;

  beforeEach(() => {
    vi.clearAllMocks();
    resetStorage();
    mockNumPages = 5;
    lastMockViewer = null;
    viewerConstructCount = 0;
    lastEventBus = null;
    pdfjsLibAtViewerInit = null;
    delete (globalThis as { pdfjsLib?: unknown }).pdfjsLib;
    if (typeof window !== 'undefined') {
      window.open = vi.fn();
    }
  });

  it('keeps view option controls compact, accessible, and bound to the same settings', async () => {
    const options = {
      fitMode: 'page-fit' as const,
      navMode: 'scroll' as const,
      spreadMode: 'single' as const,
      syncWithAudio: true,
    };
    const onChange = vi.fn();
    const html = renderToString(
      <ScoreViewOptionsMenu
        options={options}
        isSuiteMode
        onChange={onChange}
        onClose={vi.fn()}
      />
    );
    expect(html).toContain('>넘김</span>');
    expect(html).toContain('>쪽</span>');
    expect(html).toContain('>맞춤</span>');
    expect(html).not.toContain('>세로 스크롤<');
    expect(html).not.toContain('>페이지 넘김<');
    expect(html).not.toContain('>한 쪽 보기<');
    expect(html).not.toContain('>두 쪽 보기<');
    expect(html).not.toContain('>한 쪽 전체<');
    expect(html).not.toContain('>화면 폭<');
    expect(html).not.toContain('>켜짐<');
    expect(html).not.toContain('>꺼짐<');
    expect(html).toContain('aria-label="페이지 넘김" title="페이지 넘김"');
    expect(html).toContain('aria-label="두 쪽 보기" title="두 쪽 보기"');
    expect(html).toContain('aria-label="화면 폭" title="화면 폭"');
    expect(html.match(/class="score-view-options-choice"/g)).toHaveLength(6);
    expect(html.match(/class="score-view-options-choice-cell"/g)).toHaveLength(6);
    expect(html).toContain('width="16" height="16"');

    const { container } = setupMockDom();
    const root = createRoot(container as unknown as Element);
    await act(async () => {
      root.render(
        <ScoreViewOptionsMenu
          options={options}
          isSuiteMode
          onChange={onChange}
          onClose={vi.fn()}
        />
      );
    });

    const choiceButtons = findNodesByClass(
      container as unknown as MockElement,
      'score-view-options-choice'
    );
    expect(choiceButtons).toHaveLength(6);
    expect(
      choiceButtons.map((button) => getNodeProps(button)['aria-label'])
    ).toEqual([
      '세로 스크롤',
      '페이지 넘김',
      '한 쪽 보기',
      '두 쪽 보기',
      '한 쪽 전체',
      '화면 폭',
    ]);
    expect(
      choiceButtons.every((button) => getNodeProps(button).title === getNodeProps(button)['aria-label'])
    ).toBe(true);

    await act(async () => clickNode(findNodeByAriaLabel(choiceButtons, '페이지 넘김')));
    expect(onChange).toHaveBeenLastCalledWith({ ...options, navMode: 'page' });
    await act(async () => clickNode(findNodeByAriaLabel(choiceButtons, '두 쪽 보기')));
    expect(onChange).toHaveBeenLastCalledWith({ ...options, spreadMode: 'double' });
    await act(async () => clickNode(findNodeByAriaLabel(choiceButtons, '화면 폭')));
    expect(onChange).toHaveBeenLastCalledWith({ ...options, fitMode: 'page-width' });

    const syncToggle = findNodesByClass(
      container as unknown as MockElement,
      'score-view-options-toggle'
    )[0];
    if (!syncToggle) throw new Error('Audio sync toggle was not rendered');
    expect(getNodeProps(syncToggle)['aria-label']).toBe('음원 따라가기');
    expect(getNodeProps(syncToggle)['aria-checked']).toBe(true);
    await act(async () => clickNode(syncToggle));
    expect(onChange).toHaveBeenLastCalledWith({ ...options, syncWithAudio: false });

    await act(async () => root.unmount());
  });

  it('does not close the options menu on a guide bubble pointerdown', async () => {
    const { mockDoc, container } = setupMockDom();
    vi.stubGlobal('Element', MockElement);
    const onClose = vi.fn();
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(
        <ScoreViewOptionsMenu
          options={{
            fitMode: 'page-fit',
            navMode: 'scroll',
            spreadMode: 'single',
            syncWithAudio: false,
          }}
          isSuiteMode={false}
          onChange={vi.fn()}
          onClose={onClose}
        />
      );
    });

    const listener = (mockDoc.addEventListener as ReturnType<typeof vi.fn>).mock.calls.find(
      ([eventName]) => eventName === 'pointerdown'
    )?.[1] as ((event: PointerEvent) => void) | undefined;
    if (!listener) throw new Error('Options menu pointerdown listener was not registered');
    const bubble = new MockElement('DIV', mockDoc);
    bubble.setAttribute('data-guide-tour', '');
    listener({ target: bubble } as unknown as PointerEvent);

    expect(onClose).not.toHaveBeenCalled();

    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it('keeps an invalid saved view preference untouched until the user changes an option', () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);
    writePreference(PREFERENCE_KEYS.SCORE_VIEW_OPTIONS, { navMode: 'broken' });

    renderToString(<ScoreViewer pieceId={samplePieceWithStorage.id} onClose={vi.fn()} />);

    expect(readPreferenceState(PREFERENCE_KEYS.SCORE_VIEW_OPTIONS, isScoreViewOptions)).toEqual({
      kind: 'invalid',
    });
  });

  it('defers PDF viewer modes until pagesinit and applies options after the document is ready', async () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);
    const { container } = setupMockDom();
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(<ScoreViewer pieceId={samplePieceWithStorage.id} onClose={vi.fn()} />);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const optionsButton = findNodesByClass(
      container as unknown as MockElement,
      'score-viewer-options-btn'
    )[0];
    if (!optionsButton) throw new Error('View-options button was not rendered');
    await act(async () => clickNode(optionsButton));

    const optionChoices = findNodesByClass(
      container as unknown as MockElement,
      'score-view-options-choice'
    );
    await act(async () => clickNode(optionChoices[1]));
    expect(lastMockViewer?.scrollModeWrites).toEqual([]);
    expect(readPreferenceState(PREFERENCE_KEYS.SCORE_VIEW_OPTIONS, isScoreViewOptions)).toEqual({
      kind: 'ok',
      value: {
        fitMode: 'page-fit',
        navMode: 'page',
        spreadMode: 'single',
        syncWithAudio: true,
      },
    });

    act(() => lastEventBus?.emit('pagesinit'));
    expect(lastMockViewer?.scrollMode).toBe(3);

    const updatedChoices = findNodesByClass(
      container as unknown as MockElement,
      'score-view-options-choice'
    );
    await act(async () => clickNode(updatedChoices[3]));
    expect(lastMockViewer?.spreadMode).toBe(1);
    expect(lastMockViewer?.scrollMode).toBe(3);

    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it('forces one-page PDFs to single spread mode when double view is selected', async () => {
    mockNumPages = 1;
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);
    const { container } = setupMockDom();
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(<ScoreViewer pieceId={samplePieceWithStorage.id} onClose={vi.fn()} />);
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    const optionsButton = findNodesByClass(
      container as unknown as MockElement,
      'score-viewer-options-btn'
    )[0];
    if (!optionsButton) throw new Error('View-options button was not rendered');
    await act(async () => clickNode(optionsButton));
    const doubleViewButton = findNodesByClass(
      container as unknown as MockElement,
      'score-view-options-choice'
    )[3];
    await act(async () => clickNode(doubleViewButton));

    act(() => lastEventBus?.emit('pagesinit'));
    expect(lastMockViewer?.spreadMode).toBe(0);
    expect(lastMockViewer?.currentPageNumber).toBe(1);

    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    if (typeof window !== 'undefined' && originalOpen) {
      window.open = originalOpen;
    }
  });

  const samplePieceWithStorage: PracticePiece = {
    id: 'piece_storage_1',
    title: '테스트 합창곡',
    composer: '작곡가',
    arranger: '편곡자',
    scoreUrl: 'https://external-drive.com/score.pdf',
    scoreStorageKey: 'scores/piece_storage_1.pdf',
    isArchived: false,
    createdAt: '2026-11-20T00:00:00Z',
    updatedAt: '2026-11-20T00:00:00Z',
  };

  const samplePieceWithStorage2: PracticePiece = {
    id: 'piece_storage_2',
    title: '두번째 합창곡',
    composer: '작곡가2',
    scoreStorageKey: 'scores/piece_storage_2.pdf',
    isArchived: false,
    createdAt: '2026-11-21T00:00:00Z',
    updatedAt: '2026-11-21T00:00:00Z',
  };

  const samplePieceExternalOnly: PracticePiece = {
    id: 'piece_external_only',
    title: '외부 구글 드라이브 곡',
    composer: '작곡가',
    arranger: '편곡자',
    scoreUrl: 'https://drive.google.com/file/d/123/view',
    isArchived: false,
    createdAt: '2026-11-20T00:00:00Z',
    updatedAt: '2026-11-20T00:00:00Z',
  };

  const samplePieceNoScore: PracticePiece = {
    id: 'piece_no_score',
    title: '악보 없는 곡',
    isArchived: false,
    createdAt: '2026-11-22T00:00:00Z',
    updatedAt: '2026-11-22T00:00:00Z',
  };

  const dummyConfig: AppConfig = {
    rehearsalDay: '목요일',
    startTime: '19:30',
    lateGraceMinutes: 10,
    defaultLat: 37.5665,
    defaultLon: 126.978,
    defaultRadius: 100,
    adminPin: '1234',
    mediaPublicBaseUrl: 'https://media.test.workers.dev',
    practiceTrackKinds: ['가이드', '반주'],
    performanceCategories: ['연주'],
  };

  it('renders score viewer overlay with title, close button, view options, and enabled zoom-out button at 100%', () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const html = renderToString(
      <ScoreViewer pieceId={samplePieceWithStorage.id} onClose={vi.fn()} />
    );

    expect(html).toContain('score-viewer-overlay');
    expect(html).toContain('테스트 합창곡');
    expect(html).toContain('aria-label="닫기"');
    expect(html).toContain('aria-label="보기 설정"');
    expect(html).not.toContain('score-viewer-fit-btn');
    expect(html).toContain('aria-label="축소"');
    expect(html).not.toContain('disabled="" aria-label="축소"');
    expect(html).toContain('aria-label="확대"');
    expect(html).toContain('악보를 불러오는 중...');
  });

  it('shows failure state "악보를 열 수 없어요" and "새 탭에서 열기" button when only external scoreUrl exists', () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceExternalOnly],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const html = renderToString(
      <ScoreViewer pieceId={samplePieceExternalOnly.id} onClose={vi.fn()} />
    );

    expect(html).toContain('악보를 열 수 없어요');
    expect(html).toContain('새 탭에서 열기');
  });

  it('shows failure state when piece is not found in catalog', () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const html = renderToString(
      <ScoreViewer pieceId="non_existent" onClose={vi.fn()} />
    );

    expect(html).toContain('악보를 열 수 없어요');
  });

  it('renders suite header counter and fallback next/prev piece buttons in continuous suite mode (T3)', () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage, samplePieceExternalOnly, samplePieceNoScore],
      tracks: [],
      programPieces: [],
      performances: [
        {
          id: 'perf_suite',
          title: '겨울 정기연주회',
          performanceDate: '2026-12-24',
          venue: '아트홀',
          isArchived: false,
          createdAt: '2026-11-20T00:00:00Z',
          updatedAt: '2026-11-20T00:00:00Z',
        },
      ],
      performancePieces: [
        { performanceId: 'perf_suite', pieceId: samplePieceWithStorage.id, orderIndex: 0, isArchived: false },
        { performanceId: 'perf_suite', pieceId: samplePieceExternalOnly.id, orderIndex: 1, isArchived: false },
        { performanceId: 'perf_suite', pieceId: samplePieceNoScore.id, orderIndex: 2, isArchived: false },
      ],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const extHtml = renderToString(
      <ScoreViewer
        pieceId={samplePieceExternalOnly.id}
        performanceId="perf_suite"
        onChangePiece={vi.fn()}
        onClose={vi.fn()}
      />
    ).replace(/<!-- -->/g, '');

    expect(extHtml).toContain('2/3');
    expect(extHtml).toContain('외부 링크로 연결된 악보예요');
    expect(extHtml).toContain('새 탭에서 열기');
    expect(extHtml).toContain('이전 곡');
    expect(extHtml).toContain('다음 곡');
    // Middle non-PDF piece: footer right button must be suite-step "다음 곡 ›"
    expect(extHtml).toContain('aria-label="다음 곡"');

    const emptyHtml = renderToString(
      <ScoreViewer
        pieceId={samplePieceNoScore.id}
        performanceId="perf_suite"
        onChangePiece={vi.fn()}
        onClose={vi.fn()}
      />
    ).replace(/<!-- -->/g, '');

    expect(emptyHtml).toContain('3/3');
    expect(emptyHtml).toContain('이 곡에는 등록된 악보가 없어요');
    expect(emptyHtml).toContain('이전 곡');
    // Last non-PDF piece: footer right button must be disabled (not a dead enabled button)
    expect(emptyHtml).toContain('disabled="" aria-label="다음 쪽"');
  });

  it('follows a changed playing piece in the matching performance queue', async () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceExternalOnly, samplePieceNoScore],
      tracks: [],
      programPieces: [],
      performances: [
        {
          id: 'perf_suite',
          title: '겨울 정기연주회',
          performanceDate: '2026-12-24',
          venue: '아트홀',
          isArchived: false,
          createdAt: '2026-11-20T00:00:00Z',
          updatedAt: '2026-11-20T00:00:00Z',
        },
      ],
      performancePieces: [
        { performanceId: 'perf_suite', pieceId: samplePieceExternalOnly.id, orderIndex: 0, isArchived: false },
        { performanceId: 'perf_suite', pieceId: samplePieceNoScore.id, orderIndex: 1, isArchived: false },
      ],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const { container } = setupMockDom();
    const root = createRoot(container as unknown as Element);
    const onChangePiece = vi.fn();

    await act(async () => {
      root.render(
        <AudioPlayerContext.Provider
          value={createPlayerContext(createPlayingTrack(samplePieceExternalOnly.id), {
            kind: 'performance',
            id: 'perf_suite',
            title: '겨울 정기연주회',
          })}
        >
          <ScoreViewer
            pieceId={samplePieceExternalOnly.id}
            performanceId="perf_suite"
            onChangePiece={onChangePiece}
            onClose={vi.fn()}
          />
        </AudioPlayerContext.Provider>
      );
    });

    await act(async () => {
      root.render(
        <AudioPlayerContext.Provider
          value={createPlayerContext(createPlayingTrack(samplePieceNoScore.id), {
            kind: 'performance',
            id: 'perf_suite',
            title: '겨울 정기연주회',
          })}
        >
          <ScoreViewer
            pieceId={samplePieceExternalOnly.id}
            performanceId="perf_suite"
            onChangePiece={onChangePiece}
            onClose={vi.fn()}
          />
        </AudioPlayerContext.Provider>
      );
    });

    expect(onChangePiece).toHaveBeenCalledWith(samplePieceNoScore.id);
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it('resets to page one when playback advances after entering the previous piece at its last page', async () => {
    const thirdPiece: PracticePiece = {
      id: 'piece_three',
      title: '세 번째 곡',
      scoreStorageKey: 'scores/piece_three.pdf',
      isArchived: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    };
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage, samplePieceWithStorage2, thirdPiece],
      tracks: [],
      programPieces: [],
      performances: [
        {
          id: 'perf_suite',
          title: '겨울 정기연주회',
          performanceDate: '2026-12-24',
          venue: '아트홀',
          isArchived: false,
          createdAt: '2026-11-20T00:00:00Z',
          updatedAt: '2026-11-20T00:00:00Z',
        },
      ],
      performancePieces: [
        { performanceId: 'perf_suite', pieceId: samplePieceWithStorage.id, orderIndex: 0, isArchived: false },
        { performanceId: 'perf_suite', pieceId: samplePieceWithStorage2.id, orderIndex: 1, isArchived: false },
        { performanceId: 'perf_suite', pieceId: thirdPiece.id, orderIndex: 2, isArchived: false },
      ],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

    const { container } = setupMockDom();
    const root = createRoot(container as unknown as Element);
    let activePieceId = thirdPiece.id;
    const onChangePiece = (nextPieceId: string) => {
      activePieceId = nextPieceId;
    };
    const renderViewer = (playingPieceId: string) => {
      root.render(
        <AudioPlayerContext.Provider
          value={createPlayerContext(createPlayingTrack(playingPieceId), {
            kind: 'performance',
            id: 'perf_suite',
            title: '겨울 정기연주회',
          })}
        >
          <ScoreViewer
            pieceId={activePieceId}
            performanceId="perf_suite"
            onChangePiece={onChangePiece}
            onClose={vi.fn()}
          />
        </AudioPlayerContext.Provider>
      );
    };

    await act(async () => {
      renderViewer(thirdPiece.id);
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
    act(() => lastEventBus?.emit('pagesinit'));

    const previousPieceButton = findNodesByClass(
      container as unknown as MockElement,
      'score-viewer-nav-btn'
    )[0];
    if (!previousPieceButton) throw new Error('Previous-piece button was not rendered');
    await act(async () => clickNode(previousPieceButton));
    expect(activePieceId).toBe(samplePieceWithStorage2.id);

    await act(async () => {
      renderViewer(thirdPiece.id);
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
    act(() => lastEventBus?.emit('pagesinit'));
    expect(lastMockViewer?.currentPageNumber).toBe(5);

    await act(async () => {
      renderViewer(samplePieceWithStorage2.id);
    });
    await act(async () => {
      renderViewer(thirdPiece.id);
    });
    expect(activePieceId).toBe(thirdPiece.id);

    await act(async () => {
      renderViewer(thirdPiece.id);
      await new Promise((resolve) => setTimeout(resolve, 15));
    });
    act(() => lastEventBus?.emit('pagesinit'));
    expect(lastMockViewer?.currentPageNumber).toBe(1);

    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it('keeps a manually selected piece and ignores a different performance queue', async () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceExternalOnly, samplePieceNoScore],
      tracks: [],
      programPieces: [],
      performances: [
        {
          id: 'perf_suite',
          title: '겨울 정기연주회',
          performanceDate: '2026-12-24',
          venue: '아트홀',
          isArchived: false,
          createdAt: '2026-11-20T00:00:00Z',
          updatedAt: '2026-11-20T00:00:00Z',
        },
      ],
      performancePieces: [
        { performanceId: 'perf_suite', pieceId: samplePieceExternalOnly.id, orderIndex: 0, isArchived: false },
        { performanceId: 'perf_suite', pieceId: samplePieceNoScore.id, orderIndex: 1, isArchived: false },
      ],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const { container } = setupMockDom();
    const root = createRoot(container as unknown as Element);
    const onChangePiece = vi.fn();
    const performanceQueue: QueueSource = {
      kind: 'performance',
      id: 'perf_suite',
      title: '겨울 정기연주회',
    };

    await act(async () => {
      root.render(
        <AudioPlayerContext.Provider value={createPlayerContext(createPlayingTrack(samplePieceExternalOnly.id), performanceQueue)}>
          <ScoreViewer
            pieceId={samplePieceExternalOnly.id}
            performanceId="perf_suite"
            onChangePiece={onChangePiece}
            onClose={vi.fn()}
          />
        </AudioPlayerContext.Provider>
      );
    });

    const suiteTrigger = findNodesByClass(container as unknown as MockElement, 'score-viewer-suite-trigger')[0];
    await act(async () => clickNode(suiteTrigger));
    const suiteItems = findNodesByClass(container as unknown as MockElement, 'score-suite-item');
    await act(async () => clickNode(suiteItems[1]));
    expect(onChangePiece).toHaveBeenCalledTimes(1);
    expect(onChangePiece).toHaveBeenLastCalledWith(samplePieceNoScore.id);

    await act(async () => {
      root.render(
        <AudioPlayerContext.Provider
          value={createPlayerContext(createPlayingTrack(samplePieceNoScore.id), {
            kind: 'performance',
            id: 'perf_other',
            title: '다른 공연',
          })}
        >
          <ScoreViewer
            pieceId={samplePieceNoScore.id}
            performanceId="perf_suite"
            onChangePiece={onChangePiece}
            onClose={vi.fn()}
          />
        </AudioPlayerContext.Provider>
      );
    });

    expect(onChangePiece).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it('renders mini player spacer only when currentTrack is active in player context', () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const mockTrackItem: PlayableTrackItem = {
      track: {
        id: 'track_1',
        pieceId: samplePieceWithStorage.id,
        kind: '가이드',
        label: '소프라노',
        source: 'r2',
        orderIndex: 0,
        storageKey: 'audio/track_1.m4a',
        url: '',
        durationSeconds: 120,
        sizeBytes: 1024,
        isArchived: false,
        createdAt: '2026-11-20T00:00:00Z',
        updatedAt: '2026-11-20T00:00:00Z',
      },
      pieceTitle: samplePieceWithStorage.title,
      playbackUrl: 'https://media.test.workers.dev/audio/track_1.m4a',
    };

    const createMockCtx = (track: PlayableTrackItem | null): AudioPlayerContextValue => ({
      currentTrack: track,
      queue: track ? [track] : [],
      currentIndex: track ? 0 : -1,
      queueSource: null,
      isPlaying: Boolean(track),
      isBlocked: false,
      playbackSpeed: 1.0,
      repeatMode: 'off',
      playTrack: vi.fn(),
      playQueue: vi.fn(),
      playQueueIndex: vi.fn(),
      togglePlay: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      seekTo: vi.fn(),
      seekRelative: vi.fn(),
      setSpeed: vi.fn(),
      cycleSpeed: vi.fn(),
      cycleRepeat: vi.fn(),
      previousTrack: vi.fn(),
      nextTrack: vi.fn(),
      closePlayer: vi.fn(),
      audioElementRef: { current: null },
    });

    const noTrackHtml = renderToString(
      <AudioPlayerContext.Provider value={createMockCtx(null)}>
        <ScoreViewer pieceId={samplePieceWithStorage.id} onClose={vi.fn()} />
      </AudioPlayerContext.Provider>
    );
    expect(noTrackHtml).not.toContain('score-viewer-mini-spacer');

    const hasTrackHtml = renderToString(
      <AudioPlayerContext.Provider value={createMockCtx(mockTrackItem)}>
        <ScoreViewer pieceId={samplePieceWithStorage.id} onClose={vi.fn()} />
      </AudioPlayerContext.Provider>
    );
    expect(hasTrackHtml).toContain('score-viewer-mini-spacer');
  });

  it('reapplies persisted PDF modes on each pagesinit and reuses the viewer across piece switches', async () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage, samplePieceWithStorage2, samplePieceNoScore],
      tracks: [],
      programPieces: [],
      performances: [
        {
          id: 'perf_1',
          title: '겨울 정기연주회',
          performanceDate: '2026-12-24',
          venue: '아트홀',
          isArchived: false,
          createdAt: '2026-11-20T00:00:00Z',
          updatedAt: '2026-11-20T00:00:00Z',
        },
      ],
      performancePieces: [
        { performanceId: 'perf_1', pieceId: samplePieceWithStorage.id, orderIndex: 0, isArchived: false },
        { performanceId: 'perf_1', pieceId: samplePieceWithStorage2.id, orderIndex: 1, isArchived: false },
        { performanceId: 'perf_1', pieceId: samplePieceNoScore.id, orderIndex: 2, isArchived: false },
      ],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);
    writePreference(PREFERENCE_KEYS.SCORE_VIEW_OPTIONS, {
      fitMode: 'page-fit',
      navMode: 'page',
      spreadMode: 'double',
      syncWithAudio: true,
    });

    const { container } = setupMockDom();
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(
        <ScoreViewer
          pieceId={samplePieceWithStorage.id}
          performanceId="perf_1"
          onChangePiece={vi.fn()}
          onClose={vi.fn()}
        />
      );
    });

    // Wait for async pdfjs loading
    await act(async () => {
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(lastMockViewer).not.toBeNull();
    expect(viewerConstructCount).toBe(1);
    expect(lastMockViewer?.setDocument).toHaveBeenCalled();

    // Trigger pagesinit on eventBus -> defaults to page-fit (T2)
    act(() => {
      lastEventBus?.emit('pagesinit');
    });
    expect(lastMockViewer?.currentScaleValue).toBe('page-fit');
    expect(lastMockViewer?.scrollMode).toBe(3);
    expect(lastMockViewer?.spreadMode).toBe(1);

    // Switch piece inside suite -> reuses single PDFViewer and eventBus handlers STILL fire (P0 regression)
    if (lastMockViewer) {
      lastMockViewer.currentScaleValue = 'stale';
    }
    await act(async () => {
      root.render(
        <ScoreViewer
          pieceId={samplePieceWithStorage2.id}
          performanceId="perf_1"
          onChangePiece={vi.fn()}
          onClose={vi.fn()}
        />
      );
      await new Promise((r) => setTimeout(r, 15));
    });

    expect(viewerConstructCount).toBe(1);
    expect(mockDocCleanup).toHaveBeenCalledTimes(1);
    expect(mockTaskDestroy).toHaveBeenCalledTimes(1);

    // Emit pagesinit + pagechanging on Piece 2: scale MUST re-fit and pagechanging MUST not be ignored
    act(() => {
      lastEventBus?.emit('pagesinit');
      lastEventBus?.emit('pagechanging', { pageNumber: 3 });
    });
    expect(lastMockViewer?.currentScaleValue).toBe('page-fit');
    expect(lastMockViewer?.scrollMode).toBe(3);
    expect(lastMockViewer?.spreadMode).toBe(1);

    // Switch to non-PDF piece, then revisit Piece 1 (P1 #3 regression: must reload cleanly without stale docState)
    await act(async () => {
      root.render(
        <ScoreViewer
          pieceId={samplePieceNoScore.id}
          performanceId="perf_1"
          onChangePiece={vi.fn()}
          onClose={vi.fn()}
        />
      );
      await new Promise((r) => setTimeout(r, 10));
    });

    await act(async () => {
      root.render(
        <ScoreViewer
          pieceId={samplePieceWithStorage.id}
          performanceId="perf_1"
          onChangePiece={vi.fn()}
          onClose={vi.fn()}
        />
      );
      await new Promise((r) => setTimeout(r, 15));
    });
    expect(viewerConstructCount).toBe(1);

    // Unmount and verify cleanup sequence
    await act(async () => {
      root.unmount();
    });

    expect(lastMockViewer?.setDocument).toHaveBeenCalledWith(null);
    expect(mockDocCleanup).toHaveBeenCalledTimes(3);
    expect(mockTaskDestroy).toHaveBeenCalledTimes(3);

    vi.unstubAllGlobals();
  });

  it('뷰어 모듈을 불러오기 전에 globalThis.pdfjsLib이 설정돼 있다', async () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const { container } = setupMockDom();
    const root = createRoot(container as unknown as Element);

    await act(async () => {
      root.render(<ScoreViewer pieceId={samplePieceWithStorage.id} onClose={vi.fn()} />);
      await new Promise((r) => setTimeout(r, 20));
    });

    expect(pdfjsLibAtViewerInit).toBeDefined();
    expect((globalThis as { pdfjsLib?: unknown }).pdfjsLib).toBeDefined();
    expect(lastMockViewer).not.toBeNull();

    await act(async () => {
      root.unmount();
    });

    vi.unstubAllGlobals();
  });

  it('contains zero emojis in UI strings (R16 pure Korean discipline)', () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [samplePieceWithStorage],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(dummyConfig);

    const html = renderToString(
      <ScoreViewer pieceId={samplePieceWithStorage.id} onClose={vi.fn()} />
    );

    const emojiRegex = /\p{Extended_Pictographic}/u;
    expect(emojiRegex.test(html)).toBe(false);
  });
});

