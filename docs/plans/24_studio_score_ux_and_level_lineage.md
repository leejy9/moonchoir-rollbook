# 24. 연습실 뒤로가기 · 악보 뷰어 줌/모음곡 연속 보기 · 내 레벨 계보 디자인 업그레이드 개발계획서

> 작성: dev-lead, 2026-12-11.
> 기준 브랜치/커밋: `feat/studio-score-ux-and-level-lineage` (`main` @ `54584e1`).
> 범위: **순수 프론트엔드/UI 4건 (T1~T4), DB 마이그레이션 없음** (`supabase/migrations/*.sql` 일절 미변경).
> 근거 절차: `AGENTS.md`, `.agents/rules/recurring-mistakes.md`, `docs/agent/SPEC_WRITING.md`, `.claude/skills/spec-writer/SKILL.md`.

---

## 1. 무엇을 바꾸는지 한 줄 + 상태/데이터 경로

연습실 곡 상세→악보 보기 뒤로가기 히스토리 단절(**T1**), 악보 뷰어 초기 배율·축소 불가·리사이즈 미대응(**T2**), 공연(모음곡) 단위 악보 연속 보기 부재(**T3**), 내 레벨 계보 시트의 단조로운 리스트 UI(**T4**)를 **도메인 불변식·CI 가드(`guards.sh`, `cssVariables.test.ts`)·파일 400줄 이하 규율·390px 모바일 무넘침**을 지키며 4개 Phase로 구현한다.

### 1-1. 바뀌는 상태/데이터의 원천 → 화면 경로

| 작업 | 원천(입력/데이터) | 상태·라우트/저장 | 계산(단일 함수) | 화면 |
|---|---|---|---|---|
| **T1** 연습실 뒤로가기 | `StudioTab` 곡 행 클릭 / `PieceDetail` `‹ 연습실`·`악보 보기` / 브라우저 뒤로가기 | `window.location.hash` + `window.history.state` (`mcStudioPiece`, `mcOverlay`) | `parseRoute`, `formatRoute`, `navReducer` (`src/utils/route.ts`) + `useHashRoute` (`src/hooks/useHashRoute.ts`) | `MainApp` → `StudioTab` / `PieceDetail` / `ScoreViewer` |
| **T2** 악보 뷰어 맞춤·자유 줌 | `PDFViewer` 페이지 크기(`getPageView`), 컨테이너 크기(`ResizeObserver`), 핀치·더블탭·상단 버튼 | `useScorePdfViewer` 훅 내부 `fitMode`, `zoomRatio`, `baseScaleRef`, `isManualZoomRef` | `computeFitScale`, `clampScale`, `stepZoomRatio`, `computeDoubleTapRatio` (`src/utils/pinchZoom.ts`) | `ScoreViewer` 상단 툴바 + PDF 캔버스 + 하단 바 (`src/styles/v3/score.css`) |
| **T3** 모음곡(공연) 악보 연속 보기 | `sheetsService.getPracticeCatalog()` (`performances`, `performancePieces`, `pieces`) | `Overlay` (`kind: 'score'`, `pieceId`, `performanceId?`), 공연 내 곡 전환은 `REPLACE_OVERLAY`(`replaceState`) | `filterPiecesByScope` (`src/utils/practiceScope.ts` 재사용) → `buildPerformanceScoreSuite`, `resolveSuiteNavigation` (`src/utils/scoreSuite.ts`) | `StudioTab` 공연 액션 버튼 / `PieceDetail` → `ScoreViewer` + `ScoreSuitePicker` |
| **T4** 내 레벨 계보 디자인 | `ProfileTab`의 `levelInfo` (`computeMemberLevel`) + `memberPart` | `ProfileTab` 로컬 시트 상태(`activeSheet === 'LEVEL'`) | `LEVEL_TIERS`, `computeMemberLevel` (`src/utils/memberProgress.ts` 재사용, 계산 변경 없음) | `LevelLineageSheet` + `LevelTierEmblem` (`src/styles/v3/profile.css`) |

---

## 2. 기존 코드 계약 표 (직접 열어 확인한 `파일:행` + 호출부 전체)

> 이 표에 없는 기존 함수·컴포넌트·토큰 이름은 본 계획서에서 지목하지 않는다.

### 2-1. 라우팅 · 연습실 · 악보 뷰어 계약 표 (T1~T3)

| 이름 | 정의 위치 (`파일:행`) | 호출부 전체 (`파일:행`) | 받는 것 → 돌려주는 것 | 빠뜨리면 생기는 일 | 이번 작업에서 |
|---|---|---|---|---|---|
| `Overlay` / `Route` / `NavAction` | `src/utils/route.ts:3-21` | `src/utils/route.ts`, `src/hooks/useHashRoute.ts:6-7`, `src/utils/route.test.ts:6`, `src/hooks/useHashRoute.test.ts:5`, `src/App.tsx:47` | 유니온 타입 | `studioPieceId`, `performanceId`, `STUDIO_PIECE`, `REPLACE_OVERLAY` 미지원 | **T1**: `Route` member에 `studioPieceId?: string`, `NavAction`에 `STUDIO_PIECE` 추가<br>**T3**: `score` overlay에 `performanceId?: string`, `NavAction`에 `REPLACE_OVERLAY` 추가 |
| `parseRoute` | `src/utils/route.ts:45-113` | `src/hooks/useHashRoute.ts:23,39`, `src/App.tsx:297`, `src/utils/route.test.ts:11-165`, `src/hooks/useHashRoute.test.ts:191-207` | `(hash: string) → Route` | `#/studio?pieceId=A`에서 `pieceId` 무시, `perfId` 미파싱 | **T1/T3**: `#/studio`에서 `score=1` 없을 때 `pieceId`→`studioPieceId` 파싱, `score=1`일 때 `perfId`→`performanceId` 파싱, `player=1` 시 `studioPieceId` 보존 |
| `formatRoute` | `src/utils/route.ts:119-177` | `src/hooks/useHashRoute.ts:66,79`, `src/utils/route.test.ts:164` | `(route: Route) → string` | `studioPieceId` 및 `performanceId` 직렬화 누락 시 왕복 불변식(`parseRoute(formatRoute(r)) === r`) 깨짐 | **T1/T3**: `#/studio?pieceId=A`, `#/studio?pieceId=A&player=1`, `#/${tab}?pieceId=A&score=1(&perfId=P)` 직렬화 |
| `navReducer` | `src/utils/route.ts:182-261` | `src/hooks/useHashRoute.ts:65,75`, `src/utils/route.test.ts:175-217` | `(currentRoute, action) → NavResult` | (1) `TAB` 동일 탭 체크(`:192-199`)가 `studioPieceId`를 안 보면 곡 상세에서 하단 `연습실` 탭 재탭 시 목록 복귀 불가<br>(2) `OPEN` score 시 `studioPieceId` 잔존 시 왕복 불일치 | **T1**: `STUDIO_PIECE` 추가, `TAB`에 `!currentRoute.studioPieceId` 검사, `OPEN(score)` 시 `studioPieceId` 제거<br>**T3**: `REPLACE_OVERLAY` 추가 (`history: 'replace'`) |
| `useHashRoute` | `src/hooks/useHashRoute.ts:20-96` | `src/App.tsx:75`, `src/hooks/useHashRoute.test.ts:211-332`, `src/components/audio/AudioPlayerIntegration.test.tsx:243` | `() → { route, navigate }` | (1) `STUDIO_PIECE` 닫기 시 `history.back()` 미호출하면 중복 `#/studio` 적재<br>(2) `REPLACE_OVERLAY` 시 `replaceState(null, ...)` 호출하면 `{ mcOverlay: true }` 소실 → 악보 닫기 시 `history.back()` 미동작 | **T1**: `STUDIO_PIECE(id)` push 시 `{ mcStudioPiece: true }`, `STUDIO_PIECE(null)` 시 `mcStudioPiece`면 `history.back()` 아니면 `replaceState`<br>**T3**: `REPLACE_OVERLAY` 시 `window.history.replaceState(window.history.state, '', nextHash)`로 기존 state 보존 |
| `MainApp` (`App.tsx`) | `src/App.tsx:66-700` | `src/App.tsx:705` | 루트 앱 | `StudioTab`에 `selectedPieceId`/`onSelectPiece` 미전달, `ScoreViewer`에 `performanceId`/`onSelectPiece` 미전달, `pendingHashRef` 복원 시 `studioPieceId` 누락 | **T1/T3**: `StudioTab` 제어 props 연결, `ScoreViewer`에 `performanceId`·`onSelectPiece` 전달, `pendingHashRef`에 `studioPieceId` 복원 추가. **`FullPlayer` (`:531-551`) 복귀 흐름 그대로 보존** |
| `StudioTab` | `src/components/StudioTab.tsx:33-313` | `src/App.tsx:448`, `src/components/StudioTab.test.tsx:150-279`, `src/components/StudioTabM4.test.tsx:285` | `StudioTabProps` | (1) `:40` `selectedPieceId`가 로컬 state 전용<br>(2) 공연 선택 시 악보 연속 보기 버튼 없음<br>(3) 기존 테스트는 `<StudioTab />` 무인자 렌더 | **T1**: optional `selectedPieceId`·`onSelectPiece` 지원(미전달 시 로컬 폴백으로 기존 테스트 100% 호환)<br>**T3**: `isPerformanceScope` + `hasAnyScoreInSuite` 시 `악보 보기`/`악보 연속` 버튼 추가, `PieceDetail`에 `activePerformanceId` 전달 |
| `PieceDetail` | `src/components/studio/PieceDetail.tsx:23-346` | `src/components/StudioTab.tsx:179`, `src/components/studio/PieceDetail.test.tsx:57-103` | `PieceDetailProps` | `onOpenScore(piece)`만 전달해 공연 컨텍스트 소실 | **T3**: optional `activePerformanceId?: string` 추가, `onOpenScore?: (piece: PracticePiece, performanceId?: string) => void`로 확장 |
| `FullPlayer` | `src/components/audio/FullPlayer.tsx:41-406` | `src/App.tsx:532`, `src/components/audio/AudioPlayerIntegration.test.tsx:253` | `onOpenScore?: (piece: PracticePiece) => void` (`:18,:265`) | 다른 탭(`#/home`, `#/profile`)에서 연 악보 닫기 시 플레이어 복귀 흐름이 깨지면 안 됨 | **변경 없음** (기존 호출·복귀 흐름 보존 확인 및 회귀 테스트 추가) |
| `ScoreViewer` | `src/components/studio/ScoreViewer.tsx:23-383` (현재 **384줄**) | `src/App.tsx:555`, `src/components/studio/ScoreViewer.test.tsx:243-443` | `{ pieceId, onClose }` | (1) 현재 384줄로 로직 추가 시 400줄 초과<br>(2) `storageUrl` 바뀔 때마다 `PDFViewer` 재생성(iOS 메모리 위험)<br>(3) `:82` `page-width` 고정, `:179,:204,:263` 1.0x 미만 차단 | **T2/T3**: `useScorePdfViewer.ts`·`ScoreSuitePicker.tsx` 분리, `ScoreViewer.tsx` ≤ 250줄 유지, `performanceId?: string`·`onSelectPiece?: (pieceId: string) => void` 추가 |
| `pinchZoom.ts` | `src/utils/pinchZoom.ts:1-39` | `src/components/studio/ScoreViewer.tsx:4,157,169`, `src/utils/pinchZoom.test.ts:2-24` | `MIN_SCALE=1.0`, `MAX_SCALE=3.0`, `calculateDistance`, `calculateCenter`, `clampScale` | `MIN_SCALE = 1.0`으로 50% 축소 불가, 패딩 포함 맞춤 배율 순수 계산 부재 | **T2**: `MIN_SCALE = 0.5`, `MAX_SCALE = 3.0`, `FIT_PADDING_PX = 12`, `DOUBLE_TAP_ZOOM_RATIO = 1.8`, `computeFitScale`, `stepZoomRatio`, `computeDoubleTapRatio` 추가 |
| `filterPiecesByScope` | `src/utils/practiceScope.ts:214-254` | `src/components/StudioTab.tsx:116`, `src/utils/practiceQueue.ts:69`, `src/components/admin/practice/PieceListSection.tsx:49` | `(pieces, links, selectedScopeId) → ScopedPieceItem[]` | 공연별 곡 순서 정렬을 중복 구현하면 보관/순서 규칙이 어긋남 | **T3**: `scoreSuite.ts`에서 **그대로 재사용** (중복 정렬 구현 금지) |

