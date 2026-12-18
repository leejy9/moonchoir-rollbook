import { act } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createRoot } from 'react-dom/client';
import { renderToString } from 'react-dom/server';
import { StudioTab } from './StudioTab';
import { sheetsService } from '../services/sheets';
import { AudioPlayerProvider } from './audio/AudioPlayerProvider';
import { PREFERENCE_KEYS, readPreference, writePreference } from '../services/sheetsStorage';
import type { AppConfig, PracticeCatalog, ProgramCard, Schedule } from '../types/rollbook';

describe('StudioTab Component (MEMBER_UX_V3_SPEC §3-1, §3-2)', () => {
  const mockConfig: AppConfig = {
    choirName: '문콰이어',
    rehearsalDay: '일요일',
    startTime: '18:00',
    defaultLat: 37.5,
    defaultLon: 127.0,
    defaultRadius: 100,
    sheetsWebAppUrl: 'https://script.google.com/macros/s/test/exec',
    lateGraceMinutes: 10,
    adminPin: '1234',
    mediaPublicBaseUrl: 'https://media.moonchoir.workers.dev',
    practiceTrackKinds: ['파트음원', 'MR', '참고영상'],
    performanceCategories: ['연주'],
  };

  const mockProgramCards: ProgramCard[] = [
    {
      id: 'prog_1',
      title: '2026 봄 정기연주회',
      category: '정기연습',
      description: '봄 시즌 프로그램',
      defaultStartTime: '18:00',
      defaultEndTime: '21:00',
      targetAudienceType: 'ALL',
      isArchived: false,
      createdAt: '2026-01-01T00:00:00Z',
    },
  ];

  const mockSchedules: Schedule[] = [
    {
      id: 'sch_1',
      programId: 'prog_1',
      title: '봄 정기연주회 본공연',
      category: '연주',
      date: '2026-05-20',
      startTime: '19:00',
      endTime: '21:00',
      locationName: '문콰이어 연습실',
    },
  ];

  const mockCatalog: PracticeCatalog = {
    pieces: [
      {
        id: 'piece_1',
        title: '바람이 불어오는 곳',
        composer: '김광석',
        arranger: '조우현',
        scoreUrl: 'https://drive.google.com/file/d/score123/view',
        notes: '반음 내림 주의',
        isArchived: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'piece_unlinked',
        title: '공연 미정 곡',
        composer: '미상',
        isArchived: false,
        createdAt: '2026-01-02T00:00:00Z',
        updatedAt: '2026-01-02T00:00:00Z',
      },
    ],
    tracks: [
      {
        id: 'trk_audio',
        pieceId: 'piece_1',
        label: '소프라노 가이드',
        kind: 'guide_soprano',
        source: 'r2',
        storageKey: '2026-spring/soprano.m4a',
        orderIndex: 0,
        isArchived: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
      {
        id: 'trk_ext',
        pieceId: 'piece_1',
        label: '유튜브 참고 영상',
        kind: 'reference',
        source: 'youtube',
        url: 'https://youtube.com/watch?v=sample123',
        orderIndex: 1,
        isArchived: false,
        createdAt: '2026-01-01T00:00:00Z',
        updatedAt: '2026-01-01T00:00:00Z',
      },
    ],
    programPieces: [
      {
        programId: 'prog_1',
        pieceId: 'piece_1',
        orderIndex: 0,
        isArchived: false,
      },
    ],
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
      {
        performanceId: 'perf_1',
        pieceId: 'piece_1',
        orderIndex: 0,
        isArchived: false,
      },
    ],
  };

  beforeEach(() => {
    vi.restoreAllMocks();
    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => store.set(key, value),
      removeItem: (key: string) => store.delete(key),
      clear: () => store.clear(),
    };
    vi.stubGlobal('window', { localStorage: mockStorage });
    vi.stubGlobal('localStorage', mockStorage);
    vi.spyOn(sheetsService, 'getConfig').mockReturnValue(mockConfig);
    vi.spyOn(sheetsService, 'getProgramCards').mockReturnValue(mockProgramCards);
    vi.spyOn(sheetsService, 'getSchedules').mockReturnValue(mockSchedules);
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(mockCatalog);
    vi.spyOn(sheetsService, 'getBackendKind').mockReturnValue('supabase');
  });

  it('renders Studio screen with title "연습실", search bar, scope dropdown, and piece rows', () => {
    // 전체 곡을 직접 고른 상태(기본값은 가까운 공연 — 아래 별도 테스트)
    writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
    const html = renderToString(
      <AudioPlayerProvider>
        <StudioTab />
      </AudioPlayerProvider>
    ).replace(/<!-- -->/g, '');

    // Header title and drive link
    expect(html).toContain('연습실');
    expect(html).toContain('악보 모음');
    expect(html).toContain('https://drive.google.com/drive/u/0/folders/1GNl2Cz9JjzOavmtBiFZXcbuvxFlmdY_U');
    expect(html).toContain('aria-label="악보 모음 구글 드라이브 열기 (새 창)"');

    // Search bar
    expect(html).toContain('placeholder="곡 이름·작곡가 검색"');

    // Scope dropdown button default to '전체 곡'
    expect(html).toContain('전체 곡');

    // Piece rows
    expect(html).toContain('바람이 불어오는 곳');
    expect(html).toContain('작곡: 김광석');
    expect(html).toContain('편곡: 조우현');

    // Audio indicator icon (gallery view omits count strings per Plan 30 D-1)
    expect(html).toContain('studio-gallery-audio-icon');
    expect(html).not.toContain('음원 1');
    expect(html).not.toContain('영상 1');

    // Unassigned piece also visible in '전체 곡' scope
    expect(html).toContain('공연 미정 곡');
  });

  it('persists selected scope in preference storage (V3-04)', () => {
    writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'prog_1');
    expect(readPreference(PREFERENCE_KEYS.STUDIO_SCOPE, (_v): _v is string => true, 'ALL')).toBe('prog_1');
  });

  it('renders "등록된 연습곡이 없습니다." when catalog has 0 pieces', () => {
    vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
      pieces: [],
      tracks: [],
      programPieces: [],
      performances: [],
      performancePieces: [],
    });

    const html = renderToString(
      <AudioPlayerProvider>
        <StudioTab />
      </AudioPlayerProvider>
    ).replace(/<!-- -->/g, '');

    expect(html).toContain('등록된 연습곡이 없습니다.');
  });

  describe('Studio piece view mode (Plan 28 B-1)', () => {
    it('defaults the ALL scope to gallery cards with composer, arranger, and score metadata', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('role="group" aria-label="보기 방식"');
      expect(html).toContain('class="studio-piece-list is-gallery"');
      expect(html).toContain('바람이 불어오는 곳');
      expect(html).toContain('작곡: 김광석');
      expect(html).toContain('편곡: 조우현');
      expect(html).toContain('aria-label="갤러리"');
      expect(html).toContain('aria-label="리스트"');
      expect(html).toContain('aria-pressed="true"');
      expect(html).not.toContain('>갤러리</button>');
      expect(html).not.toContain('>리스트</button>');
    });

    it('defaults a performance scope to the ordered list view', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('class="studio-piece-list"');
      expect(html).not.toContain('studio-piece-list is-gallery');
      expect(html).toContain('aria-label="갤러리"');
      expect(html).toContain('aria-label="리스트"');
      expect(html).toContain('aria-pressed="true"');
      expect(html).not.toContain('>갤러리</button>');
      expect(html).not.toContain('>리스트</button>');
      expect(html).toContain('studio-piece-order');
    });

    it('does not save a view preference when the catalog is initially empty', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
        pieces: [],
        tracks: [],
        programPieces: [],
        performances: [],
        performancePieces: [],
      });

      renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      );

      expect(localStorage.getItem(PREFERENCE_KEYS.STUDIO_VIEW_MODE)).toBeNull();
    });

    it('renders the default for invalid stored JSON without overwriting it', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
      localStorage.setItem(PREFERENCE_KEYS.STUDIO_VIEW_MODE, '{broken');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('class="studio-piece-list is-gallery"');
      expect(localStorage.getItem(PREFERENCE_KEYS.STUDIO_VIEW_MODE)).toBe('{broken');
    });

    it('renders icon-only view mode buttons with aria-label and toggles aria-pressed on click', async () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');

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
        eventListeners: Record<string, ((e: unknown) => void)[]> = {};

        constructor(tag = 'DIV', doc?: unknown) {
          this.nodeName = tag;
          this.tagName = tag;
          this.ownerDocument = doc;
        }
        appendChild(child: MockEl) {
          this.childNodes.push(child);
          return child;
        }
        removeChild(child: MockEl) {
          const i = this.childNodes.indexOf(child);
          if (i !== -1) this.childNodes.splice(i, 1);
          return child;
        }
        insertBefore(child: MockEl) {
          this.childNodes.push(child);
          return child;
        }
        addEventListener(event: string, cb: (e: unknown) => void) {
          if (!this.eventListeners[event]) this.eventListeners[event] = [];
          this.eventListeners[event].push(cb);
        }
        removeEventListener(event: string, cb: (e: unknown) => void) {
          const arr = this.eventListeners[event];
          if (arr) {
            const i = arr.indexOf(cb);
            if (i !== -1) arr.splice(i, 1);
          }
        }
        dispatchEvent(event: { type: string }) {
          this.eventListeners[event.type]?.forEach((cb) => cb(event));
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
          const strVal = String(val);
          this.attributes[name] = strVal;
          if (name === 'class') this.className = strVal;
        }
        getAttribute(name: string): string | null {
          if (name === 'class') return this.className || this.attributes[name] || null;
          return this.attributes[name] ?? null;
        }
        removeAttribute(name: string) {
          delete this.attributes[name];
        }
      }

      const collectText = (el: MockEl): string =>
        (el.textContent || '') + el.childNodes.map(collectText).join('');
      const findByAriaLabel = (el: MockEl, label: string): MockEl | null => {
        if (el.getAttribute('aria-label') === label) return el;
        for (const c of el.childNodes) {
          const f = findByAriaLabel(c, label);
          if (f) return f;
        }
        return null;
      };

      const origDoc = (globalThis as unknown as { document: unknown }).document;
      const origWin = (globalThis as unknown as { window: unknown }).window;
      const mockDoc = {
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
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      (globalThis as unknown as { document: unknown }).document = mockDoc;
      (globalThis as unknown as { window: unknown }).window = {
        document: mockDoc,
        localStorage: globalThis.localStorage,
        HTMLIFrameElement: MockEl,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      vi.spyOn(sheetsService, 'refreshPracticeCatalog').mockResolvedValue(mockCatalog);

      const container = new MockEl('DIV', mockDoc);
      const root = createRoot(container as unknown as HTMLElement);
      try {
        await act(async () => {
          root.render(
            <AudioPlayerProvider>
              <StudioTab />
            </AudioPlayerProvider>
          );
        });

        const galleryBtn = findByAriaLabel(container, '갤러리');
        const listBtn = findByAriaLabel(container, '리스트');
        expect(galleryBtn).not.toBeNull();
        expect(listBtn).not.toBeNull();
        expect(collectText(galleryBtn!).trim()).toBe('');
        expect(collectText(listBtn!).trim()).toBe('');
        expect(galleryBtn?.getAttribute('aria-pressed')).toBe('true');
        expect(listBtn?.getAttribute('aria-pressed')).toBe('false');

        await act(async () => {
          listBtn?.dispatchEvent({ type: 'click' });
        });

        expect(galleryBtn?.getAttribute('aria-pressed')).toBe('false');
        expect(listBtn?.getAttribute('aria-pressed')).toBe('true');

        await act(async () => {
          galleryBtn?.dispatchEvent({ type: 'click' });
        });

        expect(galleryBtn?.getAttribute('aria-pressed')).toBe('true');
        expect(listBtn?.getAttribute('aria-pressed')).toBe('false');
      } finally {
        await act(async () => {
          root.unmount();
        });
        (globalThis as unknown as { document: unknown }).document = origDoc;
        (globalThis as unknown as { window: unknown }).window = origWin;
      }
    });
  });

  it('has ZERO part filter dropdowns, buttons, or controls (Spec D1, §6-2 #4)', () => {
    const html = renderToString(
      <AudioPlayerProvider>
        <StudioTab />
      </AudioPlayerProvider>
    ).replace(/<!-- -->/g, '');

    // Spec constraint: No part filter
    expect(html).not.toContain('파트 필터');
    expect(html).not.toContain('전체 파트');
    expect(html).not.toContain('파트 선택');
  });

  it('contains ZERO emojis across the studio interface', () => {
    const html = renderToString(
      <AudioPlayerProvider>
        <StudioTab />
      </AudioPlayerProvider>
    ).replace(/<!-- -->/g, '');

    const emojiRegex = /\p{Extended_Pictographic}/u;
    expect(emojiRegex.test(html)).toBe(false);
  });

  describe('Play All ("전체 재생") button (V25, §3-1, §3-3-1)', () => {
    it('displays "전체 재생" button when scope is a performance with representative audio tracks', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('aria-label="전체 재생"');
      expect(html).toContain('전체 재생');
      expect(html).toContain('studio-play-all-btn');
    });

    it('hides "전체 재생" button when scope is "ALL"', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).not.toContain('aria-label="전체 재생"');
      expect(html).not.toContain('studio-play-all-btn');
    });

    it('hides "전체 재생" button when scope is "UNASSIGNED"', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'UNASSIGNED');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).not.toContain('aria-label="전체 재생"');
      expect(html).not.toContain('studio-play-all-btn');
    });

    it('hides "전체 재생" button when performance has 0 representative audio tracks', () => {
      // Mock catalog where piece_1 only has a YouTube track (no audio)
      const videoOnlyCatalog: PracticeCatalog = {
        ...mockCatalog,
        tracks: [mockCatalog.tracks[1]], // trk_ext (youtube only)
      };
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(videoOnlyCatalog);
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).not.toContain('aria-label="전체 재생"');
      expect(html).not.toContain('studio-play-all-btn');
    });
  });

  describe('Continuous Score Suite ("악보 보기" / "악보 연속") button (Plan 24 T3)', () => {
    it('displays "악보 보기" for a 1-piece performance and "악보 연속" for a multi-piece performance', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');

      const singleHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(singleHtml).toContain('studio-score-suite-btn');
      expect(singleHtml).toContain('악보 보기');

      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue({
        ...mockCatalog,
        performancePieces: [
          ...mockCatalog.performancePieces,
          { performanceId: 'perf_1', pieceId: 'piece_unlinked', orderIndex: 1, isArchived: false },
        ],
      });

      const multiHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(multiHtml).toContain('studio-score-suite-btn');
      expect(multiHtml).toContain('악보 연속');
    });

    it('hides "악보 연속" button when scope is ALL or UNASSIGNED', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
      const allHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      );
      expect(allHtml).not.toContain('studio-score-suite-btn');

      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'UNASSIGNED');
      const unassignedHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      );
      expect(unassignedHtml).not.toContain('studio-score-suite-btn');
    });

    it('hides "악보 연속" button when performance has 0 pieces with scores', () => {
      const noScoreCatalog: PracticeCatalog = {
        ...mockCatalog,
        pieces: [
          {
            ...mockCatalog.pieces[0],
            scoreUrl: undefined,
            scoreStorageKey: undefined,
          },
          mockCatalog.pieces[1],
        ],
      };
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(noScoreCatalog);
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      );
      expect(html).not.toContain('studio-score-suite-btn');
    });
  });

  describe('기본 범위 — 가까운 다가오는 공연, 없으면 전체 곡', () => {
    const withDate = (date: string): PracticeCatalog => ({
      ...mockCatalog,
      performances: [{ ...mockCatalog.performances[0], performanceDate: date }],
    });
    const render = () =>
      renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

    it('고른 범위가 없으면 날짜가 지나지 않은 가장 가까운 공연으로 시작하고 전체 재생이 보인다', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(withDate('2099-01-01'));
      const html = render();
      expect(html).toContain('정기연주회 · 1월 1일');
      expect(html).toContain('studio-play-all-btn');
      expect(html).not.toContain('studio-scope-hint');
    });

    it('다가오는 공연이 없으면 전체 곡으로 시작하고 공연 선택 안내가 보인다', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(withDate('2000-01-01'));
      const html = render();
      expect(html).toContain('전체 곡');
      expect(html).not.toContain('studio-play-all-btn');
      expect(html).toContain('studio-scope-hint');
      expect(html).toContain('공연을 고르면 전체 재생·악보 연속을 쓸 수 있어요');
    });

    it('직접 전체 곡을 고르면 가까운 공연이 있어도 전체 곡을 보여 준다', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(withDate('2099-01-01'));
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
      const html = render();
      expect(html).toContain('전체 곡');
      expect(html).toContain('studio-scope-hint');
    });
  });

  describe('처음 한 번만 보이는 말풍선', () => {
    const render = () =>
      renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      );

    it('공연 화면에서 아직 안 봤으면 말풍선이 보이고, 본 뒤에는 보이지 않는다', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');
      expect(render()).toContain('studio-actions-tip');
      writePreference(PREFERENCE_KEYS.STUDIO_ACTIONS_TIP_SEEN, true);
      expect(render()).not.toContain('studio-actions-tip');
    });

    it('전체 곡에서는 버튼이 없으므로 말풍선도 없다', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
      expect(render()).not.toContain('studio-actions-tip');
    });
  });
});
