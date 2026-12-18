# 28. 단원 연습실 갤러리 뷰 · 전체 재생↔악보 연동 · 삼성 노트식 악보 뷰어 개발 지시서 (묶음 B)

> 작성: 기획/디자인 에이전트, 2026-12-18. 기준 코드: `origin/main` @ `6a3a82c`.
> **독립 감사(`spec-audit`) 반영판**: 지적 14건 전수 반영 완료(§7).
> 관련 문서: [AGENTS.md](../../AGENTS.md) · [반복 실수 금지](../../.agents/rules/recurring-mistakes.md) · [24. 연습실·악보 UX](24_studio_score_ux_and_level_lineage.md)
> 브랜치: `main`에서 `feat/studio-gallery-and-score-options` 생성 후 진행. **DB 변경 없음(운영 DB·마이그레이션 파일 수정 금지).**

---

## 0. 시작 전 필수 점검 & 절대 금지 사항 (Do Not Touch)

1. 구현 전 `.agents/rules/recurring-mistakes.md` 17개 항을 읽고 `/spec-check`로 §2 계약 표를 현재 코드에 대 본다. 어긋나면 시작하지 말고 보고한다.
2. **외부 패키지 설치 금지**: `package.json` 수정 금지. PDF 보기 모드 전환은 이미 설치된 `pdfjs-dist` (`6.5.438`)의 `PDFViewer.scrollMode` / `PDFViewer.spreadMode` 네이티브 API를 사용하고, 페이지 넘김 애니메이션은 순수 CSS(`@keyframes` + `prefers-reduced-motion` 존중)로만 구현한다.
3. **PDF 썸네일 실시간 렌더링 금지**: 갤러리 뷰는 실제 PDF를 `pdf.js`로 렌더링하지 않는다(iOS 메모리/데이터 폭탄 방지). **규격화된 CSS+SVG 악보집 표지 카드**로 구현한다.
4. **단일 원천 판정 (중복 로직 금지)**:
   - 곡 메타 집계(보관 제외 트랙 분리, `isVideoTrack`, 최근 7일 `addDaysKST(todayStr, -7)` 신규 음원, 악보 상태 `'pdf' | 'external' | 'none'`)는 `src/utils/pieceMeta.ts`에 단일 함수로 추출해 `PieceListItem`과 `PieceGalleryCard`가 함께 사용한다.
   - `App.tsx`의 악보 열기 분기(`if (performanceId || piece.scoreStorageKey) ... else if (piece.scoreUrl) window.open(...)`)는 단일 콜백 `handleOpenScore`로 추출해 `StudioTab`과 `FullPlayer` 양쪽에 동일 전달한다.