### 2-2. 내 레벨 계보 · CSS 토큰 · CI 가드 계약 표 (T4 및 공통 불변식)

| 이름 | 정의 위치 (`파일:행`) | 호출부 전체 (`파일:행`) | 받는 것 → 돌려주는 것 | 빠뜨리면 생기는 일 | 이번 작업에서 |
|---|---|---|---|---|---|
| `LEVEL_TIERS` / `MemberLevelInfo` / `computeMemberLevel` | `src/utils/memberProgress.ts:13-77` | `src/components/ProfileTab.tsx:10,144`, `src/components/profile/LevelLineageSheet.tsx:2`, `src/components/profile/ProfileHeroCards.tsx:2`, `src/components/ProfileTab.test.tsx:8,182` | 6단계 (`Lv.1 새내기 {파트}` ~ `Lv.6 문콰이어의 목소리`), `(cumulativeAttendance, part?) → MemberLevelInfo` | 구간/칭호 문구 하드코딩 시 불일치 | **T4**: 계산 로직 무변경, `LEVEL_TIERS`와 `levelInfo`만 소비 |
| `LevelLineageSheet` | `src/components/profile/LevelLineageSheet.tsx:10-109` | `src/components/ProfileTab.tsx:283`, `src/components/ProfileTab.test.tsx:184` | `{ levelInfo, part?, onClose }` | (1) `:57` `rgba(0,0,0,0.08)` 인라인 스타일이 다크 모드 대비 불량<br>(2) 기존 `ProfileTab.test.tsx:191-196`의 필수 문구 누락 시 회귀 | **T4**: Props 계약 불변. 6단계 SVG 엠블럼(`LevelTierEmblem.tsx`) + 세로 타임라인 + 현재 단계 강조 카드 + 상단 요약 박스 개선 |
| `src/styles/v3/profile.css` (`.level-lineage-*`) | `src/styles/v3/profile.css:735-793` | `src/components/ProfileTab.tsx:24` | `.level-lineage-*` 스타일 | hex 직접 작성 또는 미정의 `var(--...)` 사용 시 `cssVariables.test.ts` 실패 | **T4**: `.level-lineage-*` 섹션 확장·정비 (`src/index.css` 정의 변수만 사용, hex 0개) |
| `src/styles/v3/score.css` | `src/styles/v3/score.css:1-224` | `src/components/studio/ScoreViewer.tsx:6` | `.score-viewer-*` 스타일 | `:209` `color: #ffffff;` 같은 raw hex 잔존, 맞춤 토글·배율 표시·모음곡 피커·안내카드 스타일 부재 | **T2/T3**: 여백 있는 페이지 카드, 390px 무넘침 헤더/하단 바, 모음곡 피커 시트 스타일 추가 (`src/index.css` 변수만 사용, raw hex 제거) |
| `src/index.css` 디자인 토큰 | `src/index.css:5-97` (`:root`), `:272-305` (dark) | 앱 전체 + `src/styles/cssVariables.test.ts:138-223` | `--bg-app`, `--bg-card`, `--bg-subtle`, `--bg-hover`, `--text-main`, `--text-sub`, `--text-muted`, `--text-white`, `--brand-primary`, `--brand-accent`, `--brand-lavender`, `--brand-lavender-tint`, `--brand-lavender-text`, `--brand-apricot`, `--brand-apricot-tint`, `--brand-apricot-text`, `--sticker-gold`, `--sticker-stage-tint`, `--border-subtle`, `--border-default`, `--shadow-sm`, `--shadow-card`, `--shadow-elevated`, `--radius-sm/md/lg/xl/full` | 미정의 변수(`--color-*` 등) 사용 시 `cssVariables.test.ts` 실패. `index.css` 순증 > 40줄 시 `guards.sh:44-47` R21 실패 | **수정하지 않음** (`src/index.css` 기존 토큰만 사용) |
| `guards.sh` 라이브러리 전제 가드 | `scripts/ci/guards.sh:51-55` | GitHub CI + 로컬 검증 | `pdfjs-dist/web/pdf_viewer`를 포함하는 모든 `src/**/*.ts(x)` 파일에 `globalThis[^;]*pdfjsLib[^=]*=` 필수 | `pdf_viewer.mjs`를 `useScorePdfViewer.ts`로 옮길 때 `globalThis.pdfjsLib = pdfjs`를 같이 두지 않으면 **런타임 TypeError 및 CI 실패** | **T2/T3**: `useScorePdfViewer.ts` 내부 `pdf_viewer.mjs` import 직전에 `(globalThis as { pdfjsLib?: typeof pdfjs }).pdfjsLib = pdfjs;` 유지 |

---

## 3. 데이터 형식 확인 및 도메인 불변식

### 3-1. 해시 URL 계약 (양방향 왕복 불변식 `parseRoute(formatRoute(r)) === r`)

| 화면 상태 | `Route` 객체 | 정규 직렬화 해시 (`formatRoute`) | 레거시/호환 입력 (`parseRoute`) |
|---|---|---|---|
| 연습실 목록 | `{ area: 'member', tab: 'studio' }` | `#/studio` | `#/studio` |
| 연습실 곡 상세 | `{ area: 'member', tab: 'studio', studioPieceId: 'A' }` | `#/studio?pieceId=A` | `#/studio?pieceId=A` |
| 곡 상세 위 플레이어 | `{ area: 'member', tab: 'studio', studioPieceId: 'A', overlay: { kind: 'player' } }` | `#/studio?pieceId=A&player=1` | `#/studio?player=1&pieceId=A` |
| 단일 곡 악보 보기 | `{ area: 'member', tab: 'studio', overlay: { kind: 'score', pieceId: 'A' } }` | `#/studio?pieceId=A&score=1` | `#/studio?score=1&pieceId=A` (기존 테스트 `route.test.ts:90` 100% 호환) |
| 모음곡(공연) 악보 보기 | `{ area: 'member', tab: 'studio', overlay: { kind: 'score', pieceId: 'A', performanceId: 'perf_1' } }` | `#/studio?pieceId=A&score=1&perfId=perf_1` | `#/studio?score=1&pieceId=A&perfId=perf_1` |
| 다른 탭(`home`/`profile`) 악보 | `{ area: 'member', tab: 'home', month: '2026-11', overlay: { kind: 'score', pieceId: 'B' } }` | `#/home?pieceId=B&score=1&m=2026-11` | `#/home?score=1&pieceId=B&m=2026-11` (`route.test.ts:99` 호환) |

