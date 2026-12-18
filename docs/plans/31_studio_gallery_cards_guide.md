# 31. 연습실 갤러리 카드 재디자인 (사용자 승인 시안)

> 2026-12-18. 사용자가 시안 `docs/mockups/studio_gallery_cards.html`을 "딱 좋다, 이대로"라고 확정했다. 이 시안이 기준이다. 글로 적은 규칙과 시안이 다르면 **시안이 맞다**.
> 시안 보는 법: 파일을 브라우저로 열면 라이트, `?theme=dark`를 붙이면 다크. 폭 390px 기준.
> 브랜치: `leejy9/studio-gallery-cards`. DB 변경 없음. `package.json`·`package-lock.json` 수정 금지.

## 0. 시작 전
`AGENTS.md`, `.agents/rules/recurring-mistakes.md`, `.claude/skills/unslop-ui/SKILL.md`를 읽는다. 금지: hex 색 직접 작성(시안의 hex는 아래 토큰으로 바꾼다), `: any`, 빈 `catch`, 이모지, `src/index.css`에 스타일 누적. 버튼 터치 높이 44px 이상.

## 1. 바꿀 곳
| 대상 | 위치 |
|---|---|
| 카드 컴포넌트 | `src/components/studio/PieceGalleryCard.tsx` (props·`computePieceMeta` 사용은 그대로) |
| 카드 스타일 | `src/styles/v3/studio.css`의 `.studio-gallery-*` (D-1에서 만든 글자 표지 스타일을 **삭제**하고 아래로 교체) |
| 테스트 | `PieceGalleryCard.test.tsx`, 필요하면 `StudioTab.test.tsx` |

## 2. 카드 규격 (시안과 1:1)
- 목록: 2열, 간격 10px, 좌우 여백은 기존 목록과 동일. 640px 이상은 기존처럼 3열.
- 카드: 배경 `--bg-card`, 모서리 20px(`--radius-xl`이 22px이면 20px 직접), 그림자 `--shadow-card`, 안쪽 여백 14px, 세로 배치 간격 10px, `min-height: 132px`(고정 높이 금지). 테두리·배지·안쪽 틀 없음. 눌렀을 때 배경 `--bg-hover`. 카드 전체가 하나의 버튼이고 `aria-label`은 기존 `"{제목} 상세 보기"` 그대로.
- 아이콘 타일: 44x44px, 모서리 14px, 배경은 곡 id 해시로 고르는 3색 중 하나의 연한 색(같은 곡은 항상 같은 색): 연보라(`--brand-lavender-tint`, 강조 `--brand-lavender`), 살구(`--brand-apricot-tint`, `--brand-apricot`), 민트(`--status-success-light`, `--status-success`; 다크에서 `--status-success`가 어두워 안 보이면 다크 전용으로 `--status-success`보다 밝은 기존 토큰을 쓰고, 없으면 `index.css` 다크 블록에 `--status-success-text`처럼 1개만 추가).
- 악보 아이콘(시안의 SVG 그대로): 6도 기울인 흰 악보 한 장 + 오선 4줄(강조색 투명도 .38) + 이어진 8분음표 두 개(강조색). 악보 종이색은 라이트 `--bg-card`, 다크 `--bg-hover`. SVG는 `aria-hidden`.
- 제목: 15px, 굵기 700, 최대 2줄, `word-break: keep-all`. 작곡/편곡(`meta.subLine`): 12px, `--text-muted`, 1줄 말줄임, 제목 쪽으로 6px 당김.
- 새 음원(`meta.hasNewTrack`): 카드 오른쪽 위 8px 살구색(`--brand-apricot`) 점 하나. 글자 없음. 접근성 이름은 카드 `aria-label`에 ", 새 음원"을 덧붙이는 대신 점에 `role="img" aria-label="새 음원"`.
- 음원이 있는 곡(`meta.audioCount > 0`): 카드 아래 `margin-top: auto`로 음표 아이콘 14px + 개수 숫자(12px, `--text-muted`, 아이콘 색은 그 카드의 강조색). 음원이 없으면 이 줄 전체를 렌더링하지 않는다("음원 없음" 글자 금지).
- 악보 종류 표시(PDF/외부/없음)는 카드에서 **삭제**한다(`meta.scoreKind`를 쓰지 않는다).
- 글자 크기는 15, 12px 두 가지만 쓴다. 10~11px 금지.

## 3. 테스트
- 같은 곡 id는 항상 같은 색 계열 클래스. 세 가지 색이 모두 나오는 id 예시를 만든다.
- `hasNewTrack`일 때만 점이 있고 `aria-label="새 음원"`.
- `audioCount > 0`일 때만 음표+숫자 줄, 0이면 그 줄이 없다.
- 고정 높이 클래스 없음, `PieceGalleryCard`가 `scoreKind`를 쓰지 않는다.
- 기존 `StudioTab` 갤러리/리스트 전환 테스트는 그대로 통과.

## 4. 보고
`npx tsc -b --noEmit`, `npx oxlint`, `npx vitest run --testTimeout=60000`의 마지막 줄을 그대로 붙인다. 안 돌린 건 "미실행". `docs/CHANGELOG.md` 오늘 날짜 항목에 한두 줄. git commit 하지 않는다. 보고 후 멈춘다.
