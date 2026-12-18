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

    // Header title and circular drive icon link
    expect(html).toContain('연습실');
    expect(html).toContain('https://drive.google.com/drive/u/0/folders/1GNl2Cz9JjzOavmtBiFZXcbuvxFlmdY_U');
    expect(html).toContain('aria-label="악보 모음 열기 (새 창)"');
    expect(html).not.toContain('<span>악보 모음</span>');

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

  describe('Play All ("전체 재생") button (Plan 32 §2)', () => {
    it('renders active "전체 재생" icon button when scope is a performance with audio tracks', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('aria-label="전체 재생"');
      expect(html).toContain('studio-play-all-btn');
      expect(html).not.toContain('aria-disabled="true"');
    });

    it('marks "전체 재생" as aria-disabled="true" when scope is "ALL" or "UNASSIGNED" or has 0 audio tracks', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
      const allHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');
      expect(allHtml).toContain('aria-label="전체 재생"');
      expect(allHtml).toContain('aria-disabled="true"');
      expect(allHtml).not.toContain('disabled=""');

      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'UNASSIGNED');
      const unassignedHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');
      expect(unassignedHtml).toContain('aria-disabled="true"');

      const videoOnlyCatalog: PracticeCatalog = {
        ...mockCatalog,
        tracks: [mockCatalog.tracks[1]],
      };
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(videoOnlyCatalog);
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');
      const videoOnlyHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');
      expect(videoOnlyHtml).toContain('aria-disabled="true"');
    });

    it('shows tooltip "공연을 고르면 쓸 수 있어요" when clicking disabled Play All button', async () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
      localStorage.setItem('moonchoir_studio_tour_v1', '1');

      class SimpleEl {
        nodeType = 1;
        nodeName: string;
        tagName: string;
        childNodes: SimpleEl[] = [];
        style: Record<string, unknown> & { setProperty: (k: string, v: string) => void } = {
          setProperty: (k: string, v: string) => {
            this.style[k] = v;
          },
        };
        ownerDocument: unknown;
        textContent = '';
        attributes: Record<string, string> = {};
        className = '';
        constructor(tag = 'DIV', doc?: unknown) {
          this.nodeName = tag;
          this.tagName = tag;
          this.ownerDocument = doc;
        }
        appendChild(c: SimpleEl) { this.childNodes.push(c); return c; }
        removeChild(c: SimpleEl) { const i = this.childNodes.indexOf(c); if (i !== -1) this.childNodes.splice(i, 1); return c; }
        insertBefore(c: SimpleEl) { this.childNodes.push(c); return c; }
        addEventListener() {}
        removeEventListener() {}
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
          return name === 'class' ? this.className || this.attributes[name] || null : this.attributes[name] ?? null;
        }
        removeAttribute(name: string) { delete this.attributes[name]; }
      }
      const collectText = (el: SimpleEl): string =>
        (el.textContent || '') + el.childNodes.map(collectText).join('');
      const findByAria = (el: SimpleEl, label: string): SimpleEl | null => {
        if (el.getAttribute('aria-label') === label) return el;
        for (const c of el.childNodes) {
          const f = findByAria(c, label);
          if (f) return f;
        }
        return null;
      };

      const origDoc = (globalThis as unknown as { document: unknown }).document;
      const origWin = (globalThis as unknown as { window: unknown }).window;
      const mockDoc = {
        createElement: (tag: string) => new SimpleEl(tag.toUpperCase(), mockDoc),
        createElementNS: (_ns: string, tag: string) => new SimpleEl(tag.toUpperCase(), mockDoc),
        createTextNode: (t = '') => { const e = new SimpleEl('#TEXT', mockDoc); e.textContent = t; return e; },
        documentElement: new SimpleEl('HTML'),
        body: new SimpleEl('BODY'),
        head: new SimpleEl('HEAD'),
        activeElement: null,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      (globalThis as unknown as { document: unknown }).document = mockDoc;
      (globalThis as unknown as { window: unknown }).window = {
        document: mockDoc,
        localStorage: globalThis.localStorage,
        HTMLIFrameElement: SimpleEl,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      vi.spyOn(sheetsService, 'refreshPracticeCatalog').mockResolvedValue(mockCatalog);

      const container = new SimpleEl('DIV', mockDoc);
      const root = createRoot(container as unknown as HTMLElement);
      try {
        await act(async () => {
          root.render(
            <AudioPlayerProvider>
              <StudioTab />
            </AudioPlayerProvider>
          );
        });
        const playBtn = findByAria(container, '전체 재생');
        expect(playBtn?.getAttribute('aria-disabled')).toBe('true');

        await act(async () => {
          playBtn?.dispatchEvent({ type: 'click' });
        });
        expect(collectText(container)).toContain('공연을 고르면 쓸 수 있어요');
      } finally {
        await act(async () => { root.unmount(); });
        (globalThis as unknown as { document: unknown }).document = origDoc;
        (globalThis as unknown as { window: unknown }).window = origWin;
      }
    });
  });

  describe('Removed elements (Plan 32 §2)', () => {
    it('no longer renders "악보 연속" button, scope hint banner, or old actions tip', () => {
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'perf_1');
      const perfHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');
      expect(perfHtml).not.toContain('studio-score-suite-btn');
      expect(perfHtml).not.toContain('악보 연속');
      expect(perfHtml).not.toContain('studio-actions-tip');

      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
      const allHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab onOpenScore={vi.fn()} />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');
      expect(allHtml).not.toContain('studio-scope-hint');
      expect(allHtml).not.toContain('공연을 고르면 전체 재생·악보 연속을 쓸 수 있어요');
    });
  });

  describe('Scope chips & past performance menu (Plan 32 §2)', () => {
    const makeMultiPerfCatalog = (
      performances: PracticeCatalog['performances']
    ): PracticeCatalog => ({
      ...mockCatalog,
      performances,
      performancePieces: performances.map((p, idx) => ({
        performanceId: p.id,
        pieceId: 'piece_1',
        orderIndex: idx,
        isArchived: false,
      })),
    });

    it('shows at most 2 upcoming performance chips when 3 upcoming exist, and omits "지난 공연" when none are past', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(
        makeMultiPerfCatalog([
          { id: 'u1', title: '가까운 공연', performanceDate: '2099-01-10', venue: '홀A', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
          { id: 'u2', title: '두번째 공연', performanceDate: '2099-02-10', venue: '홀B', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
          { id: 'u3', title: '세번째 공연', performanceDate: '2099-03-10', venue: '홀C', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
        ])
      );

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('가까운 공연');
      expect(html).toContain('두번째 공연');
      expect(html).not.toContain('세번째 공연');
      expect(html).not.toContain('지난 공연');
      expect(html).toContain('2099-01-10 · 홀A');
    });

    it('shows "지난 공연" chip only when past performances exist, and shows selected past title in chip', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(
        makeMultiPerfCatalog([
          { id: 'u1', title: '예정 공연', performanceDate: '2099-01-10', venue: '홀A', isArchived: false, createdAt: '2026-01-01', updatedAt: '2026-01-01' },
          { id: 'p1', title: '작년 송년회', performanceDate: '2020-12-20', venue: '소극장', isArchived: false, createdAt: '2020-01-01', updatedAt: '2020-01-01' },
        ])
      );

      const defaultHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');
      expect(defaultHtml).toContain('예정 공연');
      expect(defaultHtml).toContain('지난 공연');
      expect(defaultHtml).not.toContain('작년 송년회');

      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'p1');
      const pastSelectedHtml = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');
      expect(pastSelectedHtml).toContain('작년 송년회');
      expect(pastSelectedHtml).toContain('studio-scope-more-chip is-selected');
      expect(pastSelectedHtml).toContain('2020-12-20 · 소극장');
    });

    it('renders normally with 0 upcoming performances and only past performances', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(
        makeMultiPerfCatalog([
          { id: 'p1', title: '지난 연주회', performanceDate: '2020-05-01', venue: '', isArchived: false, createdAt: '2020-01-01', updatedAt: '2020-01-01' },
        ])
      );

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('전체 곡');
      expect(html).toContain('지난 공연');
      expect(html).toContain('aria-disabled="true"');
      expect(html).not.toContain('studio-performance-meta');
    });

    it('strips leading 4-digit year prefix on chip label while keeping full title in aria-label and ellipsis class', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(
        makeMultiPerfCatalog([
          {
            id: 'u1',
            title: '2026 서동이산악회 송년회',
            performanceDate: '2099-12-20',
            venue: '연회장',
            isArchived: false,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
          },
          {
            id: 'u2',
            title: '2026 예술의 전당 크리스마스 기획연주',
            performanceDate: '2099-12-25',
            venue: '예술의 전당',
            isArchived: false,
            createdAt: '2026-01-01',
            updatedAt: '2026-01-01',
          },
        ])
      );

      const html = renderToString(
        <AudioPlayerProvider>
          <StudioTab />
        </AudioPlayerProvider>
      ).replace(/<!-- -->/g, '');

      expect(html).toContain('<span class="studio-scope-chip-label">서동이산악회 송년회</span>');
      expect(html).toContain('<span class="studio-scope-chip-label">예술의 전당 크리스마스 기획연주</span>');
      expect(html).toContain('aria-label="2026 서동이산악회 송년회"');
      expect(html).toContain('aria-label="2026 예술의 전당 크리스마스 기획연주"');
    });

    it('scrolls the selected chip into view on initial render and on selection change, respecting prefers-reduced-motion', async () => {
      localStorage.setItem('moonchoir_studio_tour_v1', '1');
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');

      const scrollCalls: Array<{ text: string; opts: unknown }> = [];

      class ScrollMockEl {
        nodeType = 1;
        nodeName: string;
        tagName: string;
        childNodes: ScrollMockEl[] = [];
        style: Record<string, unknown> & { setProperty: (k: string, v: string) => void } = {
          setProperty: (k: string, v: string) => {
            this.style[k] = v;
          },
        };
        ownerDocument: unknown;
        textContent = '';
        attributes: Record<string, string> = {};
        className = '';
        constructor(tag = 'DIV', doc?: unknown) {
          this.nodeName = tag;
          this.tagName = tag;
          this.ownerDocument = doc;
        }
        appendChild(c: ScrollMockEl) { this.childNodes.push(c); return c; }
        removeChild(c: ScrollMockEl) { const i = this.childNodes.indexOf(c); if (i !== -1) this.childNodes.splice(i, 1); return c; }
        insertBefore(c: ScrollMockEl) { this.childNodes.push(c); return c; }
        addEventListener() {}
        removeEventListener() {}
        scrollIntoView(opts?: unknown) {
          scrollCalls.push({ text: collectText(this).trim(), opts });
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
          return name === 'class' ? this.className || this.attributes[name] || null : this.attributes[name] ?? null;
        }
        removeAttribute(name: string) { delete this.attributes[name]; }
      }
      const collectText = (el: ScrollMockEl): string =>
        (el.textContent || '') + el.childNodes.map(collectText).join('');
      const findButtonByText = (el: ScrollMockEl, text: string): ScrollMockEl | null => {
        if (el.tagName === 'BUTTON' && collectText(el).trim() === text) return el;
        for (const c of el.childNodes) {
          const f = findButtonByText(c, text);
          if (f) return f;
        }
        return null;
      };

      const origDoc = (globalThis as unknown as { document: unknown }).document;
      const origWin = (globalThis as unknown as { window: unknown }).window;
      let reduceMotion = false;
      const mockDoc = {
        createElement: (tag: string) => new ScrollMockEl(tag.toUpperCase(), mockDoc),
        createElementNS: (_ns: string, tag: string) => new ScrollMockEl(tag.toUpperCase(), mockDoc),
        createTextNode: (t = '') => { const e = new ScrollMockEl('#TEXT', mockDoc); e.textContent = t; return e; },
        documentElement: new ScrollMockEl('HTML'),
        body: new ScrollMockEl('BODY'),
        head: new ScrollMockEl('HEAD'),
        activeElement: null,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      (globalThis as unknown as { document: unknown }).document = mockDoc;
      (globalThis as unknown as { window: unknown }).window = {
        document: mockDoc,
        localStorage: globalThis.localStorage,
        HTMLIFrameElement: ScrollMockEl,
        matchMedia: () => ({ matches: reduceMotion }),
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
      vi.spyOn(sheetsService, 'refreshPracticeCatalog').mockResolvedValue(mockCatalog);

      const container = new ScrollMockEl('DIV', mockDoc);
      const root = createRoot(container as unknown as HTMLElement);
      try {
        await act(async () => {
          root.render(
            <AudioPlayerProvider>
              <StudioTab />
            </AudioPlayerProvider>
          );
        });

        expect(scrollCalls).toHaveLength(1);
        expect(scrollCalls[0]).toEqual({
          text: '전체 곡',
          opts: { inline: 'center', block: 'nearest', behavior: 'smooth' },
        });

        reduceMotion = true;
        const perfChip = findButtonByText(container, '정기연주회');
        expect(perfChip).not.toBeNull();
        await act(async () => {
          perfChip?.dispatchEvent({ type: 'click' });
        });

        expect(scrollCalls).toHaveLength(2);
        expect(scrollCalls[1]).toEqual({
          text: '정기연주회',
          opts: { inline: 'center', block: 'nearest', behavior: 'auto' },
        });
      } finally {
        await act(async () => { root.unmount(); });
        (globalThis as unknown as { document: unknown }).document = origDoc;
        (globalThis as unknown as { window: unknown }).window = origWin;
      }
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

    it('고른 범위가 없으면 날짜가 지나지 않은 가장 가까운 공연으로 시작하고 전체 재생이 활성이다', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(withDate('2099-01-01'));
      const html = render();
      expect(html).toContain('정기연주회');
      expect(html).toContain('2099-01-01 · 아트홀');
      expect(html).toContain('studio-play-all-btn');
      expect(html).not.toContain('aria-disabled="true"');
    });

    it('다가오는 공연이 없으면 전체 곡으로 시작하고 전체 재생은 비활성이다', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(withDate('2000-01-01'));
      const html = render();
      expect(html).toContain('전체 곡');
      expect(html).toContain('지난 공연');
      expect(html).toContain('aria-disabled="true"');
    });

    it('직접 전체 곡을 고르면 가까운 공연이 있어도 전체 곡을 보여 준다', () => {
      vi.spyOn(sheetsService, 'getPracticeCatalog').mockReturnValue(withDate('2099-01-01'));
      writePreference(PREFERENCE_KEYS.STUDIO_SCOPE, 'ALL');
      const html = render();
      expect(html).toContain('전체 곡');
      expect(html).toContain('aria-disabled="true"');
    });
  });
});