- **빈 값 방어**: `pieceId`나 `perfId`가 공백(`""`, `"   "`)이면 `undefined`로 무시한다.
- **`history.state` 계약**:
  - `{ mcStudioPiece: true }`: 연습실 목록 → 곡 상세로 `pushState`할 때 기록.
  - `{ mcOverlay: true }`: 오버레이(`score`, `player`, `scheduleSheet`, `qr`, `rsvp`)를 `pushState`할 때 기록.
  - `REPLACE_OVERLAY` 호출 시 `window.history.replaceState(window.history.state, '', nextHash)`로 **`{ mcOverlay: true }`를 그대로 보존**한다. (미보존 시 모음곡 전환 후 닫기 버튼이 `history.back()` 대신 `replaceState`를 호출해 뒤로가기 스택이 어긋남!)

### 3-2. PDF.js 뷰어 스케일 형식 (`node_modules/pdfjs-dist/web/pdf_viewer.mjs` 직접 확인)

- 설치 버전: `pdfjs-dist@6.5.438` (`package.json:19`).
- `pdf_viewer.mjs:9036-9055`: `removePageBorders: true`일 때 PDF.js 내장 `page-fit`/`page-width`는 `hPadding = 0, vPadding = 0`으로 계산하며 `container.clientWidth`·`container.clientHeight`(패딩 포함)를 그대로 사용한다.
- `pdf_viewer.mjs:8152,8563,9110-9111`: `viewer.getPageView(index)`의 `width`/`height`는 CSS 픽셀 단위(`pageView.scale * PDF_TO_CSS_UNITS` 적용 완료 값)이므로, scale=1.0 기준 CSS 크기는 `pageCssWidth = pageView.width / pageView.scale`, `pageCssHeight = pageView.height / pageView.scale`이다.
- 따라서 컨테이너 가용 크기에서 상하좌우 여백 `FIT_PADDING_PX = 12` (양쪽 합 `24px`)를 뺀 값으로 `computeFitScale`을 계산해 `viewer.currentScale = fitScale`을 설정해야 실제 12px 여백이 보장되면서 불필요한 스크롤바가 생기지 않는다.
- 단위 테스트 목(mock) 등 `getPageView`가 없거나 `clientWidth === 0`인 환경에서는 `viewer.currentScaleValue = mode` (`'page-fit'` | `'page-width'`)로 안전 폴백한다.

### 3-3. 연습실/공연/레벨 데이터 형식 (`src/types/practice.ts`, `src/utils/memberProgress.ts`)

- `PracticePiece` (`src/types/practice.ts:8-21`): `scoreStorageKey?: string` (R2 업로드 PDF 경로), `scoreUrl?: string` (외부 구글 드라이브 등 링크), `isArchived: boolean`.
- `Performance` (`:47-55`), `PracticePerformancePiece` (`:57-62`): `performanceId`, `pieceId`, `orderIndex: number`, `isArchived: boolean`.
- `LEVEL_TIERS` (`src/utils/memberProgress.ts:23-30`): 6단계 고정 테이블 — `Lv.1(0~9)`, `Lv.2(10~19)`, `Lv.3(20~29)`, `Lv.4(30~59)`, `Lv.5(60~99)`, `Lv.6(100+)`. `titleTemplate`의 `{파트}`를 `(part || '').trim() || '단원'`으로 치환 (`Lv.6`은 `'문콰이어의 목소리'`).
- **미확인 사항**: 운영 DB 내 실제 공연별 평균 곡 수·외부 링크 전용 악보 비율은 본 세션에서 미조회(순수 프론트엔드/UI 로직이므로 0곡·1곡·다곡·혼합 모든 경계를 단위 테스트로 커버).

---

## 4. Phase 1 (T1) — 연습실 → 곡 상세 → 악보 보기 뒤로가기 UX 수정

### 4-1. 원인 및 목표
- **원인**: `StudioTab.tsx:40`의 `selectedPieceId`가 로컬 state여서, `홈 → 연습실 → 곡 상세 → 악보 보기` 이동 시 브라우저 히스토리 스택이 `[#/home, #/studio, #/studio?score=1&pieceId=A]` 3칸만 쌓인다. 뒤로가기 1번은 `#/studio`로 돌아가고, 2번이면 바로 `#/home`으로 이탈한다.
- **목표**: 곡 상세를 `#/studio?pieceId=A` 해시 라우트에 반영하여 히스토리 스택을 `[#/home, #/studio, #/studio?pieceId=A, #/studio?pieceId=A&score=1]` 4칸으로 완성한다.
  - 뒤로가기 1번 → 곡 상세(`#/studio?pieceId=A`)
  - 뒤로가기 2번 → 연습실 목록(`#/studio`)
  - 뒤로가기 3번 → 홈(`#/home`)
  - `FullPlayer` 등 다른 탭(`#/home`, `#/profile`)에서 악보를 연 경우 기존 복귀 흐름을 100% 보존한다.

### 4-2. 할 일 (수정 파일 및 계약)
1. **`src/utils/route.ts`**:
   - `Route`의 member 변형에 `studioPieceId?: string` 추가.
   - `NavAction`에 `{ type: 'STUDIO_PIECE'; pieceId: string | null }` 추가.
   - `parseRoute` (`path === 'studio'`):
     - `rawPieceId = params.get('pieceId')?.trim() || undefined`
     - `score === '1' && rawPieceId` → `{ area: 'member', tab: 'studio', overlay: { kind: 'score', pieceId: rawPieceId, ...(perfId ? { performanceId: perfId } : {}) } }` (T3 `perfId`도 여기서 일괄 지원해 계약 변경을 1회로 정리).
     - `player === '1'` → `{ area: 'member', tab: 'studio', ...(rawPieceId ? { studioPieceId: rawPieceId } : {}), overlay: { kind: 'player' } }`.
     - 그 외 → `{ area: 'member', tab: 'studio', ...(rawPieceId ? { studioPieceId: rawPieceId } : {}) }`.
   - `formatRoute`:
     - `overlay.kind === 'score'`: `pieceId` → `score=1` → (선택적 `perfId`) → (`tab === 'home' && month`면 `m`) 순으로 직렬화 (`#/studio?pieceId=A&score=1`).
     - `overlay.kind === 'player'`: `tab === 'studio' && route.studioPieceId`면 `pieceId` 포함 (`#/studio?pieceId=A&player=1`).
     - 오버레이 없는 `tab === 'studio'`: `route.studioPieceId` 있으면 `#/studio?pieceId=${encodeURIComponent(route.studioPieceId)}`, 없으면 `#/studio`.
   - `navReducer`:
     - `TAB`: 동일 탭 무시 조건(`:192-199`)에 `!currentRoute.studioPieceId` 추가(곡 상세에서 하단 `연습실` 탭 탭하면 목록으로 복귀).
     - `STUDIO_PIECE`:
       - `currentRoute.area !== 'member' || currentRoute.tab !== 'studio'`이면 `history: 'none'`.
       - `action.pieceId`가 있고 현재 `studioPieceId !== action.pieceId`: `{ route: { area: 'member', tab: 'studio', studioPieceId: action.pieceId }, history: 'push' }`.
       - `action.pieceId === null`이고 현재 `studioPieceId`가 있음: `{ route: { area: 'member', tab: 'studio' }, history: 'replace' }`.
       - 그 외 `history: 'none'`.
     - `OPEN`: `action.overlay.kind === 'score'`이면 `studioPieceId`를 제외한 새 `Route`로 `history: 'push'` (왕복 불변식 준수). `player` 등 다른 오버레이는 `studioPieceId` 유지.
2. **`src/hooks/useHashRoute.ts`**:
   - `action.type === 'STUDIO_PIECE' && action.pieceId === null`:
     - `window.history.state?.mcStudioPiece === true`이면 `window.history.back(); return;` (스택 중복 방지).
     - 아니면(딥링크 `#/studio?pieceId=A` 직접 진입) `replaceState(null, '', '#/studio')`.
   - `action.type === 'STUDIO_PIECE' && action.pieceId !== null` (`historyAction === 'push'`):
     - `window.history.pushState({ mcStudioPiece: true }, '', nextHash)`.
3. **`src/App.tsx`**:
   - `StudioTab`에 `selectedPieceId={route.studioPieceId ?? null}`, `onSelectPiece={(pieceId) => navigate({ type: 'STUDIO_PIECE', pieceId })}` 전달.
   - `handleDeviceBound` (`:294-304`)의 `pendingHashRef` 복원에 `if (parsed.tab === 'studio' && parsed.studioPieceId) navigate({ type: 'STUDIO_PIECE', pieceId: parsed.studioPieceId });` 추가.
   - `FullPlayer` (`:531-551`)의 `onOpenScore` / `onClose`는 기존 복귀 흐름 그대로 유지.
4. **`src/components/StudioTab.tsx`**:
   - `StudioTabProps`에 `selectedPieceId?: string | null`, `onSelectPiece?: (pieceId: string | null) => void` 추가.
   - `onSelectPiece`가 전달되면 controlled(`selectedPieceId ?? null`), 미전달되면 기존 로컬 state 폴백(단독 컴포넌트 단위 테스트 하위 호환).
   - `PieceListItem.onClick` → `selectPiece(piece.id)`, `PieceDetail.onBack` → `selectPiece(null)`.
   - **방어 케이스**: 해시 `#/studio?pieceId=DELETED_ID`처럼 카탈로그에 없는 곡 ID가 들어오면 `selectedPiece`가 `null`이므로 안전하게 연습실 목록을 렌더링한다(크래시 없음).

