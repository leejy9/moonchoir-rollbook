# 30. 연습실 화면 다듬기 개발 지시서 (묶음 D)

> 작성: PM(Claude), 2026-12-18. 기준 코드: `origin/main` (PR #102 병합 후).
> 배경: 28번 배포 후 사용자 피드백. ① 갤러리 카드의 이미지가 조잡하다(실제 악보가 아니라 가짜 오선 SVG). ② 아이콘과 글자 크기 배율이 안 맞는다(글자 10~11px, 아이콘 14~16px). ③ 갤러리/리스트 전환 버튼에 글자가 있다. ④ 악보 뷰어 `⋯` 메뉴가 너무 크다.
> 브랜치: 각 티켓은 지정된 브랜치에서 진행. **DB 변경 없음. `package.json`·`package-lock.json` 수정 금지.**
> 필수 스킬: `.agents/skills/unslop-ui/SKILL.md`를 읽고 `--surface` 옵션까지 적용한다(장식 글자·배지·off-scale 간격·무거운 굵기 정리). D-1은 추가로 `frontend-design` 지침(있으면)으로 갤러리 카드 디자인을 한다.

## 0. 시작 전

1. `AGENTS.md`, `.agents/rules/recurring-mistakes.md`, 이 문서를 읽는다.
2. §2의 파일·클래스를 grep으로 현재 코드와 대 본다. 어긋나면 시작하지 말고 보고한다.
3. 금지: `: any`, `as any`, `@ts-ignore`, 빈 `catch`, `it.skip/only`, hex 색 직접 작성, `src/index.css`에 스타일 누적, 이모지. 새 파일 400줄 이하. 모든 버튼·링크의 터치 높이 44px 이상(눈에 보이는 크기가 작아도 클릭 영역은 44px).
4. 색·반경·그림자는 `src/index.css`의 기존 토큰만 쓴다.

## 1. 공통 크기 규칙 (D-1과 D-2 모두 따른다)

| 요소 | 값 |
|---|---|
| 본문·카드 제목 | 15px, 굵기 600 이하 |
| 보조 글자(작곡/편곡, 메뉴 라벨) | 13px |
| 최소 글자 | 12px. **10px, 11px 사용 금지** |
| 아이콘 | 글자와 같은 줄에 있으면 글자 크기의 1.25배(보조 13px → 16px, 본문 15px → 20px). 단독 아이콘 버튼은 20px, 클릭 영역 44x44px |
| 간격 | 4, 8, 12, 16px 중에서만 |

## 2. 현재 코드 (직접 확인)

| 대상 | 위치 | 문제 |
|---|---|---|
| 갤러리 카드 | `src/components/studio/PieceGalleryCard.tsx` (68줄) | 가짜 오선 SVG(`studio-gallery-staff`), 배지 글자 10px, 푸터 글자 10px |
| 갤러리 CSS | `src/styles/v3/studio.css` 377~520행 | 카드 높이 146px 고정, 글자 10~14px |
| 보기 전환 | `src/components/StudioTab.tsx` 383~410행 `studio-view-mode-toggle` | 버튼에 "갤러리", "리스트" 글자 |
| `⋯` 보기 메뉴 | `src/components/studio/ScoreViewOptionsMenu.tsx` (91줄), `src/styles/v3/score.css` 141~215행 | 폭 320px, 옵션 3개가 라벨+버튼 2개씩 세로로 쌓여 큼 |
| 조각 정보 계산 | `src/utils/pieceMeta.ts` `computePieceMeta` | 그대로 재사용. 판정을 새로 만들지 않는다 |

## 3. 티켓 D-1: 갤러리 카드, 보기 전환, 연습실 글자·아이콘 배율

브랜치: `leejy9/studio-polish-gallery`.

### R1. 갤러리 카드 표지
- 가짜 오선 SVG를 **삭제**한다.
- 악보가 PDF(`meta.scoreKind === 'pdf'`)이면 **1쪽을 표지 이미지로** 쓴다. 이미 쓰는 PDF 로더(`useScorePdfViewer.ts` 근처, `pdfjs-dist`)와 악보 URL 생성 함수를 재사용한다. 새 의존성 추가 금지.
  - 화면에 보이는 카드만 그린다(`IntersectionObserver`). 동시에 최대 2개. 결과는 메모리 캐시(곡 id+악보 URL 키)에 `ImageBitmap`이나 object URL로 보관해서 다시 안 그린다.
  - 표지 비율은 A4 세로(1:1.414)로 위쪽 정렬해서 잘라 보여 준다. 로딩 중에는 `--bg-subtle` 배경의 정적 자리 표시.
  - 렌더 실패나 오프라인이면 아래 대체 표지로 내려간다. 에러를 삼키지 말고 조용히 대체하되 콘솔에 한 줄 남긴다.
- PDF가 아니거나(외부 링크, 없음) 대체 표지일 때: 곡 제목을 크게 넣은 글자 표지. 배경색은 곡 id 해시로 정한 `--brand-*` 토큰 계열 3~4종 중 하나. 장식 그림 없음.
- 배지: "악보/외부/없음" 글자 배지는 삭제한다. 악보가 PDF가 아닐 때만 작은 아이콘(외부 링크 아이콘) 1개. "새 음원"은 `meta.hasNewTrack`일 때만 12px 글자 배지 유지(실제 상태).
- 카드 아래: 제목 1줄(15px), 보조 줄 1줄(13px, `meta.subLine`). 푸터의 "음원 N · 영상 N" 글자는 삭제하고, 음원이 있으면 음표 아이콘 하나만 표시한다(개수 숫자 없음).
- 카드 전체 높이 고정(146px)을 없애고 표지 비율과 아래 글자 높이로 정한다. 2열(640px 이상 3열)은 유지.

### R2. 보기 전환 버튼
- `studio-view-mode-button`에서 "갤러리", "리스트" 글자를 삭제한다. 아이콘만 남기고 `aria-label="갤러리"`, `aria-label="리스트"`로 접근성 이름을 유지한다. 아이콘 20px, 클릭 영역 44x44px. 선택 상태는 기존 `aria-pressed` 스타일 유지.

### R3. 연습실 글자·아이콘 배율
- §1 표대로 `src/styles/v3/studio.css`와 `PieceListItem.tsx`, `StudioTab.tsx` 안의 연습실 목록·검색·범위 선택 영역을 정리한다. 10px, 11px 글자와 14px, 16px 아이콘을 §1 값으로 맞춘다.
- unslop-ui 규칙(U1~U11, U24와 `--surface`의 U17~U20, U25)으로 연습실 목록 화면의 장식 글자·장식 배지·상태 문구를 정리한다. **사용자에게 필요한 정보(곡 제목, 새 음원 표시)는 지우지 않는다.** 지운 목록과 이유를 보고에 쓴다.

### 테스트 (수정 전 실패 확인)
- `PieceGalleryCard.test.tsx`: PDF 곡은 표지 요청이 일어나고, 렌더 실패 시 글자 표지로 대체, 외부 링크·악보 없음은 요청이 없고 글자 표지, `새 음원`일 때만 배지.
- `StudioTab.test.tsx`: 보기 전환 버튼에 글자가 없고 `aria-label`이 있다. `aria-pressed` 전환이 기존대로 동작한다.
- 표지 캐시: 같은 곡·URL이면 두 번째 렌더에서 PDF를 다시 읽지 않는다.

## 4. 티켓 D-2: 악보 뷰어 `⋯` 메뉴 작게

브랜치: `leejy9/studio-polish-score-menu`.

- 참고 화면: 삼성 노트의 `⋯` 팝업(작은 팝오버, 항목이 한 줄씩). 우리 메뉴는 설정 4개(넘김 방식, 쪽 배치, 화면 맞춤, 음원 따라가기)라 **한 줄에 하나씩** 배치한다.
- 구조: 각 줄 = 왼쪽 라벨(13px) + 오른쪽 2칸 분리 버튼(아이콘 20px, 칸마다 44x44px 클릭 영역, 선택 칸은 `--brand-*` 강조). 라벨 글자는 "넘김", "쪽", "맞춤", "음원 따라가기"로 줄인다. 선택지 이름("세로 스크롤" 등)은 `aria-label`과 `title`로만 둔다(화면에 글자 없음).
- 음원 따라가기는 한 줄 스위치 하나. 켜짐/꺼짐 글자는 삭제하고 스위치 상태로 보여 준다.
- 크기: 폭 `min(240px, 100vw - 16px)`, 총 높이 약 200px 이하. 위치(`top: 60px; right: 8px`)와 바깥 클릭·Esc 닫기는 유지.
- 동작·저장 값(`ScoreViewOptions`, `scoreViewOptions.ts`)은 바꾸지 않는다.
- 테스트: 기존 `ScoreViewer.test.tsx`의 메뉴 테스트가 새 구조에서 통과하도록 고치고, 각 설정이 같은 옵션 값을 바꾸는지, 글자 없는 버튼이 `aria-label`을 갖는지 검증한다.

## 5. 보고 형식과 검증

- `npx tsc -b --noEmit`, `npx oxlint`, `npx vitest run --testTimeout=60000` 결과 마지막 줄을 그대로 붙인다.
- 실행하지 않은 건 "미실행"이라고 쓴다.
- `docs/CHANGELOG.md` 오늘 날짜 항목에 한두 줄 추가한다.
- 끝나도 git commit 하지 않는다. 보고 후 멈춘다.