5. **CSS 변수 전용 & 파일 크기**: 새 스타일은 `src/styles/v3/studio.css`, `src/styles/v3/score.css`, `src/styles/v3/player.css`에만 둔다. `src/index.css` 변수만 사용(hex 직접 작성 금지, `--color-*` 금지). 새 파일 400줄 이하. 이모지 금지(SVG 아이콘만). 터치 영역 `>= 44px`. 한글 `word-break: keep-all`.
6. **기기 선호값 초기화·덮어쓰기 금지 (규칙 #14)**: `localStorage` 읽기에는 `readPreferenceState` (`sheetsStorage.ts:94-135`)를 사용해 `invalid` 상태일 때 기존 값을 덮어쓰지 않으며, `StudioTab`의 초기 빈 카탈로그(마운트 직후 `effectiveScopeId`가 임시 `'ALL'`인 시점)에서 절대 `writePreference`를 자동 호출하지 않는다(**사용자 토글 클릭 핸들러에서만 저장**).

---

## 1. 바뀌는 것 한 줄 & 데이터 경로

- **바뀌는 것 한 줄**:
  1. **연습실 곡 목록**: `전체 곡`(및 `공연 미정`)에서는 **악보집 표지형 2열 갤러리 뷰**를 기본으로, **공연별 보기**에서는 **리스트 뷰**를 기본으로 보여주며 우측 토글로 자유롭게 전환할 수 있게 한다.
  2. **전체 재생 ↔ 전체 악보 연동**: 공연 전체 재생 중 플레이어(`FullPlayer`)에서 `악보 보기`를 누르면 **공연 전체 악보(모음곡 모드)**로 연결하고, 악보 뷰어 위에 **하단 미니 플레이어**를 띄워 재생을 제어하면서 **재생 곡 추종(음원 따라가기)** + **명확한 목차(`ScoreSuitePicker`)**로 MR 없는 곡까지 끊김 없이 연습할 수 있게 한다.
  3. **삼성 노트식 악보 뷰어 보기 옵션**: 악보 뷰어 상단 헤더는 **`−` / `+`(줌 인/아웃) + `⋯`(보기 설정 메뉴)**만 깔끔하게 두고, `⋯` 메뉴 안에 `넘김 방식(세로 스크롤 / 페이지 넘김)`, `쪽 배치(한 쪽 / 두 쪽 보기)`, `화면 맞춤(한 쪽 전체 / 화면 폭)`, `음원 따라가기`를 수납한다. 페이지 넘김 시 자연스러운 CSS 전환 애니메이션을 적용한다.

### 데이터 경로 (원천 → 조회/상태 → 화면)

| 기능 | 원천 → 조회/상태 → 화면 |
|---|---|
| 연습실 갤러리/리스트 뷰 | `PracticeCatalog` → `filterPiecesByScope` + `searchPieces` + `computePieceMeta` (`src/utils/pieceMeta.ts`) + `PREFERENCE_KEYS.STUDIO_VIEW_MODE` (`readPreferenceState`) → `PieceGalleryCard` / `PieceListItem` |
| 전체 재생 → 전체 악보 연결 | `AudioPlayerContextValue.queueSource` (`{ kind: 'performance', id, title }`) → `FullPlayer.tsx:245` `onOpenScore(piece, performanceId)` → `App.tsx` 단일 `handleOpenScore` → `overlay: { kind: 'score', pieceId, performanceId }` → `ScoreViewer` (모음곡 모드) |
| 악보 뷰어 위 하단 미니 플레이어 | `App.tsx` `route.overlay?.kind === 'score'` → `MiniPlayer`에 `inScoreViewer={true}` 전달 → `.mini-player-container.is-in-score-viewer` (`z-index: 255`, `bottom: env(safe-area-inset-bottom, 0px)`)로 `ScoreViewer`(`250`) 위, `ScoreSuitePicker`(`260`) 아래 배치 |
| 재생 곡 ↔ 악보 자동 추종 | `ScoreViewer`의 `useOptionalAudioPlayer().currentTrack.track.pieceId` 변화 감지 + `syncWithAudio` 상태 → `switchSuitePiece(nextPieceId, 'first')` 호출 (직전 `entryPage === 'last'` 초기화 보장!) |
| 삼성 노트식 보기 옵션 | `PREFERENCE_KEYS.SCORE_VIEW_OPTIONS` (`readPreferenceState`) → `useScorePdfViewer` (`pagesReadyRef` 가드 + `pagesinit`마다 `scrollMode`/`spreadMode` 재적용) → `computeFitScale(..., spreadColumns)` → `resolveSpreadBounds` → `ScoreViewer` `⋯` 메뉴 |

---

## 2. 기존 코드 계약 표 (직접 확인한 `origin/main` @ `6a3a82c`)

| 이름 | 정의 위치 (`파일:행`) | 호출부 (`파일:행`) | 받는 것 → 돌려주는 것 | 빠뜨리면 생기는 일 | 이 티켓에서 |
|---|---|---|---|---|---|
| `StudioTab` | `src/components/StudioTab.tsx:41` | `src/App.tsx:520` 부근 | `{ selectedPieceId?, onSelectPiece?, onOpenAdmin?, onOpenScore?, onOpenFullPlayer? }` | 초기 빈 카탈로그에서 `useState`로 저장하면 규칙 #14 위반. 390px에서 `studio-scope-row`에 4개 요소가 몰려 `.studio-actions-tip`(`right: 0`)과 겹침 | `viewMode`는 `(savedPrefs, isPerformanceScope)`에서 **파생 계산**, 클릭 핸들러에서만 `writePreference`. 토글은 검색바 바로 아래 별도 제어 줄 또는 깔끔한 2줄 래핑 + `.studio-actions-tip` 위치 충돌 방지 |
| `PieceListItem` | `src/components/studio/PieceListItem.tsx:14` | `StudioTab.tsx` | `{ piece, tracks, orderNumber?, todayStr, onClick }` | `StudioTab.test.tsx:147-180`이 `ALL` 기본 뷰에서 `'작곡: 김광석'`·`'편곡: 조우현'`·`'악보'`를 단언함! | `src/utils/pieceMeta.ts`의 `computePieceMeta`를 공유. `PieceGalleryCard`도 `작곡: ...` / `편곡: ...` 표기(`subLine`)를 유지해 회귀 방지 |
| `FullPlayer` | `src/components/audio/FullPlayer.tsx:14, 123, 241-251` | `src/App.tsx:624` | `onOpenScore?: (piece: PracticePiece, performanceId?: string) => void` (현재 19행에 `performanceId` 없음, 123행 `hasScore`는 현재 곡만 검사) | 공연 전체 재생 중 현재 곡에 악보가 없고 다른 곡에 악보가 있으면 `악보 보기` 버튼이 아예 사라짐 | `onOpenScore`에 `performanceId?: string` 추가. `hasScore`는 단곡이면 현재 곡 악보 유무, 공연 큐(`queueSource?.kind === 'performance'`)면 **현재 곡 악보가 있거나 해당 공연 `ScoreSuite`에 악보가 1곡 이상 있으면** `악보 보기` 버튼 노출! |
| `App.tsx` 악보·미니플레이어 연결 | `src/App.tsx:532-545, 615-665` | — | `handleOpenScore(piece, performanceId?)` + `MiniPlayer` | 532행과 635행에 분기가 중복되고, `.mini-player-container` (`z-index: 90`)가 `ScoreViewer`(`z-index: 250`) 뒤에 가려져 안 보임 | 단일 `handleOpenScore` 추출해 `StudioTab`·`FullPlayer` 양쪽 전달. `MiniPlayer`에 `inScoreViewer={route.overlay?.kind === 'score'}` 전달해 `z-index: 255`, `bottom: env(safe-area-inset-bottom, 0px)` 적용 (`FullPlayer` `200`은 덮지 않고 `ScoreSuitePicker` `260` 아래 배치) |
| `ScoreViewer` | `src/components/studio/ScoreViewer.tsx:17` | `src/App.tsx:647` | `{ pieceId, performanceId?, onChangePiece?, onClose }` | `onChangePiece`를 직접 부르면 직전 `entryPage === 'last'`가 남아 다음 곡이 마지막 쪽으로 열림! `ScoreViewer.test.tsx:270-271`이 헤더 `>맞춤<`을 단언 | 헤더 우측: `−`, `+`, `⋯` 3개만 유지. 자동 추종은 반드시 `switchSuitePiece(nextPieceId, 'first')` 호출. `ScoreViewer.test.tsx` 갱신 |
| `ScoreSuitePicker` | `src/components/studio/ScoreSuitePicker.tsx:14` | `ScoreViewer.tsx:271` | `{ suite, currentPieceId, playingPieceId?, onSelectPiece, onClose }` | 현재 재생 중인 곡이 목차에서 구분 안 됨 | optional `playingPieceId?: string` 추가해 음표 SVG + `재생 중` 배지 표시 |
| `useScorePdfViewer` | `src/components/studio/useScorePdfViewer.ts:15-21, 83, 174, 204-214, 251` | `ScoreViewer.tsx:61` | `ViewerInstance` + `useScorePdfViewer` | **`PDFViewer.setDocument()`가 매 곡마다 `_scrollMode = 0`, `_spreadMode = 0`으로 리셋함!** 또 `pagesinit` 전에 `scrollMode = 3`을 대입하면 빈 `_pages` 접근으로 즉시 `TypeError` 크래시! | `pagesReadyRef`로 `pagesinit` 완료 추적(`setDocument` 직전 `false`, `pagesinit`에서 `true`). `pagesinit` 안에서 매 곡마다 `scrollMode`/`spreadMode` 재적용 후 `applyBaseScale` 호출. 옵션 변경 effect는 `pagesReadyRef.current`일 때만 `viewer` 반영 |
| `PDFViewer` (`pdfjs-dist` 6.5.438) | `node_modules/pdfjs-dist/web/pdf_viewer.mjs:190-202, 8458, 8791-8806, 9434-9494`<br>`node_modules/pdfjs-dist/web/pdf_viewer.css:6418, 6443-6446` | `useScorePdfViewer.ts:192` | `ScrollMode`: `VERTICAL=0`, `PAGE=3` / `SpreadMode`: `NONE=0`, `ODD=1` (`set scrollMode/spreadMode`는 잘못된 값에 **`Error` throw**) | `.spread` 내부 고정 가로 여백(`3.5*2 + 5*4 = 27px`)을 고려하지 않으면 두 쪽 보기에서 가로 넘침 | 허용 상수(`0`/`3`, `0`/`1`)만 전달. 1쪽 PDF(`numPages <= 1`)에서는 `spreadColumns = 1` 고정 |
| `scorePinchGesture.ts` | `src/components/studio/scorePinchGesture.ts:95-109` | `useScorePdfViewer.ts` | 핀치 줌 & 더블탭(`now - lastTapTime < 300`) | 이동 거리·영역 검사 없이 모든 빠른 `touchend`를 더블탭 줌(`1.8x`)으로 오인해, 페이지 넘김 좌/우 20% 연속 탭이나 빠른 스와이프가 의도치 않게 확대됨! | 터치 이동 거리 `<= 10px`인 정지 탭만 더블탭 인정. `navMode === 'page'`일 때 좌/우 20% 가장자리 탭 영역에서는 더블탭 줌 비활성화 |
| `computeFitScale` | `src/utils/pinchZoom.ts:14, 70-91` | `useScorePdfViewer.ts:143` | `(pageWidth, pageHeight, containerWidth, containerHeight, mode, paddingPx?, spreadColumns?)` | 고정 CSS 여백(`27px`)을 분모(`pageWidth * 2 + gap`)에 넣으면 `scale < 1`일 때 여백까지 축소 계산돼 가로 넘침! | `export const SPREAD_EXTRA_HORIZONTAL_PX = 28;` 상수 정의. 분모가 아니라 **분자(`availW`)에서 먼저 뺀 뒤** `pageWidth * spreadColumns`로 나눔: `availW = Math.max(80, containerWidth - paddingPx * 2 - (spreadColumns === 2 ? SPREAD_EXTRA_HORIZONTAL_PX : 0) - 2)`, `widthScale = availW / (pageWidth * spreadColumns)` |
| `PREFERENCE_KEYS` & `readPreferenceState` | `src/services/sheetsStorage.ts:14-24, 94-135` | `StudioTab.tsx` 등 | `readPreferenceState` (`missing` \| `invalid` \| `ok`) / `writePreference` / `resetStorage` | `window.localStorage` 없는 테스트 환경에서 모듈 싱글톤 `memoryStorage`가 테스트 간 오염됨 | `STUDIO_VIEW_MODE`, `SCORE_VIEW_OPTIONS` 추가. 읽기 시 `readPreferenceState` 사용. `ScoreViewer.test.tsx` `beforeEach`에 `resetStorage()` 호출 추가 |

---

## 3. 데이터 형식 및 상태 사전

### 3-1. `ScoreViewOptions` (`PREFERENCE_KEYS.SCORE_VIEW_OPTIONS = 'moonchoir_pref_score_view_options_v1'`)
```ts
export type ScoreNavMode = 'scroll' | 'page';
export type ScoreSpreadMode = 'single' | 'double';

export interface ScoreViewOptions {
  fitMode: ScoreFitMode;        // 'page-fit' | 'page-width' (기본: 'page-fit')
  navMode: ScoreNavMode;        // 'scroll' | 'page' (기본: 'scroll')
  spreadMode: ScoreSpreadMode;  // 'single' | 'double' (기본: 'single')
  syncWithAudio: boolean;       // 오디오 재생 곡 자동 따라가기 (기본: true)
}
```
- `readPreferenceState` 결과가 `'invalid'`이면 화면은 기본값을 쓰되 `localStorage`를 덮어쓰지 않는다(규칙 #14).

### 3-2. `StudioViewModePrefs` (`PREFERENCE_KEYS.STUDIO_VIEW_MODE = 'moonchoir_pref_studio_view_mode_v1'`)
```ts
export type StudioViewMode = 'gallery' | 'list';
export interface StudioViewModePrefs {
  all?: StudioViewMode;         // 'ALL' / 'UNASSIGNED' 범위 선호 (미설정 시 'gallery')
  performance?: StudioViewMode; // 공연 범위 선호 (미설정 시 'list')
}
```
- 파생 계산: `const activeViewMode: StudioViewMode = isPerformanceScope ? (viewPrefs.performance ?? 'list') : (viewPrefs.all ?? 'gallery');`
- 사용자가 토글 버튼을 **직접 클릭할 때만** 해당 키(`performance` 또는 `all`)를 갱신해 `writePreference`를 호출한다.

### 3-3. `resolveSpreadBounds` (`src/utils/scoreViewOptions.ts` — 단일 펼침 계산기)
`PDFViewer`의 `SpreadMode.ODD`는 항상 `(1,2), (3,4), (5,6)` 홀수 시작 쌍으로 배치된다(`pdf_viewer.mjs:8838-8847`).
```ts
export interface SpreadBounds {
  startPage: number;       // 1-based (single: currentPage, double: currentPage가 짝수면 currentPage - 1)
  endPage: number;         // 1-based (single: currentPage, double: Math.min(numPages, startPage + 1))
  isAtFirst: boolean;      // startPage <= 1
  isAtLast: boolean;       // numPages <= 0 || endPage >= numPages
  prevTargetPage: number | null; // isAtFirst ? null : Math.max(1, startPage - step)
  nextTargetPage: number | null; // isAtLast ? null : Math.min(numPages, startPage + step)
  label: string;           // numPages <= 0 ? '—' : startPage === endPage ? `${startPage} / ${numPages}` : `${startPage}-${endPage} / ${numPages}`
}
```
- `effectiveDouble = spreadMode === 'double' && numPages > 1` (1쪽 PDF는 항상 `single` 취급).
- `step = effectiveDouble ? 2 : 1`.

---

## 4. 상세 규칙 및 경계 예시

### R1. 연습실 악보집 표지형 2열 갤러리 뷰 (`PieceGalleryCard.tsx`, `pieceMeta.ts`)
1. **단일 메타 계산 (`src/utils/pieceMeta.ts`)**: `computePieceMeta(piece, tracks, todayStr)`가 `audioCount`, `videoCount`, `scoreKind ('pdf' | 'external' | 'none')`, `hasNewTrack`, `subLine` (`작곡: ... · 편곡: ...`)을 한 번에 계산해 `PieceListItem`과 `PieceGalleryCard`가 공유한다.
2. **표지 카드 레이아웃 (`PieceGalleryCard.tsx`, `studio.css`)**:
   - 모바일(390px): `grid-template-columns: repeat(2, minmax(0, 1fr))`, `gap: 10px`. `>= 640px`: `repeat(3, minmax(0, 1fr))`.
   - 고정 높이 `height: 146px` (모든 카드 픽셀 단위 통일).
   - 좌측 `4px` 제본선(`var(--brand-lavender)`), 상단 문서 SVG + 악보 상태(`악보` / `외부` / `없음`) + `새 음원` 배지, 은은한 오선지 SVG(`opacity: 0.25`, `aria-hidden="true"`), 중앙 곡명(`14px` 굵게, `word-break: keep-all`, 2줄 clamp) + `subLine`(`작곡: ... · 편곡: ...`, 1줄 말줄임), 하단 구분선 아래 음표 SVG + `음원 N`(없으면 `음원 없음`) + 영상 있으면 `· 영상 M`.
3. **토글 배치 (`StudioTab.tsx`)**:
   - 390px에서 `studio-scope-row`의 드롭다운·`악보 연속`·`전체 재생`·`.studio-actions-tip`(`right: 0`)과 겹치지 않도록, **`[갤러리 / 리스트]` 토글은 검색바 우측(또는 `studio-scope-row` 아래 전용 보조 줄 좌측 곡 수 + 우측 토글)**에 배치한다. 버튼은 `role="group" aria-label="보기 방식"` + 각 버튼 `aria-pressed`, 최소 높이 `44px`, SVG 아이콘만 사용.

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| `effectiveScopeId === 'ALL'`, 저장값 없음 | 2열 갤러리 뷰(`PieceGalleryCard`) 기본 렌더, `'작곡: 김광석'`, `'편곡: 조우현'`, `'악보'` 모두 포함 |
| `effectiveScopeId === 'perf_1'`, 저장값 없음 | 리스트 뷰(`PieceListItem`) 기본 렌더 (순서 번호 `1, 2, ...` 표시) |
| 마운트 직후 빈 카탈로그(초기 렌더) | `localStorage`에 `STUDIO_VIEW_MODE`를 자동 저장하지 않음(규칙 #14) |
| `localStorage`에 깨진 JSON `'{broken'` 저장됨 | 기본값으로 안전 렌더, 깨진 저장값을 덮어쓰지 않음 |
| 390×844에서 공연 선택 + 말풍선(`.studio-actions-tip`) 표시 | 토글·말풍선 겹침 없음, `scrollWidth === 390` |

### R2. 전체 재생 ↔ 전체 악보 연동 + 악보 위 하단 미니 플레이어 + 목차
1. **`FullPlayer` → `App.tsx` 단일 진입**:
   - `App.tsx`에 `handleOpenScore(piece: PracticePiece, performanceId?: string)`를 단일 함수로 추출(`if (performanceId || piece.scoreStorageKey) navigate({ type: 'OPEN', overlay: { kind: 'score', pieceId: piece.id, ...(performanceId ? { performanceId } : {}) } }); else if (piece.scoreUrl) window.open(piece.scoreUrl, '_blank', 'noopener,noreferrer');`)해 `StudioTab`과 `FullPlayer` 양쪽에 전달한다.
   - `FullPlayer`에서 `queueSource?.kind === 'performance'`일 때:
     - `hasScore`: 현재 곡에 악보가 있거나, 해당 공연의 `ScoreSuite`에 악보가 있는 곡이 1곡 이상 있으면 `true` (`악보 보기` 버튼 표시).
     - 클릭 시 `onOpenScore?.(piece, queueSource.id)` 호출 → 현재 곡에 악보가 없어도 모음곡 `ScoreViewer`로 열려 안내 문구 + `‹ 이전 곡 / 다음 곡 ›`·목차로 즉시 이동 가능!
2. **하단 미니 플레이어 z-index 계층 (`App.tsx`, `MiniPlayer.tsx`, `player.css`)**:
   - `route.overlay?.kind === 'score'`일 때 `MiniPlayer`에 `inScoreViewer={true}`를 넘겨 `.mini-player-container.is-in-score-viewer` (`z-index: 255; bottom: env(safe-area-inset-bottom, 0px);`)를 적용한다.
   - z-index 계층: `FullPlayer(200)` < `ScoreViewer(250)` < `MiniPlayer inScoreViewer(255)` < `ScoreSuitePicker / ScoreViewOptionsMenu(260)`.
   - `ScoreViewer.tsx:280`의 기존 `.score-viewer-mini-spacer`(56px) 덕분에 하단 페이지 바와 겹치지 않는다.
3. **재생 곡 자동 따라가기 (`ScoreViewer.tsx`)**:
   - `prevPlayingPieceIdRef`로 직전 `currentTrack?.track.pieceId`를 항상 최신화한다(`syncWithAudio === false`인 동안에도 갱신해, 나중에 다시 켰을 때 과거 변경으로 갑자기 튀지 않게 함).
   - 추종 조건 4가지를 모두 만족할 때만 **`switchSuitePiece(playingPieceId, 'first')`** 호출:
     1. `isSuiteMode === true`
     2. `syncWithAudio === true`
     3. `queueSource?.kind !== 'performance' || queueSource.id === performanceId` (다른 공연 큐 재생 중에는 오작동 방지)
     4. `playingPieceId !== prevPlayingPieceIdRef.current && playingPieceId !== pieceId`이고 `suite.items`에 존재
4. **목차 가시성 & `ScoreSuitePicker`**:
   - 상단 `score-viewer-suite-trigger` 맨 앞에 목차 SVG 아이콘(3줄 리스트) 추가.
   - `ScoreSuitePicker`에 `playingPieceId={currentTrack?.track.pieceId}` 전달 → 해당 곡에 음표 SVG + `재생 중` 배지 표시.

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| 공연 `perf_1` 전체 재생 중 2번 곡(악보 없음, 3번 곡에 악보 있음)에서 `FullPlayer` 확인 | `악보 보기` 버튼 노출 → 클릭 시 `ScoreViewer(pieceId: 2번곡, performanceId: 'perf_1')` 모음곡 모드로 열림 |
| 단곡 재생(`performanceId` 없음) 중 외부 링크(`scoreUrl`)만 있는 곡에서 `악보 보기` 클릭 | `window.open(piece.scoreUrl, ...)`로 새 탭 열림 (오류 화면 미노출) |
| 3번 곡에서 `‹ 이전 곡`으로 2번 곡 마지막 쪽(`entryPage: 'last'`)으로 이동한 직후, 오디오가 2번 → 3번 곡으로 넘어감 | `switchSuitePiece(3번곡, 'first')` 호출로 3번 곡 **1쪽**으로 정상 전환 |
| 2번 곡 재생 중 사용자가 목차에서 4번 곡(MR 없음) 수동 선택 | 2번 곡 재생 중에는 4번 곡 유지(강제 되돌림 없음) |
| `perf_2` 큐가 재생 중인데 사용자가 `perf_1` 악보 모음을 열어 둔 경우 | `queueSource.id !== performanceId`이므로 `perf_1` 악보가 엉뚱하게 튀지 않음 |

### R3. 악보 뷰어 헤더 정리 + `⋯` 보기 메뉴 + 삼성 노트식 모드/애니메이션
1. **헤더 정리 (`ScoreViewer.tsx`)**:
   - 우측 버튼은 **`−`(축소)**, **`+`(확대)**, **`⋯`(보기 설정)** 3개만 둔다(각 `44×44px`). 기존 `score-viewer-fit-btn`은 `⋯` 메뉴로 이동.
2. **`⋯` 보기 설정 메뉴 (`ScoreViewOptionsMenu.tsx`)**:
   - 팝오버(또는 모바일 하단 시트)에 `max-height: calc(100dvh - 72px); overflow-y: auto;`를 적용해 844×390 가로 화면에서도 잘리지 않는다.
   - `z-index: 260` (미니 플레이어 `255` 위), 바깥 클릭/`Escape`로 닫힘.
   - 항목: ① `넘김 방식` (`세로 스크롤` / `페이지 넘김`), ② `쪽 배치` (`한 쪽 보기` / `두 쪽 보기`), ③ `화면 맞춤` (`한 쪽 전체` / `화면 폭 맞춤`), ④ *(모음곡 모드)* `음원 따라가기` ON/OFF.
3. **`PDFViewer` 생명주기 안전 적용 (`useScorePdfViewer.ts`)**:
   - `pagesReadyRef` (`boolean`, 초기 `false`) 추가: `disposeCurrentDoc` 및 `setDocument(doc)` 직전 `pagesReadyRef.current = false`.
   - `pagesinit` 핸들러 안에서:
     1. `pagesReadyRef.current = true;`
     2. `viewer.scrollMode = navModeRef.current === 'page' ? 3 : 0;`
     3. `viewer.spreadMode = spreadModeRef.current === 'double' && activeDoc.numPages > 1 ? 1 : 0;`
     4. `applyBaseScale(fitModeRef.current, 1.0);` (`spreadColumns`는 위 effective spread 반영)
     5. `targetPage` 설정 (단, `initialPage === 'last'`이고 2쪽 보기면 `resolveSpreadBounds(activeDoc.numPages, activeDoc.numPages, 'double').startPage`로 진입!)
   - 사용자가 `⋯` 메뉴에서 `navMode`/`spreadMode`/`fitMode`를 바꿀 때: `pagesReadyRef.current === true`일 때만 `viewer` 속성을 변경하고 `applyBaseScale` 재실행.
4. **페이지 넘김 제스처 & 자연스러운 CSS 애니메이션 (`navMode === 'page'`)**:
   - `scorePinchGesture.ts`: `touchstart` 좌표 저장 후 `touchend` 이동 거리 `<= 10px`인 정지 탭만 더블탭 인정. `navMode === 'page'`이고 탭 X 좌표가 좌 20% 또는 우 20% 영역이면 더블탭 줌 미실행.
   - `zoomRatio <= 1.05`일 때만 가로 스와이프(`|dx| >= 48px && |dx| > |dy| * 1.3`) 및 좌/우 끝 20% 단일 탭으로 이전/다음 쪽(또는 모음곡 경계 시 이전/다음 곡) 이동. `zoomRatio > 1.05`이면 확대 패닝 우선.
   - 애니메이션: `.score-viewer-pdf-container`가 아니라 내부 **`.pdfViewer` 요소**에 전환 카운터 기반 클래스(`.score-page-turn-next` / `.score-page-turn-prev`, `220ms cubic-bezier(0.22, 1, 0.36, 1)`)를 적용하되 연속 넘김 시 클래스 제거→`void el.offsetWidth` reflow→재부착으로 매번 실행. `@media (prefers-reduced-motion: reduce)`에서 비활성화.

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| 총 6쪽 PDF, `두 쪽 보기`, `initialPage: 'last'`로 진입 (다음 곡에서 `‹ 이전 곡`) | `resolveSpreadBounds(6, 6, 'double')` → `startPage: 5, endPage: 6`, 하단 `5-6 / 6`, `isAtLast: true` |
| 총 5쪽(홀수) PDF, `두 쪽 보기`, 5쪽에서 `다음` 클릭 (다음 곡 있음) | `resolveSpreadBounds(5, 5, 'double')` → `5 / 5`, `isAtLast: true` → 다음 곡 1쪽으로 전환 |
| 총 1쪽 PDF에서 `두 쪽 보기` 켜짐 | `effectiveDouble === false` → `spreadColumns = 1`, `viewer.spreadMode = 0`, 하단 `1 / 1` |
| 곡 전환 직후 `pagesinit` 발생 전 사용자가 `⋯`에서 `페이지 넘김` 클릭 | `pagesReadyRef.current === false`이므로 `viewer.scrollMode` 즉시 대입 안 함(크래시 0), `pagesinit` 도착 시 자동 반영 |
| `zoomRatio = 1.8`에서 가로 스와이프 / `페이지 넘김`에서 우측 끝 20% 2회 연속 탭 | 확대 시 패닝만 동작 / 1.0x에서 우측 끝 연속 탭 시 더블탭 줌이 아니라 2번 연속 다음 쪽 넘김 |
| 844×390 가로 화면에서 `⋯` 메뉴 열기 | `max-height: calc(100dvh - 72px); overflow-y: auto`로 잘림 없이 전체 옵션 접근 가능 |

---

## 5. 끝에서 끝까지 시나리오 추적

1. 반주자가 태블릿 가로 화면에서 연습실 진입 → `봄 정기연주회`(기본 리스트 뷰)에서 `전체 재생` 시작 → `FullPlayer`의 `악보 보기` 탭 → `ScoreViewer` 모음곡 모드 + 하단 미니 플레이어(`z-index: 255`) 동시 표시.
2. 헤더 우측 `⋯` 탭 → `페이지 넘김` + `두 쪽 보기` 선택 → `localStorage` 저장 → `SPREAD_EXTRA_HORIZONTAL_PX(28px)` 차감 배율로 1-2쪽이 잘림 없이 펼쳐짐.
3. 우측 끝 탭으로 3-4쪽, 5-6쪽 자연스럽게 넘김(더블탭 확대 오작동 없음) → 1번 곡 종료 후 2번 곡 시작 시 `switchSuitePiece(2번곡, 'first')`로 2번 곡 1-2쪽 자동 전환 → MR 없는 4번 곡은 상단 목차에서 바로 선택해 연습.

---

## 6. 티켓 분할 (구현 순서)

### 티켓 B-1: `pieceMeta.ts` 통합 + 연습실 악보집 표지형 2열 갤러리 뷰 (`PieceGalleryCard`)
- **새 파일**: `src/utils/pieceMeta.ts`, `src/utils/pieceMeta.test.ts`, `src/components/studio/PieceGalleryCard.tsx`, `src/components/studio/PieceGalleryCard.test.tsx` (각 400줄 이하)
- **수정 파일**: `src/services/sheetsStorage.ts` (`STUDIO_VIEW_MODE` 추가), `src/components/studio/PieceListItem.tsx` (`computePieceMeta` 재사용), `src/components/StudioTab.tsx`, `src/components/StudioTab.test.tsx`, `src/styles/v3/studio.css`
- **테스트**: `StudioTab.test.tsx` 기존 단언 유지 + 범위별 기본 뷰(`ALL`→갤러리, 공연→리스트), `readPreferenceState` `invalid` 비덮어쓰기, 초기 빈 카탈로그 미저장 검증.

### 티켓 B-2: 전체 재생 ↔ 전체 악보 연동 + 악보 위 하단 미니 플레이어 + 목차 고도화
- **수정 파일**: `src/components/audio/FullPlayer.tsx`, `src/components/audio/MiniPlayer.tsx`, `src/styles/v3/player.css`, `src/App.tsx` (단일 `handleOpenScore` + `MiniPlayer inScoreViewer`), `src/components/studio/ScoreViewer.tsx`, `src/components/studio/ScoreSuitePicker.tsx`
- **테스트**: `FullPlayer` 공연 큐 `hasScore` 경계(현재 곡 악보 없음 + 공연 내 타 곡 악보 있음), 단곡 외부 링크 새 탭 열기, `ScoreViewer` 자동 추종(`switchSuitePiece(..., 'first')` + 수동 이동 유지 + 타 공연 큐 비추종), `ScoreSuitePicker` 재생 중 배지 검증.

### 티켓 B-3: 악보 뷰어 헤더 정리 + `⋯` 메뉴 + 삼성 노트식 모드/애니메이션/제스처
- **새 파일**: `src/utils/scoreViewOptions.ts`, `src/utils/scoreViewOptions.test.ts`, `src/components/studio/ScoreViewOptionsMenu.tsx` (각 400줄 이하)
- **수정 파일**: `src/services/sheetsStorage.ts` (`SCORE_VIEW_OPTIONS`), `src/utils/pinchZoom.ts` (`SPREAD_EXTRA_HORIZONTAL_PX = 28`, `spreadColumns`), `src/components/studio/scorePinchGesture.ts` (10px 정지 탭·좌우 20% 더블탭 제외), `src/components/studio/useScorePdfViewer.ts` (`pagesReadyRef` + `pagesinit` 재적용), `src/components/studio/ScoreViewer.tsx`, `src/components/studio/ScoreViewer.test.tsx` (`beforeEach` `resetStorage()`, `MockPDFViewerInstance` `scrollMode`/`spreadMode` 확장, 헤더 `−`/`+`/`⋯` 단언 갱신), `src/styles/v3/score.css`
- **화면 확인 (390×844 및 844×390)**: Playwright 캡처로 갤러리 뷰·악보 뷰어 헤더·`⋯` 메뉴·미니 플레이어 겹침 없음 및 `scrollWidth === innerWidth` 확인.

---

## 7. 보내기 전 점검표 & `spec-audit` 반영 기록
- [x] `pdfjs-dist` `pdf_viewer.mjs`/`pdf_viewer.css` 실제 API·생명주기·여백(`27px`)을 직접 대조했다
- [x] `spec-audit` 14건 전수 반영: ① `pagesReadyRef` + `pagesinit`마다 `scrollMode`/`spreadMode` 재적용, ② `SPREAD_EXTRA_HORIZONTAL_PX = 28`을 분자(`availW`)에서 차감 + 1쪽 PDF `spreadColumns=1`, ③ `resolveSpreadBounds` 단일 계산기로 짝수/홀수 펼침 통일, ④ `MiniPlayer inScoreViewer` (`z-index: 255`) 규격 추가, ⑤ `App.tsx` 단일 `handleOpenScore` 추출, ⑥ `scorePinchGesture.ts` 더블탭 충돌 방어 추가, ⑦ `switchSuitePiece(nextPieceId, 'first')`로 `entryPage` 초기화, ⑧ 공연 큐 현재 곡 악보 없음 경계 확정, ⑨ `pdf_viewer.mjs:9434-9494` `Error` throw 정정, ⑩ `StudioViewModePrefs` 스키마 확정 + `readPreferenceState` + 파생 계산, ⑪ `StudioTab.test.tsx`/`ScoreViewer.test.tsx`/`resetStorage()` 회귀 방지 명시, ⑫ `src/utils/pieceMeta.ts` 단일화, ⑬ 390px 말풍선/토글 충돌 방지 및 844×390 팝오버 스크롤, ⑭ `prevPlayingPieceIdRef`·타 공연 큐 비추종·`.pdfViewer` 애니메이션 재실행·`AudioPlayerContextValue` 표기 정정.