### 4-3. 경계 예시 (입력 → 기대 결과)
1. **정상 4단계 스택 + 3회 뒤로가기**:
   - 입력: `#/home` → `TAB(studio)` → `STUDIO_PIECE('A')` → `OPEN(score, 'A')`
   - 기대 스택: `[#/home, #/studio, #/studio?pieceId=A, #/studio?pieceId=A&score=1]`
   - 뒤로가기 1회(`CLOSE` 또는 `history.back()`) → `#/studio?pieceId=A` (`studioPieceId: 'A'`, `overlay: undefined`)
   - 뒤로가기 2회(`STUDIO_PIECE(null)` 또는 `history.back()`) → `#/studio` (`studioPieceId: undefined`)
   - 뒤로가기 3회(`history.back()`) → `#/home` (`tab: 'home'`)
2. **딥링크 `#/studio?pieceId=A` 직접 진입 후 `‹ 연습실` 클릭**:
   - 입력: 초기 히스토리 1칸 `[{ state: null, url: '#/studio?pieceId=A' }]` → `navigate({ type: 'STUDIO_PIECE', pieceId: null })`
   - 기대 결과: `history.back()` 미호출, `history.replaceState(null, '', '#/studio')` 호출, `route = { area: 'member', tab: 'studio' }` (앱 이탈 방지).
3. **`FullPlayer` 경유 다른 탭 악보 복귀 보존**:
   - 입력: `#/home` → `OPEN(player)` → `OPEN(score, 'B')` → `CLOSE` → `CLOSE`
   - 기대 결과: 스택 `[#/home, #/home?player=1, #/home?pieceId=B&score=1]` → `CLOSE` 1회 시 `#/home?player=1` (`FullPlayer` 복귀) → `CLOSE` 2회 시 `#/home`.
4. **곡 상세에서 하단 `연습실` 탭 재탭**:
   - 입력: `currentRoute = { area: 'member', tab: 'studio', studioPieceId: 'A' }` + `TAB(studio)`
   - 기대 결과: `{ route: { area: 'member', tab: 'studio' }, history: 'replace' }` (곡 상세 닫고 목록 복귀).

### 4-4. 끝에서 끝까지 추적 예시 (손계산)
- 초기 상태: `historyStack = [{ state: null, url: '#/home' }]`, `index = 0`.
- ① `TAB('studio')` → `pushState(null, '', '#/studio')` → `index = 1`.
- ② 곡 `p_arirang` 클릭 → `STUDIO_PIECE('p_arirang')` → `pushState({ mcStudioPiece: true }, '', '#/studio?pieceId=p_arirang')` → `index = 2`.
- ③ `악보 보기` 클릭 → `OPEN({ kind: 'score', pieceId: 'p_arirang' })` → `pushState({ mcOverlay: true }, '', '#/studio?pieceId=p_arirang&score=1')` → `index = 3`.
- ④ 악보 `‹` 클릭 → `CLOSE` → `state.mcOverlay === true` → `history.back()` → `index = 2`, `hash = '#/studio?pieceId=p_arirang'` → `StudioTab`이 `PieceDetail(p_arirang)` 표시.
- ⑤ `‹ 연습실` 클릭 → `STUDIO_PIECE(null)` → `state.mcStudioPiece === true` → `history.back()` → `index = 1`, `hash = '#/studio'` → `StudioTab`이 곡 목록 표시.
- ⑥ 브라우저 뒤로가기 → `index = 0`, `hash = '#/home'` → `HomeTab` 표시.

### 4-5. 테스트 및 커밋 단위
- **수정 테스트**: `src/utils/route.test.ts` (양방향 roundtrip에 `studioPieceId`, `studioPieceId+player`, `score+performanceId` 추가 + 경계 4건), `src/hooks/useHashRoute.test.ts` (4단계 스택 + 3회 뒤로가기 + 딥링크 닫기 + FullPlayer 복귀 테스트; 수정 전 실패 확인 후 구현).
- **커밋 단위**: `feat(studio): 연습실 곡 상세 해시 라우팅 반영 및 악보 뒤로가기 스택 수정 (T1)`

---

## 5. Phase 2 (T2) — 악보 뷰어 여백 있는 '한 쪽 전체 맞춤' 기본 + 50%~300% 자유 확대/축소 + 맞춤/폭 토글

### 5-1. 원인 및 목표
- **원인**:
  - `ScoreViewer.tsx:82`가 `viewer.currentScaleValue = 'page-width'`로 강제해 세로가 긴 악보 한 쪽을 한눈에 볼 수 없고 좌우 여백도 없음.
  - `pinchZoom.ts:11` (`MIN_SCALE = 1.0`)과 `ScoreViewer.tsx:179,204,263,307`이 1.0x 미만 축소를 차단.
  - 화면 회전/창 크기 변경 시 맞춤 배율 재계산(`ResizeObserver`)이 없음.
  - `ScoreViewer.tsx`가 이미 384줄이라 기능을 직접 얹으면 400줄 규율(R20)을 위반함.
- **목표**:
  - 기본 배율을 **12px 여백을 포함한 `'page-fit'`(한 쪽 전체 맞춤)**으로 변경하고 `baseScaleRef`에 기록.
  - `50%`(0.5x) ~ `300%`(3.0x) 자유 확대/축소(버튼 `−`/`+` + 두 손가락 핀치 줌).
  - 상단 바에 **`전체 맞춤 ↔ 폭 맞춤` 토글 버튼** + **현재 배율 % 표시(탭 시 100% 리셋)** 제공 (모든 버튼 ≥ 44×44px, 390px 가로 넘침 0).
  - 더블탭: 맞춤 상태(1.0x 부근) → `1.8x` 확대, 확대/축소 상태 → 현재 맞춤 모드 `1.0x` 복귀.
  - `ResizeObserver`: 수동 줌 중이 아니면 화면 회전·리사이즈 시 현재 맞춤 모드 자동 재적용.
  - **`ScoreViewer.tsx`에서 PDF 라이프사이클·제스처 로직을 `useScorePdfViewer.ts`로 분리**하여 모든 파일 ≤ 400줄 유지.

### 5-2. 모듈 분리 설계 & 파일 줄 수 예산

| 파일 | 역할 | 예상 줄 수 | 핵심 불변식 |
|---|---|---|---|
| `src/utils/pinchZoom.ts` *(수정)* | `MIN_SCALE = 0.5`, `MAX_SCALE = 3.0`, `FIT_PADDING_PX = 12`, `DOUBLE_TAP_ZOOM_RATIO = 1.8`, `FitMode`, `computeFitScale`, `stepZoomRatio`, `computeDoubleTapRatio`, `clampScale`, `calculateDistance`, `calculateCenter` | ~100줄 | 순수 함수, DOM 비의존 |
| `src/components/studio/useScorePdfViewer.ts` *(신규)* | **단일 `PDFViewer` 인스턴스** 마운트/언마운트, `storageUrl` 변경 시 문서 교체·메모리 정리(T3 대비 선반영), `applyFitMode`, `zoomIn`/`zoomOut`/`resetZoom`, 핀치/더블탭 터치 핸들러, `ResizeObserver` | ~260줄 | **`pdf_viewer.mjs` import 직전에 `(globalThis as { pdfjsLib?: typeof pdfjs }).pdfjsLib = pdfjs;` 필수 (`guards.sh:51-55`)** |
| `src/components/studio/ScoreViewer.tsx` *(리팩터링)* | 헤더(닫기, 제목/피커, 맞춤 토글, `−`, `100%`, `+`), 본문(로딩/안내카드/PDF 컨테이너), 하단 페이지 바 | ~220줄 | 400줄 이하 유지, 이모지 0개 |
| `src/styles/v3/score.css` *(수정)* | 12px 페이지 여백·카드 그림자, 390px 무넘침 툴바, 맞춤 토글/배율 버튼, 다크 모드 대응 | ~280줄 | `src/index.css` 변수만 사용, raw hex 0개 (`:209` `#ffffff` → `var(--text-white)` 정리) |

### 5-3. 세부 규칙
1. **`computeFitScale` (`src/utils/pinchZoom.ts`)**:
   - 입력: `{ containerWidth, containerHeight, pageWidth, pageHeight, mode: 'page-fit' | 'page-width', paddingPx = 12 }`.
   - `availW = Math.max(1, containerWidth - paddingPx * 2)`, `availH = Math.max(1, containerHeight - paddingPx * 2)`.
   - `pageWidth <= 0 || pageHeight <= 0`이면 `1.0` 반환.
   - `'page-width'` → `availW / pageWidth`.
   - `'page-fit'` → `Math.min(availW / pageWidth, availH / pageHeight)`.
2. **`stepZoomRatio(currentRatio, direction, step = 0.25)` (`src/utils/pinchZoom.ts`)**:
   - `direction === 'in'` → `clampScale(Math.round((currentRatio + step) * 100) / 100, MIN_SCALE, MAX_SCALE)`.
   - `direction === 'out'` → `clampScale(Math.round((currentRatio - step) * 100) / 100, MIN_SCALE, MAX_SCALE)`.
   - 버튼 비활성 조건: `−`는 `zoomRatio <= MIN_SCALE + 0.005` (`0.505`), `+`는 `zoomRatio >= MAX_SCALE - 0.005` (`2.995`).
