import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { FullPlayer } from './FullPlayer';
import { AudioPlayerContext, type AudioPlayerContextValue, type ActiveVideoState } from './audioPlayerContext';
import { sheetsService } from '../../services/sheets';
import type { PracticePiece } from '../../types/rollbook';

vi.mock('./VideoStage', () => ({ VideoStage: () => null }));

class MockElement {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  scrollTop = 0;
  childNodes: MockElement[] = [];
  style: Record<string, unknown> = { setProperty: vi.fn() };
  ownerDocument: unknown;
  textContent = '';
  eventListeners: Record<string, ((e: unknown) => void)[]> = {};
  attributes: Record<string, string> = {};

  constructor(tag = 'DIV', doc?: unknown) {
    this.nodeName = tag;
    this.tagName = tag;
    this.ownerDocument = doc || (globalThis as unknown as { document: unknown })?.document;
  }

  appendChild(child: MockElement) { this.childNodes.push(child); return child; }
  removeChild(child: MockElement) { const idx = this.childNodes.indexOf(child); if (idx !== -1) this.childNodes.splice(idx, 1); return child; }
  insertBefore(child: MockElement) { this.childNodes.push(child); return child; }
  scrollTo(options: { top?: number }) { this.scrollTop = options.top ?? 0; }
  addEventListener(event: string, handler: (e: unknown) => void) {
    if (!this.eventListeners[event]) this.eventListeners[event] = [];
    this.eventListeners[event].push(handler);
  }
  removeEventListener(event: string, handler: (e: unknown) => void) {
    const arr = this.eventListeners[event];
    if (arr) { const idx = arr.indexOf(handler); if (idx !== -1) arr.splice(idx, 1); }
  }
  dispatchEvent(event: { type: string }) { this.eventListeners[event.type]?.forEach((cb) => cb(event)); return true; }
  setAttribute(name: string, val: string) { this.attributes[name] = val; }
  getAttribute(name: string) { return this.attributes[name] ?? null; }
  removeAttribute(name: string) { delete this.attributes[name]; }
  getBoundingClientRect() { return { top: 0, bottom: 844, left: 0, right: 390, width: 390, height: 844 }; }
}

function findNodeByClass(root: MockElement, className: string): MockElement | null {
  const reactPropsKey = Object.keys(root).find((key) => key.startsWith('__reactProps'));
  if (reactPropsKey) {
    const props = (root as unknown as Record<string, Record<string, unknown>>)[reactPropsKey];
    if (typeof props.className === 'string' && props.className.includes(className)) {
      return root;
    }
  }
  for (const child of root.childNodes) {
    const found = findNodeByClass(child, className);
    if (found) return found;
  }
  return null;
}