3. **`computeDoubleTapRatio(currentRatio)` (`src/utils/pinchZoom.ts`)**:
   - `Math.abs(currentRatio - 1.0) <= 0.05` (맞춤 상태) → `1.8` (`DOUBLE_TAP_ZOOM_RATIO`).
   - 그 외 (`> 1.05` 또는 `< 0.95`, 확대/축소 상태 모두) → `1.0` (현재 맞춤 모드 복귀).
4. **맞춤 모드 토글 (`전체 ↔ 폭`)**:
   - 현재 `'page-fit'`이면 버튼 라벨 `"전체"` (`aria-label="폭 맞춤으로 전환"`), 클릭 시 `'page-width'`로 전환하고 `applyFitMode('page-width')` 실행(`baseScaleRef` 갱신, `zoomRatio = 1.0`, `isManualZoom = false`).
   - 현재 `'page-width'`이면 버튼 라벨 `"폭"` (`aria-label="전체 맞춤으로 전환"`), 클릭 시 `'page-fit'`으로 전환.
   - 배율 표시 버튼 (`{Math.round(zoomRatio * 100)}%`, `aria-label="맞춤 배율로 되돌리기"`): 클릭 시 현재 `fitMode`의 `1.0x`로 즉시 리셋.
5. **핀치 줌 & `ResizeObserver`**:
   - 핀치 중 목표 배율 `clampScale(targetRatio, MIN_SCALE, MAX_SCALE)` 적용. `touchend`에서 `1.0` 미만이어도 **절대 1.0으로 튕겨 올리지 않고** `[0.5, 3.0]` 범위를 유지한다.
   - `isManualZoomRef.current = Math.abs(nextRatio - 1.0) > 0.05`.
   - `ResizeObserver` 콜백은 `requestAnimationFrame`으로 합쳐 실행하며, `!isManualZoomRef.current`이고 컨테이너 크기가 `> 1px` 변했을 때만 `applyFitMode(fitModeRef.current)` 재적용.
6. **390px 헤더 폭 예산**:
   - 좌측(`flex: 1; min-width: 0`): 닫기(`44px`) + 제목(`136px+`, ellipsis).
   - 우측(`flex-shrink: 0; gap: 2px`): 맞춤 토글(`44px`) + `−`(`44px`) + `100%`(`46px`) + `+`(`44px`) = `184px`.
   - 패딩 좌우 `6px × 2 = 12px`, 간격 포함 총합 `≤ 390px` → `scrollWidth === 390` 보장.

### 5-4. 경계 예시 (입력 → 기대 결과)
1. **세로형 A4 악보의 `'page-fit'` vs `'page-width'` (패딩 12px 포함)**:
   - 입력: `container = 390 × 720`, `page = 794 × 1123` (CSS px @ 1.0), `paddingPx = 12`
   - 가용 영역: `366 × 696`
   - `'page-fit'`: `Math.min(366/794, 696/1123) = Math.min(0.460957..., 0.619768...) ≈ 0.461`
   - `'page-width'`: `366 / 794 ≈ 0.461`
   - 가로 넓은 태블릿/회전(`container = 844 × 320`, 가용 `820 × 296`):
     - `'page-fit'`: `Math.min(820/794, 296/1123) ≈ 0.264` (한 쪽이 세로로 잘리지 않고 전체 표시!)
     - `'page-width'`: `820 / 794 ≈ 1.033` (화면 폭 꽉 채움)
2. **축소/확대 경계 (`clampScale` & `stepZoomRatio`)**:
   - 입력: `clampScale(0.2)` → `0.5` (`MIN_SCALE`), `clampScale(0.75)` → `0.75`, `clampScale(4.5)` → `3.0` (`MAX_SCALE`).
   - 입력: `stepZoomRatio(1.0, 'out')` → `0.75`, `stepZoomRatio(0.5, 'out')` → `0.5`, `stepZoomRatio(2.85, 'in')` → `3.0`.
3. **더블탭 토글 (`computeDoubleTapRatio`)**:
   - 입력: `1.0` → `1.8` (확대)
   - 입력: `1.03` (미세 오차 맞춤 상태) → `1.8`
   - 입력: `1.8` (확대 상태) → `1.0` (맞춤 복귀)
   - 입력: `0.6` (축소 상태) → `1.0` (맞춤 복귀!)
4. **비정상 크기 방어 (`computeFitScale`)**:
   - 입력: `container = 20 × 20`, `paddingPx = 12` → `availW = 1, availH = 1` (0 이하 방지), `pageWidth = 0` → `1.0` 안전 폴백.
5. **수동 줌 중 리사이즈 무시 vs 맞춤 상태 리사이즈 재계산**:
   - 입력: `zoomRatio = 1.5` (`isManualZoom = true`) 상태에서 컨테이너 리사이즈 → `applyFitMode` 미호출(사용자가 보던 확대 유지).
   - 입력: `zoomRatio = 1.0` (`isManualZoom = false`) 상태에서 화면 회전 → `applyFitMode(fitMode)` 재호출하여 새 컨테이너 크기에 맞게 갱신.

### 5-5. 끝에서 끝까지 손계산
- iPhone 14 (`390 × 844`), 헤더 `52px`, 하단 바 `60px` → 컨테이너 `390 × 732`.
- 2단 합창 악보 A4 (`pageCss = 794 × 1123`), `paddingPx = 12` → 가용 `366 × 708`.
- 초기 로드(`pagesinit`) → `fitMode = 'page-fit'` → `baseScale = Math.min(366/794, 708/1123) = 0.46096` → `zoomRatio = 1.0` (`100%` 표시).
- 사용자가 `−` 2회 클릭 → `0.75` (`75%`) → `0.5` (`50%`, `−` 버튼 disabled), `viewer.currentScale = 0.46096 * 0.5 = 0.23048`.
- 사용자가 더블탭 → `computeDoubleTapRatio(0.5) = 1.0` → `baseScale (0.46096)`로 복귀, `100%` 표시.
- 사용자가 다시 더블탭 → `computeDoubleTapRatio(1.0) = 1.8` → `viewer.currentScale = 0.46096 * 1.8 = 0.8297`, `180%` 표시.

### 5-6. 테스트 및 커밋 단위
- **수정 테스트**:
  - `src/utils/pinchZoom.test.ts`: 기존 `clampScale(0.4) -> 1.0`을 `0.5`로 갱신 + `computeFitScale`(세로/가로/패딩/0방어), `stepZoomRatio`, `computeDoubleTapRatio` 경계 테스트 추가.
  - `src/components/studio/ScoreViewer.test.tsx`: 기본 `'page-fit'` 적용 확인, `50%` 축소/`300%` 확대, 맞춤↔폭 토글, 배율 리셋, 더블탭, `ResizeObserver` 재계산, `globalThis.pdfjsLib` 선설정 검증 유지.
- **커밋 단위**: `feat(score): 악보 뷰어 여백 포함 전체 맞춤 기본 적용 및 50%~300% 자유 줌·토글 구현 (T2)`

---

## 6. Phase 3 (T3) — 모음곡(공연) 악보 연속 보기

### 6-1. 목적 및 핵심 제약
- **목적**: 단원이 특정 공연(모음곡)의 곡들을 연습·리허설할 때 매번 뒤로 나가서 다음 곡 악보를 여는 마찰을 없애고, **단일 `ScoreViewer` + 단일 `PDFViewer` 인스턴스** 안에서 공연 내 전체 곡의 악보를 연속으로 넘겨 보고 드롭다운으로 즉시 점프할 수 있게 한다.
- **iOS Safari 메모리 불변식**: 곡을 전환할 때 `new PDFViewer()`를 다시 만들지 않고, 기존 단일 `PDFViewer` 인스턴스에 `setDocument(null)` → 이전 `pdfDoc.cleanup()` & `destroy()` → 이전 `loadingTask.destroy()`를 수행한 뒤 새 `pdfDocument`만 `setDocument(nextDoc)`한다.
- **히스토리 불변식**: 공연 내 곡 전환은 `REPLACE_OVERLAY`(`window.history.replaceState(window.history.state, '', nextHash)`)만 사용하여, 6곡을 연속으로 넘겨봐도 **뒤로가기 1번**이면 직전 화면(연습실 목록 또는 곡 상세)으로 즉시 복귀한다.

### 6-2. 할 일 (수정·신규 파일 및 계약)
1. **`src/utils/scoreSuite.ts` *(신규, ~95줄)***:
   - `filterPiecesByScope` (`src/utils/practiceScope.ts:214`)를 **그대로 재사용**하여 공연 내 활성 곡을 `orderIndex` 오름차순으로 추출.
   - `classifyPieceScore(piece)`: `'r2_pdf' | 'external_only' | 'none'`.
   - `buildPerformanceScoreSuite(performanceId, catalog): ScoreSuite | null`:
     - `catalog.performances`에서 보관되지 않은 공연을 찾고(`!p.isArchived`), `filterPiecesByScope(catalog.pieces, catalog.performancePieces, performanceId)`로 `items` 구성. 공연 없거나 `items.length === 0`이면 `null`.
   - `hasAnyScoreInSuite(suite)`: `items.some((i) => i.scoreKind !== 'none')`.
   - `getFirstViewableScorePiece(suite)`: `items.find(i => i.scoreKind === 'r2_pdf')?.piece ?? items.find(i => i.scoreKind === 'external_only')?.piece ?? null`.
   - `resolveSuiteNavigation(suite, currentPieceId, currentPage, numPages)`:
     - `currentIndex`, `prevItem`, `nextItem`, `prevAction` (`prevPage` | `prevPiece` | `null`), `nextAction` (`nextPage` | `nextPiece` | `null`)를 순수 계산.
2. **`src/utils/route.ts` + `src/hooks/useHashRoute.ts`**:
   - `NavAction`에 `{ type: 'REPLACE_OVERLAY'; overlay: Overlay }` 추가.
   - `navReducer`: `currentRoute.area === 'member' && currentRoute.overlay`일 때 `{ route: { ...currentRoute, overlay: action.overlay }, history: 'replace' }` 반환(그 외 `history: 'none'`).
   - `useHashRoute`: `action.type === 'REPLACE_OVERLAY'`일 때 `window.history.replaceState(window.history.state, '', nextHash)` 호출(`mcOverlay: true` 보존!).
3. **`src/components/StudioTab.tsx` + `src/styles/v3/studio.css`**:
   - `StudioTabProps.onOpenScore?: (piece: PracticePiece, performanceId?: string) => void;`로 확장.
   - `isPerformanceScope`일 때 `scoreSuite = buildPerformanceScoreSuite(effectiveScopeId, catalog)`, `firstScorePiece = scoreSuite ? getFirstViewableScorePiece(scoreSuite) : null`.
   - `firstScorePiece`가 존재하면 `studio-scope-row`의 `.studio-scope-actions` 안에 `전체 재생` 버튼 옆에 악보 버튼 표시:
     - 라벨: `scoreSuite.items.length >= 2`이면 `"악보 연속"`, 1곡이면 `"악보 보기"` (`aria-label="공연 악보 연속 보기"` / `"공연 악보 보기"`).
     - 클릭 시 `onOpenScore?.(firstScorePiece, effectiveScopeId)`.
   - `PieceDetail` 렌더 시 `activePerformanceId={isPerformanceScope ? effectiveScopeId : undefined}` 전달.
   - `studio.css`: `.studio-scope-row`에 `flex-wrap: wrap` 허용 + `.studio-scope-actions` (`display: inline-flex; gap: 6px; flex-shrink: 0;`) + `.studio-score-all-btn` (`min-height: 44px`, 라벤더 아웃라인 스타일, `var(--brand-lavender)`/`var(--brand-lavender-tint)`/`var(--brand-lavender-text)` 사용, 390px 무넘침).
4. **`src/components/studio/PieceDetail.tsx`**:
   - Props에 `activePerformanceId?: string` 추가, `onOpenScore?: (piece: PracticePiece, performanceId?: string) => void`.
   - `handleScoreClick` (`:99-110`): `onOpenScore(piece, activePerformanceId)` 호출.
5. **`src/App.tsx`**:
   - `StudioTab`의 `onOpenScore`:
     ```ts
     onOpenScore={(piece, performanceId) => {
       if (piece.scoreStorageKey || performanceId) {
         navigate({
           type: 'OPEN',
           overlay: { kind: 'score', pieceId: piece.id, performanceId },
         });
       } else if (piece.scoreUrl) {
         window.open(piece.scoreUrl, '_blank', 'noopener,noreferrer');
       }
     }}
     ```
   - `ScoreViewer` (`:554-559`)에 props 추가:
     ```tsx
     <ScoreViewer
       pieceId={route.overlay.pieceId}
       performanceId={route.overlay.performanceId}
       onSelectPiece={(nextPieceId) => {
         if (route.overlay?.kind !== 'score') return;
         navigate({
           type: 'REPLACE_OVERLAY',
           overlay: {
             kind: 'score',
             pieceId: nextPieceId,
             performanceId: route.overlay.performanceId,
           },
         });
       }}
       onClose={() => navigate({ type: 'CLOSE' })}
     />
     ```
6. **`src/components/studio/ScoreSuitePicker.tsx` *(신규, ~115줄)***:
   - 모음곡 모드에서 상단 제목 버튼(`{currentIndex + 1}/{suite.items.length} · {piece.title} ▾`) 클릭 시 열리는 곡 목록 시트/드롭다운.
   - 각 항목: `orderNumber`, `piece.title`, 악보 상태 뱃지(`PDF` / `외부 링크` / `악보 없음`), 현재 곡 강조(`aria-selected="true"`), 최소 높이 `48px`.
   - 항목 클릭 → `onSelectPiece(item.piece.id)` + 닫기.
7. **`src/components/studio/ScoreViewer.tsx` + `useScorePdfViewer.ts`**:
   - **단일 `PDFViewer` 문서 전환 검증**: `useScorePdfViewer`에서 `storageUrl`이 바뀌어도 `PDFViewer` 생성자는 1회만 호출되고, 이전 `pdfDoc`과 `loadingTask`가 정리된 뒤 새 `doc`이 `setDocument`로 교체된다.
   - **빠른 곡 전환 레이스 컨디션 방어**: `loadSeqRef`를 증가시켜, A→B→C 빠르게 넘길 때 늦게 완료된 A/B의 `task.promise`는 즉시 `doc.cleanup()` + `task.destroy()` 후 버린다.
   - **안내 카드 분기 (기존 단일 곡 테스트 100% 보존)**:
     - 단일 곡 모드(`!suite`) 또는 R2 PDF 로드 오류: `"악보를 열 수 없어요"` + `새 탭에서 열기` (모음곡 모드에서 다음 곡이 있으면 `다음 곡` 버튼 병기).
     - 모음곡 모드 + `external_only`: `"외부 링크로 등록된 악보예요"` + `새 탭에서 열기` + (다음 곡 있으면) `다음 곡`.
     - 모음곡 모드 + `none`: `"이 곡에는 등록된 악보가 없어요"` + (다음 곡 있으면) `다음 곡`.
   - **하단 바 연속 넘김**:
     - 마지막 쪽에서 `›` → `다음 곡 ›` 라벨 표시, 클릭 시 다음 곡 1쪽 로드.
     - 첫 쪽에서 `‹` → 이전 곡이 있으면 `‹ 이전 곡` 라벨 표시, 클릭 시 이전 곡 1쪽 로드.
     - 비-PDF 곡에서도 하단 바 표시하여 `‹ 이전 곡` / `{idx+1} / {total}곡` / `다음 곡 ›` 이동 가능.

### 6-3. 경계 예시 (입력 → 기대 결과)
1. **마지막 쪽 `›` → 다음 곡 1쪽 / 첫 쪽 `‹` → 이전 곡**:
   - 입력: 3곡 공연 `[A(3쪽), B(2쪽), C(4쪽)]`, 현재 `A`의 `3/3쪽` → `resolveSuiteNavigation`의 `nextAction`
   - 기대 결과: `{ type: 'nextPiece', pieceId: 'B', label: '다음 곡' }` (B로 `REPLACE_OVERLAY` 전환, 1쪽으로 초기화).
   - 입력: 현재 `B`의 `1/2쪽` → `prevAction`
   - 기대 결과: `{ type: 'prevPiece', pieceId: 'A', label: '이전 곡' }`.
   - 입력: 현재 `A`의 `1/3쪽` → `prevAction = null` (`disabled`), 현재 `C`의 `4/4쪽` → `nextAction = null` (`disabled`).
2. **혼합 악보(R2 PDF / 외부 링크 / 미등록) 공연 진입 및 전환**:
   - 입력: 공연 `[1: 미등록, 2: 외부 링크, 3: R2 PDF]`에서 `getFirstViewableScorePiece` 호출
   - 기대 결과: 3번 `R2 PDF` 곡 반환(바로 뷰어 렌더). 피커에는 1·2·3번 모두 순서대로 표시되며, 1번 선택 시 `"이 곡에는 등록된 악보가 없어요"` + `다음 곡`, 2번 선택 시 `"외부 링크로 등록된 악보예요"` + `새 탭에서 열기` + `다음 곡`.
3. **공연에 악보가 있는 곡이 0개일 때**:
   - 입력: 공연 `[1: 음원만, 2: 영상만]` (모두 `scoreStorageKey`/`scoreUrl` 없음)
   - 기대 결과: `hasAnyScoreInSuite(suite) === false` → `StudioTab`에 `악보 보기`/`악보 연속` 버튼 미표시.
4. **공연 내 5곡 연속 전환 후 뒤로가기 1회**:
   - 입력: `#/studio` → `OPEN(score, 'A', 'perf_1')` → `REPLACE_OVERLAY('B')` → `REPLACE_OVERLAY('C')` → `CLOSE`
   - 기대 결과: `pushState` 총 1회, `replaceState` 2회(`{ mcOverlay: true }` 유지), `CLOSE` 1회 호출 시 `history.back()`으로 즉시 `#/studio` 복귀!
5. **보관된(archived) 곡·연결 제외**:
   - 입력: `performancePieces` 중 `isArchived: true`이거나 `piece.isArchived: true`인 항목 포함
   - 기대 결과: `filterPiecesByScope` 재사용으로 자동 제외, `orderNumber`는 활성 곡만 1부터 연속 번호 부여.