describe('FullPlayer route close (V3-20 R8)', () => {
  let originalWin: unknown;
  let originalDoc: unknown;

  beforeEach(() => {
    (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    originalWin = (globalThis as unknown as { window?: unknown }).window;
    originalDoc = (globalThis as unknown as { document?: unknown }).document;

    const mockDoc: Record<string, unknown> = {
      createElement: (tag: string) => new MockElement(tag.toUpperCase(), mockDoc),
      createElementNS: (_ns: string, tag: string) => new MockElement(tag.toUpperCase(), mockDoc),
      createTextNode: () => new MockElement('#TEXT', mockDoc),
      getElementById: () => null,
      documentElement: new MockElement('HTML'),
      body: new MockElement('BODY'),
      head: new MockElement('HEAD'),
      activeElement: null,
      visibilityState: 'visible',
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    const mockWin: Record<string, unknown> = {
      document: mockDoc,
      HTMLElement: MockElement,
      HTMLIFrameElement: MockElement,
      HTMLMediaElement: MockElement,
      Element: MockElement,
      Node: MockElement,
      addEventListener: () => {},
      removeEventListener: () => {},
      location: { origin: 'http://localhost' },
    };
    mockDoc.defaultView = mockWin;

    (globalThis as unknown as { document: unknown }).document = mockDoc;
    (globalThis as unknown as { window: unknown }).window = mockWin;
  });

  afterEach(() => {
    (globalThis as unknown as { window?: unknown }).window = originalWin;
    (globalThis as unknown as { document?: unknown }).document = originalDoc;
  });

  it('triggers minimize hint on unmount (route close) when activeVideo is present', async () => {
    const triggerMinimizeHint = vi.fn();
    const setActiveVideo = vi.fn();

    const videoState: ActiveVideoState = {
      track: {
        id: 't-yt',
        pieceId: 'p1',
        label: '영상',
        kind: '참고영상',
        source: 'youtube',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        orderIndex: 0,
        isArchived: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      pieceTitle: '아리랑',
      resumeAt: 10,
    };

    const mockContext: Partial<AudioPlayerContextValue> = {
      activeVideo: videoState,
      setActiveVideo,
      triggerMinimizeHint,
      currentTrack: null,
      queue: [],
      currentIndex: 0,
      playbackSpeed: 1.0,
      repeatMode: 'off',
      queueSource: null,
    };

    const rootEl = new MockElement('DIV');
    const root = createRoot(rootEl as unknown as HTMLElement);

    await act(async () => {
      root.render(
        <AudioPlayerContext.Provider value={mockContext as AudioPlayerContextValue}>
          <FullPlayer onClose={vi.fn()} />
        </AudioPlayerContext.Provider>
      );
    });

    // Unmount FullPlayer (simulating route CLOSE via back button)
    await act(async () => {
      root.unmount();
    });

    // R8 requirement: triggerMinimizeHint must be called when unmounted with active video
    expect(triggerMinimizeHint).toHaveBeenCalledTimes(1);
  });

  it('scrolls the player back to the video stage when a video becomes active', async () => {
    const audioTrack = {
      id: 't-audio',
      pieceId: 'p1',
      label: '파트 음원',
      kind: 'guide_soprano',
      source: 'r2',
      storageKey: 'audio/guide.m4a',
      url: '',
      orderIndex: 0,
      isArchived: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    };
    const currentTrack = {
      track: audioTrack,
      pieceTitle: '아리랑',
      playbackUrl: 'https://media.example.test/audio/guide.m4a',
    };
    const videoState: ActiveVideoState = {
      track: {
        id: 't-yt',
        pieceId: 'p1',
        label: '참고 영상',
        kind: '참고영상',
        source: 'youtube',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        orderIndex: 1,
        isArchived: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      pieceTitle: '아리랑',
      resumeAt: 0,
    };
    const mockContext: Partial<AudioPlayerContextValue> = {
      currentTrack,
      queue: [currentTrack],
      currentIndex: 0,
      queueSource: { kind: 'piece', id: 'p1', title: '아리랑' },
      playbackSpeed: 1,
      repeatMode: 'off',
      activeVideo: null,
    };
    const rootEl = new MockElement('DIV');
    const root = createRoot(rootEl as unknown as HTMLElement);

    await act(async () => {
      root.render(
        <AudioPlayerContext.Provider value={mockContext as AudioPlayerContextValue}>
          <FullPlayer onClose={vi.fn()} />
        </AudioPlayerContext.Provider>
      );
    });

    const playerBody = findNodeByClass(rootEl, 'full-player-body');
    expect(playerBody).not.toBeNull();
    if (!playerBody) throw new Error('Full player body was not rendered');
    playerBody.scrollTop = 180;

    await act(async () => {
      root.render(
        <AudioPlayerContext.Provider
          value={{ ...mockContext, activeVideo: videoState } as AudioPlayerContextValue}
        >
          <FullPlayer onClose={vi.fn()} />
        </AudioPlayerContext.Provider>
      );
    });

    expect(playerBody.scrollTop).toBe(0);

    await act(async () => {
      root.unmount();
    });
  });

  it('shows score action for a performance queue when another suite piece has a score and passes the performance id', async () => {
    const pieceWithoutScore: PracticePiece = {
      id: 'piece_without_score',
      title: '악보 없는 곡',
      isArchived: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    };
    const catalogPieceWithScore: PracticePiece = {
      id: 'piece_with_score',
      title: '악보 있는 곡',
      scoreStorageKey: 'scores/with-score.pdf',
      isArchived: false,
      createdAt: '2026-01-01',
      updatedAt: '2026-01-01',
    };
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [pieceWithoutScore, catalogPieceWithScore],
      tracks: [],
      programPieces: [],
      performances: [
        {
          id: 'perf_1',
          title: '정기연주회',
          performanceDate: '2026-12-24',
          venue: '아트홀',
          isArchived: false,
          createdAt: '2026-01-01',
          updatedAt: '2026-01-01',
        },
      ],
      performancePieces: [
        { performanceId: 'perf_1', pieceId: pieceWithoutScore.id, orderIndex: 0, isArchived: false },
        { performanceId: 'perf_1', pieceId: catalogPieceWithScore.id, orderIndex: 1, isArchived: false },
      ],
    });

    const currentTrack = {
      track: {
        id: 'track_1',
        pieceId: pieceWithoutScore.id,
        label: 'MR',
        kind: 'MR',
        source: 'r2',
        orderIndex: 0,
        isArchived: false,
        createdAt: '2026-01-01',
        updatedAt: '2026-01-01',
      },
      pieceTitle: pieceWithoutScore.title,
      playbackUrl: 'https://media.example.test/track.m4a',
    };
    const onOpenScore = vi.fn();
    const rootEl = new MockElement('DIV');
    const root = createRoot(rootEl as unknown as HTMLElement);

    await act(async () => {
      root.render(
        <AudioPlayerContext.Provider
          value={{
            currentTrack,
            queue: [currentTrack],
            currentIndex: 0,
            queueSource: { kind: 'performance', id: 'perf_1', title: '정기연주회' },
            isPlaying: false,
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
          } as AudioPlayerContextValue}
        >
          <FullPlayer piece={pieceWithoutScore} onClose={vi.fn()} onOpenScore={onOpenScore} />
        </AudioPlayerContext.Provider>
      );
    });

    const scoreButton = findNodeByClass(rootEl, 'full-player-score-link');
    expect(scoreButton).not.toBeNull();
    if (!scoreButton) throw new Error('Score action was not rendered');
    const propsKey = Object.keys(scoreButton).find((key) => key.startsWith('__reactProps'));
    if (!propsKey) throw new Error('Score action has no React props');

    await act(async () => {
      const props = (scoreButton as unknown as Record<string, { onClick: () => void }>)[propsKey];
      props.onClick();
    });
    expect(onOpenScore).toHaveBeenCalledWith(pieceWithoutScore, 'perf_1');

    await act(async () => {
      root.unmount();
    });
  });
});