### 6-4. 끝에서 끝까지 추적 예시 (손계산)
- 공연 `perf_winter` (`2026 겨울 정기연주회`): `[1: 별빛(r2_pdf, 2쪽), 2: 눈꽃(external_only), 3: 아리랑(r2_pdf, 3쪽)]`.
- ① `StudioTab`에서 `perf_winter` 선택 → `canPlayAll` 옆에 `악보 연속` 버튼 노출.
- ② `악보 연속` 클릭 → `OPEN({ kind: 'score', pieceId: 'p1', performanceId: 'perf_winter' })` → `pushState({ mcOverlay: true }, '', '#/studio?pieceId=p1&score=1&perfId=perf_winter')`.
- ③ `ScoreViewer` 마운트: 단일 `PDFViewer` 1회 생성, 헤더 `1/3 · 별빛 ▾`, `1 / 2`.
- ④ `›` 1회 → `2 / 2` (우측 버튼 라벨 `다음 곡 ›`). `›` 1회 더 → `REPLACE_OVERLAY('p2')` → `replaceState({ mcOverlay: true }, '', '#/studio?pieceId=p2&score=1&perfId=perf_winter')` → 기존 `p1` PDF 정리, `눈꽃` 외부 링크 안내 카드 + `새 탭에서 열기` + `다음 곡`.
- ⑤ `다음 곡` 클릭 → `REPLACE_OVERLAY('p3')` → 동일 `PDFViewer` 인스턴스(생성자 누적 1회!)에 `아리랑` PDF 로드, `1 / 3`.
- ⑥ `‹` 닫기 클릭 → `CLOSE` → `mcOverlay === true` → `history.back()` 1회 → 즉시 `#/studio` 복귀.

### 6-5. 테스트 및 커밋 단위
- **신규 테스트**: `src/utils/scoreSuite.test.ts` (경계 1~5 전체 검증).
- **수정 테스트**:
  - `src/components/studio/ScoreViewer.test.tsx`: 모음곡 모드 헤더 `1/3 · 곡제목`, 피커 열기/선택, 마지막 쪽→다음 곡 전환, **곡 전환 시 `PDFViewer` 생성자 1회 유지 & 이전 `cleanup`/`destroy` 호출 검증**, 외부 링크/미등록 안내 카드 + `다음 곡` 버튼, 단일 곡 모드 기존 `"악보를 열 수 없어요"` 호환 검증.
  - `src/components/StudioTab.test.tsx`: 공연 선택 시 악보 있는 곡 ≥ 1이면 `악보 연속`/`악보 보기` 버튼 표시, `ALL`/`UNASSIGNED`/악보 0곡 공연에서는 미표시.
  - `src/components/studio/PieceDetail.test.tsx`: `activePerformanceId`가 있을 때 `onOpenScore(piece, performanceId)` 호출 검증.
  - `src/hooks/useHashRoute.test.ts`: `REPLACE_OVERLAY` 후 `{ mcOverlay: true }` 보존 및 `CLOSE` 1회 복귀 검증.
- **커밋 단위**: `feat(score): 모음곡(공연) 악보 연속 보기 및 단일 PDFViewer 문서 교체 구현 (T3)`

---

## 7. Phase 4 (T4) — 내 활동 → '내 레벨 계보' 디자인 업그레이드

### 7-1. 원인 및 목표
- **원인**: 현재 `LevelLineageSheet.tsx`는 좌측 텍스트 뱃지(`달성`/`지금`/`○`)와 단순 테두리 박스 6개를 나열할 뿐 단계별 개성·성장 흐름·현재 단계 강조가 부족하고, `:57`에 `rgba(0,0,0,0.08)` 인라인 배경이 있어 다크 모드에서 진행 트랙이 거의 보이지 않는다.
- **목표**:
  - 6단계(`Lv.1 새내기` ~ `Lv.6 문콰이어의 목소리`) 각각에 어울리는 깔끔한 단색/듀오톤 SVG 엠블럼 컴포넌트(`LevelTierEmblem.tsx`) 제작.
  - 세로 성장 타임라인(달성 구간: 라벤더 실선 `var(--brand-lavender)`, 미달성 구간: 점선 `var(--border-default)`).
  - 현재 단계 강조 카드(라벤더 틴트 배경 + 강조 테두리 + `지금` 살구 뱃지 + 구간 진행 표시).
  - 상단 현재 단계 요약 박스 시각 개선(현재 엠블럼 + `N / 6단계` + 다음 레벨 남은 횟수 필 뱃지 + 구간 눈금 포함 진행 바).
  - **`src/index.css`에 정의된 CSS 변수만 사용, 컴포넌트(`.tsx`) 및 CSS(`.css`)에 hex 직접 작성 0건 (`cssVariables.test.ts` 통과 필수)**.
  - 이모지 0건, 390px 가로 넘침 0(`scrollWidth === 390`), 다크 모드 완벽 호환, 닫기 버튼 44×44px 유지.

### 7-2. 할 일 (수정·신규 파일 및 계약)
1. **`src/components/profile/LevelTierEmblem.tsx` *(신규, ~130줄)***:
   - Props: `{ level: number; state: 'done' | 'current' | 'locked'; size?: number }`.
   - 6단계 전용 인라인 SVG (`viewBox="0 0 28 28"`, `aria-hidden="true"`, 색상은 전부 `currentColor` + 보조 레이어 `fillOpacity="0.22"` 듀오톤 — raw hex 0개!):
     - `Lv.1`: 새싹 음표 (8분음표 + 새싹 잎)
     - `Lv.2`: 2연음표 (연결된 8분음표)
     - `Lv.3`: 리듬 음파 (음표 + 동심원 아크)
     - `Lv.4`: 하모니 방패 (방패 윤곽 + 중앙 음표)
     - `Lv.5`: 합창단 기둥 (아치형 기둥 + 별빛)
     - `Lv.6`: 문콰이어의 목소리 (초승달 + 월계관/공명 링)
2. **`src/components/profile/LevelLineageSheet.tsx` *(수정, ~145줄)***:
   - 기존 Props 계약 (`{ levelInfo, part, onClose }`) 100% 유지.
   - 인라인 색상/rgba 스타일 전부 제거하고 `profile.css` 클래스로 일원화.
   - **상단 요약 박스 (`.level-lineage-current-box`)**:
     - 좌측 44×44 현재 엠블럼 메달(`.level-lineage-hero-emblem`, `Lv.6`일 때 `.is-max` 골드 포인트) + 우측 현재 단계 정보(`현재 단계 · {levelInfo.level}/6`, `Lv.{level} {name}`, 우측 상단 필 뱃지 `levelInfo.summaryText || '최고 단계 달성'`).
     - 하단 진행 바(`.level-lineage-progress-track` / `.level-lineage-progress-fill`) + 좌우 구간 라벨(`{levelInfo.minAttendance}회` ~ `{levelInfo.nextMin}회` 또는 `100회+`, `{levelInfo.progressPercent}%`).
   - **세로 성장 타임라인 (`.level-lineage-timeline`)**:
     - `LEVEL_TIERS.map((tier, idx) => ...)`로 6개 단계 렌더.
     - 각 행(`.level-lineage-row`):
       - 좌측 레일(`.level-lineage-rail`): 원형 엠블럼 메달(`.level-lineage-node` + `done`/`current`/`locked` + `is-max` when `tier.level === 6`) + 마지막 단계(`idx < LEVEL_TIERS.length - 1`)를 제외한 하단 연결선(`.level-lineage-connector` + `is-done` when `levelInfo.level > tier.level`, else `is-locked`).
       - 우측 카드(`.level-lineage-item` + `done`/`current`/`locked` + `is-max`):
         - 상단 행: `Lv.{tier.level} {tierTitle}` + 상태 뱃지(`달성` / `지금` / `예정`).
         - 하단 행: 조건 텍스트(`0~9회 출석` … `100회 이상 출석`) + 현재 단계이면서 `summaryText`가 있으면 부가 힌트(`{levelInfo.summaryText}`).
3. **`src/styles/v3/profile.css` *(수정)***:
   - `:735-793` `.level-lineage-*` 블록을 새 디자인으로 업그레이드.
   - 사용하는 모든 토큰은 `src/index.css`에 라이트+다크 모두 정의된 변수로 제한:
     - `--bg-card`, `--bg-subtle`, `--text-main`, `--text-sub`, `--text-muted`, `--text-white`
     - `--brand-accent`, `--brand-lavender`, `--brand-lavender-tint`, `--brand-lavender-text`
     - `--brand-apricot`, `--brand-apricot-tint`, `--brand-apricot-text`
     - `--sticker-gold`, `--sticker-stage-tint`
     - `--border-subtle`, `--border-default`, `--shadow-sm`, `--shadow-card`, `--radius-md`, `--radius-lg`, `--radius-full`
   - 모든 컨테이너에 `min-width: 0; box-sizing: border-box;` 적용하여 긴 파트명(예: `소프라노 1파트 객원`)에서도 390px 가로 넘침 차단.

### 7-3. 경계 예시 (입력 → 기대 결과)
1. **최하 단계 Lv.1 (`cumulativeAttendance = 0`, `part = 'Soprano'`)**:
   - 입력: `computeMemberLevel(0, 'Soprano')`
   - 기대 결과: 상단 요약 `Lv.1 새내기 Soprano`, `Lv.2까지 10회`, `0%`, 타임라인 1번만 `current`(`지금`), 2~6번 `locked`(`예정`), 모든 5개 연결선이 미달성 점선(`is-locked`).
2. **중간 단계 Lv.2 (`cumulativeAttendance = 15`, `part = 'Tenor'`)**:
   - 입력: `computeMemberLevel(15, 'Tenor')`
   - 기대 결과: 1번 `done`(`달성`) + 1→2 연결선 라벤더 실선(`is-done`), 2번 `current`(`지금`) + `50%` + `Lv.3까지 5회`, 3~6번 `locked` + 2→6 연결선 점선(`is-locked`), 기존 `ProfileTab.test.tsx:181-197` 전체 통과.
3. **최고 단계 Lv.6 만렙 (`cumulativeAttendance = 120`, `part = 'Bass'`)**:
   - 입력: `computeMemberLevel(120, 'Bass')` (`nextMin: null`, `summaryText: ''`, `progressPercent: 100`)
   - 기대 결과: 상단 요약 `Lv.6 문콰이어의 목소리` + `"최고 단계 달성"` + `100%`, 1~5번 `done`(`달성`) + 모든 5개 연결선 라벤더 실선(`is-done`), 6번 `current is-max`(`지금`, 골드 강조).
4. **파트 미입력/긴 파트명 방어 (`part = ''` / `part = '소프라노(객원)'`)**:
   - 입력: `part = ''` → `새내기 단원` 폴백, 긴 파트명 → `min-width: 0` 및 줄바꿈/말줄임으로 390px 내 수납.
   - raw hex 0개, 미정의 CSS 변수 0개, 이모지 0개.

### 7-4. 끝에서 끝까지 손계산
- `cumulativeAttendance = 25`, `part = 'Alto'`:
  - `computeMemberLevel(25, 'Alto')` → `{ level: 3, name: '꾸준한 Alto', minAttendance: 20, nextMin: 30, remainingForNext: 5, progressPercent: 50, summaryText: 'Lv.4까지 5회' }`.
  - 상단 요약: Lv.3 엠블럼 + `현재 단계 · 3/6` + `Lv.3 꾸준한 Alto` + `Lv.4까지 5회` + 진행 바 `50%` (`20회` ~ `30회`).
  - 타임라인: Lv.1(`done`, 실선) → Lv.2(`done`, 실선) → Lv.3(`current`, 점선) → Lv.4(`locked`, 점선) → Lv.5(`locked`, 점선) → Lv.6(`locked`, 연결선 없음).

### 7-5. 테스트 및 커밋 단위
- **신규/수정 테스트**:
  - `src/components/profile/LevelLineageSheet.test.tsx` *(신규)*: Lv.1(0회)·Lv.2(15회)·Lv.6(120회 만렙)·빈 파트명 경계 4건, 6개 SVG 엠블럼 렌더, 실선(`is-done`)/점선(`is-locked`) 커넥터 개수 검증, 이모지 0건 검증.
  - `src/components/ProfileTab.test.tsx`: 기존 `:181-197` 테스트 무변경 통과 확인.
  - `src/styles/cssVariables.test.ts`: 미정의 CSS 변수 0건 + 컴포넌트 raw hex 0건 통과 확인.
- **커밋 단위**: `feat(profile): 내 레벨 계보 6단계 SVG 엠블럼 및 세로 성장 타임라인 디자인 업그레이드 (T4)`

---

## 8. 전체 파일 변경 요약 (400줄 규율 점검)

| 구분 | 파일 경로 | Phase | 예상 줄 수 | 비고 |
|---|---|---|---|---|
| 수정 | `src/utils/route.ts` | T1, T3 | ~310줄 | `studioPieceId`, `performanceId`, `STUDIO_PIECE`, `REPLACE_OVERLAY` |
| 수정 | `src/hooks/useHashRoute.ts` | T1, T3 | ~120줄 | `mcStudioPiece` popstate 처리, `REPLACE_OVERLAY` state 보존 |
| 수정 | `src/App.tsx` | T1, T3 | ~730줄 (기존 파일) | `StudioTab`/`ScoreViewer` 연결, `FullPlayer` 보존 |
| 수정 | `src/components/StudioTab.tsx` | T1, T3 | ~355줄 | 제어형 `selectedPieceId` + 공연 악보 연속 보기 버튼 |
| 수정 | `src/components/studio/PieceDetail.tsx` | T3 | ~355줄 | `activePerformanceId` 전달 |
| 수정 | `src/utils/pinchZoom.ts` | T2 | ~100줄 | `MIN_SCALE=0.5`, `computeFitScale`, `stepZoomRatio`, `computeDoubleTapRatio` |
| **신규** | `src/utils/scoreSuite.ts` | T3 | ~95줄 | `filterPiecesByScope` 재사용, 모음곡 순수 헬퍼 (**≤ 400줄**) |
| **신규** | `src/components/studio/useScorePdfViewer.ts` | T2, T3 | ~260줄 | 단일 `PDFViewer`, **`globalThis.pdfjsLib = pdfjs`**, 줌/핀치/ResizeObserver (**≤ 400줄**) |
| **신규** | `src/components/studio/ScoreSuitePicker.tsx` | T3 | ~115줄 | 공연 곡 목록 시트/드롭다운 (**≤ 400줄**) |
| 수정 | `src/components/studio/ScoreViewer.tsx` | T2, T3 | ~220줄 | 리팩터링 (기존 384줄 → **≤ 400줄 유지**) |
| 수정 | `src/styles/v3/score.css` | T2, T3 | ~290줄 | `src/index.css` 변수만 사용, raw hex 제거 |
| 수정 | `src/styles/v3/studio.css` | T3 | ~465줄 (기존 파일) | 공연 액션 그룹 + 악보 버튼 |
| **신규** | `src/components/profile/LevelTierEmblem.tsx` | T4 | ~130줄 | 6단계 단색/듀오톤 SVG 엠블럼, raw hex 0개 (**≤ 400줄**) |
| 수정 | `src/components/profile/LevelLineageSheet.tsx` | T4 | ~145줄 | 상단 요약 + 세로 타임라인 + 현재 단계 강조 카드 |
| 수정 | `src/styles/v3/profile.css` | T4 | ~1620줄 (기존 파일) | `.level-lineage-*` 업그레이드, `src/index.css` 변수만 사용 |

---

## 9. 전체 검증 계획 및 멈출 조건

### 9-1. 필수 결정론적 검증 (매 Phase 완료 및 최종 보고 전)
1. **Green Bar**:
   - `npm run typecheck`
   - `npm run lint`
   - `npm test` (특히 `route.test.ts`, `useHashRoute.test.ts`, `pinchZoom.test.ts`, `scoreSuite.test.ts`, `ScoreViewer.test.tsx`, `StudioTab.test.tsx`, `PieceDetail.test.tsx`, `LevelLineageSheet.test.tsx`, `ProfileTab.test.tsx`, `cssVariables.test.ts`)
   - `npm run build`
2. **CI 반복 실수 가드**:
   - `BASE_REF=origin/main ./scripts/ci/guards.sh` (통과 필수: R9 오류 숨기기 0, R20 새 파일 ≤ 400줄, R21 `index.css` 미변경, `pdf_viewer` 앞 `globalThis.pdfjsLib = pdfjs` 확인).
3. **실브라우저 390×844 화면 검증 (규칙 13)**:
   - `npm run build` 후 실제 헤드리스 브라우저(Playwright/Chrome)로 `390×844` 뷰포트(라이트 & 다크 모드)를 띄워 확인하고 `document.documentElement.scrollWidth === 390` 측정값을 보고한다:
     - 연습실 공연 선택 화면 (`전체 재생` + `악보 연속` 버튼 공존 시 넘침 여부, 터치 타깃 ≥ 44px)
     - 곡 상세 → 악보 보기 진입 → 뒤로가기 1·2·3회 URL/화면 확인
     - 악보 뷰어 헤더(390px 폭), 여백 있는 한 쪽 전체 맞춤 초기 상태, `50%` 축소 / `전체↔폭` 토글, 모음곡 드롭다운 피커, 외부 링크/미등록 안내 카드
     - 내 활동 → `내 레벨 계보` 시트 (라이트 모드 & 다크 모드, 6단계 엠블럼·실선/점선 타임라인·가로 넘침 0)

### 9-2. 멈출 조건
- 기존 테스트 중 예상과 다른 라우트/뷰어 계약 의존이 발견되거나, `pdfjs-dist`의 `getPageView` / `setDocument` 동작이 본 계획서 §3-2와 다를 경우 임의로 우회하지 않고 즉시 멈추고 보고한다.
- `as any`, `: any`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `oxlint-disable`, 빈 `catch`, `test.skip/only`를 넣어야만 해결되는 상황이 나오면 설계를 재검토한다.
- DB 마이그레이션이나 운영 DB 쿼리는 범위 밖이므로 절대 손대지 않는다.

---

## 10. 작성 전 점검표 (`docs/agent/SPEC_WRITING.md`)

- [x] 지목한 모든 기존 파일·함수·컴포넌트·CSS 변수에 `파일:행`이 있고, 이번 세션에서 직접 열었다.
- [x] `pdfjs-dist@6.5.438`의 `pdf_viewer.mjs` (`#setScale`, `getPageView`, `setDocument`)와 `guards.sh`, `cssVariables.test.ts`를 직접 열어 확인했다.
- [x] T1~T4 규칙마다 경계 예시 2개 이상(총 18건)을 작성하고 테스트 항목에 그대로 반영했다.
- [x] T1~T4 각각 끝에서 끝까지 추적·손계산 예시를 작성했다.
- [x] 공연 곡 순서 판정은 기존 `filterPiecesByScope`를 재사용하고, 레벨 계산은 기존 `computeMemberLevel`/`LEVEL_TIERS`를 재사용하도록 단일 원천을 명시했다.
- [x] `ScoreViewer.tsx` ≤ 400줄 유지를 위한 모듈 분리(`useScorePdfViewer.ts`, `ScoreSuitePicker.tsx`, `scoreSuite.ts`)와 `globalThis.pdfjsLib = pdfjs` 가드 배치를 명시했다.
