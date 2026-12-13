# 25. 현장 출석·투표 엣지 보강 및 다크 모드 전 화면 보정 개발 계획서 (Plan 25)

> **작성일**: 2026-12-13  
> **기준 브랜치 / 커밋**: `main` @ `3cf8002`  
> **범위**: 순수 프론트엔드 (DB 마이그레이션·운영 SQL 변경 0건, 신규 npm 패키지 0건)  
> **참고 문서**: [AGENTS.md](../../AGENTS.md) · [반복 실수 금지](../../.agents/rules/recurring-mistakes.md) · [명세 작성 절차](../agent/SPEC_WRITING.md) · [인수인계](../agent/HANDOFF.md) · [v3 이후 메모](./19_post_v3_memo.md)

---

## 0. 무엇을 왜 바꾸는가 (한 줄 요약 & 데이터 경로)

현장 출석·투표에서 오작동을 일으킬 수 있는 3가지 엣지 버그(벽면 마스터 QR 일정 선택, GPS 반경 경계 오차, 병합 계정 투표 조회·취소)를 막고, 다크 모드에서 밝은 파스텔 배경이나 저대비로 깨지는 토큰·화면을 전수 점검해 보정한다.

### 데이터·화면 경로
1. **벽면 QR 일정 선택 (T1)**: `QRScannerModal` 스캔 → `sheetsService.getSchedulesForMember(profile.memberId)` → `findActiveScheduleForMasterQR(schedules, now)` → `getCheckInWindowState` / `getKSTDateString` → `executeCheckIn(targetSchedule, 'QR_WEB_CAM')`
2. **GPS 경계 오차 보정 (T2)**: `acquirePosition()` → `{ latitude, longitude, accuracyMeters }` → `isWithinRadius(lat, lon, targetLat, targetLon, radiusMeters, accuracyMeters)` → `computeEffectiveRadius(radiusMeters, accuracyMeters)` → `QRScannerModal` 통과/거절(`OUT_OF_RANGE`)
3. **병합 계정 투표 정합성 (T3)**: `App.tsx` (`members` + `getRSVPVotes`) → `resolveMergedMemberIds` + `findMyVote` → `RSVPModal(currentVote)` → 취소 시 `cancelRSVP(schedule.id, currentVote.memberId)` / 수정 제출 시 별칭 투표 정리 후 `submitRSVP(대표 memberId)`
4. **다크 모드 전 화면 보정 (T4~T5)**: `App.tsx` (`data-theme="dark"`) → `src/index.css` 다크 토큰 오버라이드 + `src/styles/v3/*.css`·모달 인라인 hex 제거 → `cssVariables.test.ts` 자동 가드 + `390×844` 실브라우저 전 화면 캡처 검증

---

## 1. 기존 코드 계약 표 (이번 세션에서 직접 열어 확인)

| 이름 | 정의 위치 (`파일:행`) | 매개변수 / 반환 | 빠뜨리면 생기는 일 | 비고 |
|---|---|---|---|---|
| `findActiveScheduleForMasterQR` | `src/utils/qr.ts:37-58` | `(schedules: Schedule[], referenceDate?: Date) => Schedule \| null` | 현재 기기 로컬 시간대 사용, `isArchived`/`isCancelled` 미제외, 정렬·출석 창 무시, 과거 `schedules[0]` 반환 | `getKSTDateString` + `getCheckInWindowState` 재사용으로 교체 |
| `getCheckInWindowState` | `src/utils/timeWindow.ts:44-100` | `(schedule: Schedule, currentDate?: Date, optionsOrBypass?) => CheckInWindowState` (`isOpen`, `status`) | 직접 시간 계산을 중복 작성하면 자정 넘김·오픈 60분 전 기준이 어긋남 | **단일 원천 재사용** |
| `getKSTDateString` | `src/utils/date.ts` | `(date?: Date) => string` (`YYYY-MM-DD`, KST) | `getFullYear()` 등 로컬 시계 사용 시 해외/UTC 환경에서 날짜 1일 오차 | **단일 원천 재사용** |
| `acquirePosition` | `src/utils/geoPosition.ts:71-107` | `(geo?) => Promise<AcquiredPosition>` (`latitude`, `longitude`, `accuracyMeters?`, `usedFallback`) | 이미 고정밀→저정밀 폴백 및 오류 분류 구현 완료 | 중복 구현 금지, 반환값 `accuracyMeters` 활용 |
| `isWithinRadius` | `src/utils/geo.ts:26-35` | `(userLat, userLon, targetLat, targetLon, radiusMeters) => boolean` | `accuracyMeters` 미반영으로 실내 GPS 오차 시 105m/100m 경계에서 거절 | 선택적 6번째 인자 `accuracyMeters?` 추가(하위 호환) |
| `buildFailureView` | `src/utils/checkinMessages.ts:73-103` | `(kind, detail, ctx?: FailureViewContext) => FailureView` | `OUT_OF_RANGE`는 이미 `accuracyMeters`를 `formatAccuracySuffix`로 표시 중 | 기존 문구 계약 유지 |
| `findMyVote` | `src/utils/myVote.ts:9-14` | `(votes: readonly T[], aliasIds: ReadonlySet<string>) => T \| undefined` | `App.tsx:649`가 직접 `v.memberId === profile.memberId`만 비교해 별칭 투표 누락 | `App.tsx`에서 `resolveMergedMemberIds`와 함께 재사용 |
| `resolveMergedMemberIds` | `src/utils/attendanceStats.ts` | `(memberId: string, allMembers: Member[]) => Set<string>` | 별칭 ID 집합 누락 시 `HomeTab`과 `RSVPModal`의 내 투표 판정이 불일치 | **단일 원천 재사용** |
| `sheetsService.cancelRSVP` | `src/services/sheets.ts:1179-1195` | `(scheduleId: string, memberId: string) => Promise<boolean>` | `RSVPModal.tsx:36`이 `profile.memberId`만 넘겨 별칭 ID 투표를 못 지움 | `currentVote.memberId` 전달 |
| `sheetsService.submitRSVP` | `src/services/sheets.ts:1092-1126` | `(vote: RSVPVote, options?: { isAdmin?: boolean }) => Promise<RSVPVote>` | 별칭 투표가 남은 채 대표 ID로 저장하면 동일 일정에 2건 공존 위험 | 수정 제출 시 별칭 ID와 다르면 기존 별칭 투표 선취소 |
| `html[data-theme='dark'], .app-shell[data-theme='dark']` | `src/index.css:272-305` | CSS 변수 오버라이드 블록 | `--status-*-light`, `--brand-purple-*`, `--part-*-bg`, `--brand-primary-light` 미정의로 다크 모드에서 흰/파스텔 박스 노출 | R21(순증 ≤ 40줄) 준수하며 추가 |
| `cssVariables.test.ts` | `src/styles/cssVariables.test.ts:186-223` | 다크 모드 필수 토큰 존재 검증 + 컴포넌트 신규 raw hex 차단 | 다크 토큰 누락 재발 방지 | 상태/브랜드 라이트 토큰을 다크 검증 목록에 추가 |

### 데이터 형식 확인
- `Schedule.date`: `'YYYY-MM-DD'` (KST 날짜 문자열), `Schedule.startTime` / `endTime`: `'HH:mm'` (24시간 KST).
- `AcquiredPosition.accuracyMeters`: 반올림된 양의 정수(미터) 또는 `undefined` (`geoPosition.ts:79-82`).
- `RSVPVote.memberId`: 투표 당시 기록된 `memberId` 문자열 (병합 전 별칭 ID일 수 있음).

---

## 2. Phase 1 — 현장 출석·투표 엣지 버그 정리 (T1 ~ T3)

### T1. 벽면 마스터 QR 일정 자동 선택 보강
- **원인**: `findActiveScheduleForMasterQR` (`src/utils/qr.ts:37-58`)가 기기 로컬 시계(`getFullYear()` 등)를 쓰고, `isArchived`/`isCancelled` 일정을 거르지 않으며, 당일 복수 일정 시 정렬·출석 창(`getCheckInWindowState`) 확인 없이 첫 일정을 반환하고, 오늘 이후 일정이 없을 때 과거 일정(`schedules[0]`)까지 반환한다.
- **할 일**:
  - `src/utils/qr.ts`의 `findActiveScheduleForMasterQR(schedules, referenceDate = new Date())`를 다음 우선순위로 개편한다.
    1. **활성 필터**: `!s.isArchived && !s.isCancelled`만 후보로 남긴다. 후보가 없으면 `null`.
    2. **1순위 — 현재 출석 창 열림 (`WINDOW_OPEN`)**: `getCheckInWindowState(s, referenceDate).isOpen === true`인 일정들 중, `parseScheduleKST(s.date, s.startTime)`가 `referenceDate`에 가장 가까운 일정(동률이면 `startTime` 오름차순)을 반환한다.
    3. **2순위 — 오늘(KST) 미종료 일정**: `s.date === getKSTDateString(referenceDate)`이고 `status !== 'WINDOW_CLOSED'`인 일정 중 `startTime`이 가장 이른 일정을 반환한다.
    4. **3순위 — 오늘(KST) 이미 종료된 일정**: 오늘 활성 일정 중 `endTime`이 가장 늦은 일정을 반환한다.
    5. **4순위 — 오늘 이후 다가오는 일정**: `s.date > todayStr`인 일정 중 `(date, startTime)` 오름차순 첫 번째를 반환한다. 과거 일정만 남았으면 **`null`**을 반환한다(과거 일정 오체크인 방지).
  - `QRScannerModal.tsx:248`의 호출 시그니처는 변경하지 않는다.
- **하지 말 것**: 시간 창(시작 60분 전~종료) 계산을 `qr.ts`에 복제하지 않는다. 반드시 `getCheckInWindowState`와 `parseScheduleKST`, `getKSTDateString`을 호출한다.
- **경계 예시 (입력 → 기대 결과)**:
  1. **같은 날 오전·저녁 2개 일정**: `[오전 14:00~16:00, 저녁 19:30~21:30]`, 시각 `19:00 KST` → 저녁 일정 출석 창이 열려 있으므로 `저녁 19:30` 선택(기존은 오전 일정 오선택).
  2. **취소·보관된 당일 일정 포함**: `[취소된 오늘 19:30, 보관된 오늘 19:30, 정상 오늘 20:00]` → 정상 `20:00` 선택.
  3. **UTC 자정 경계 (KST와 날짜가 다른 시각)**: `2026-10-16T16:00:00Z` (= `2026-10-17 01:00 KST`) → KST 날짜 `2026-10-17` 기준으로 매칭.
  4. **과거 일정만 존재**: `[2026-10-01]`, 기준 `2026-10-16` → `null` 반환(과거 일정에 체크인되지 않음).
- **끝에서 끝까지 손계산**:
  - `referenceDate = new Date('2026-10-16T10:00:00Z')` (= `2026-10-16 19:00 KST`).
  - 후보: `A(14:00~16:00, WINDOW_CLOSED)`, `B(19:30~21:30, isCancelled: true)`, `C(19:30~21:30, WINDOW_OPEN)`.
  - 활성 필터 → `[A, C]`. 1순위 `WINDOW_OPEN` → `[C]` → `C` 반환 → `QRScannerModal`이 `C`로 체크인 실행.
- **커밋 단위**: `fix(qr): select active KST schedule with open check-in window for master wall QR (T1)`

### T2. GPS 반경 경계 오차 완화 (실내 오차 허용 상한 도입)
- **원인**: `acquirePosition` (`src/utils/geoPosition.ts`)은 이미 고정밀→저정밀 폴백과 `accuracyMeters` 측정을 수행하지만, `isWithinRadius` (`src/utils/geo.ts:26-35`)는 `distance <= radiusMeters`만 검사해 연습실 실내에서 GPS 오차로 `105m`(반경 `100m`, 오차 `±25m`)가 찍히면 출석이 거절된다.
- **할 일**:
  - `src/utils/geo.ts`에 상수와 순수 함수를 추가한다.
    - `export const MAX_ACCURACY_BUFFER_METERS = 35;` (저정밀 기지국 ±500m 오차로 원거리 출석이 악용되는 것을 막는 상한)
    - `export const ACCURACY_BUFFER_RATIO = 0.5;` (측정 오차의 절반만 보수적으로 반영)
    - `export function computeEffectiveRadius(radiusMeters: number, accuracyMeters?: number): number`:
      - `accuracyMeters`가 유한 양수가 아니면 `radiusMeters` 반환.
      - 유한 양수이면 `radiusMeters + Math.min(Math.round(accuracyMeters * ACCURACY_BUFFER_RATIO), MAX_ACCURACY_BUFFER_METERS)` 반환.
    - `isWithinRadius(userLat, userLon, targetLat, targetLon, radiusMeters, accuracyMeters?)`:
      - `distance <= computeEffectiveRadius(radiusMeters, accuracyMeters)`.
  - `src/components/QRScannerModal.tsx:146`에서 `isWithinRadius(lat, lon, targetLat, targetLon, radiusMeters, accuracyMeters)`로 `accuracyMeters`를 전달한다.
  - `src/utils/checkinMessages.ts`의 기존 `OUT_OF_RANGE` 문구(`연습실 밖에서는 출석할 수 없어요`, `측정 오차 약 ±Nm`)는 그대로 유지해 기존 테스트(`checkinMessages.test.ts`, `QRScannerModal.test.tsx`) 호환성을 100% 지킨다.
- **경계 예시 (입력 → 기대 결과)**:
  1. **실내 경계 통과**: 반경 `100m`, 측정 거리 `108m`, 오차 `±24m` → 보정 `+12m`, 유효 반경 `112m` → **통과 (`true`)**.
  2. **악용 방지 상한**: 반경 `100m`, 측정 거리 `200m`, 오차 `±500m` → 보정은 상한 `35m`로 제한, 유효 반경 `135m` → **거절 (`false`)**.
  3. **오차 미제공 하위 호환**: 반경 `100m`, 측정 거리 `101m`, `accuracyMeters: undefined` → 유효 반경 `100m` → **거절 (`false`)**.
- **끝에서 끝까지 손계산**:
  - `radiusMeters = 100`, `accuracyMeters = 30`, `distance = 110`: `buffer = min(round(30 * 0.5), 35) = 15`, `effectiveRadius = 115`, `110 <= 115` → `true` → 출석 성공.
  - 같은 조건에서 `distance = 140`, `accuracyMeters = 200`: `buffer = min(100, 35) = 35`, `effectiveRadius = 135`, `140 <= 135` → `false` → `OUT_OF_RANGE`.
- **커밋 단위**: `fix(geo): apply capped GPS accuracy buffer to radius verification (T2)`

### T3. 병합(별칭) 계정 투표 조회·수정·취소 정합성 보정
- **원인**:
  - `src/App.tsx:649`가 `RSVPModal`에 `currentVote`를 넘길 때 `v.memberId === profile.memberId`만 비교한다. `HomeTab`은 `resolveMergedMemberIds` + `findMyVote`로 별칭 ID 투표를 찾으므로, 홈에서는 "투표 변경"이 뜨지만 모달을 열면 투표가 비어 보이고 취소 버튼도 사라진다.
  - `src/components/RSVPModal.tsx:36`은 취소 시 `profile.memberId`만 넘겨 별칭 ID(`currentVote.memberId`)로 저장된 투표를 지우지 못한다.
  - 별칭 ID 투표가 남아 있는 상태에서 대표 ID로 수정 제출하면 동일 일정에 2건이 공존해 `findMyVote`가 오래된 별칭 투표를 우선 반환할 수 있다.
- **할 일**:
  - `src/App.tsx:645-656`: `members`로부터 `resolveMergedMemberIds(profile.memberId, members)`를 구하고 `findMyVote(sheetsService.getRSVPVotes(targetRsvpSchedule.id), aliasIds)`를 `RSVPModal`의 `currentVote`로 전달한다.
  - `src/components/RSVPModal.tsx:29-67`:
    - `handleCancelVote`: `await sheetsService.cancelRSVP(schedule.id, currentVote.memberId)`로 실제 투표 소유 ID를 취소한다.
    - `handleSubmit`: `if (currentVote && currentVote.memberId !== profile.memberId)`이면 먼저 `await sheetsService.cancelRSVP(schedule.id, currentVote.memberId)`로 기존 별칭 투표를 정리한 뒤, 대표 `profile.memberId`로 `submitRSVP(vote)`를 호출한다. (새 투표 `id`는 별칭 교차 시 신규 `vote_${Date.now()}` 발급, 동일 `memberId` 수정 시 `currentVote.id` 유지.)
- **경계 예시 (입력 → 기대 결과)**:
  1. **별칭 ID로만 투표한 단원이 모달 열기**: `mem_old`가 `mem_canon`에 병합됨, `rsvpVotes`에 `{ scheduleId: 's1', memberId: 'mem_old', status: 'ABSENT', reason: '출장' }` 존재 → `App.tsx`가 `currentVote`로 해당 투표를 전달 → `RSVPModal`에 `불참합니다` + `'출장'` + `투표 취소` 버튼 표시.
  2. **별칭 투표 취소**: 위 상태에서 `투표 취소` 클릭 → `cancelRSVP('s1', 'mem_old')` 호출 → 별칭 투표 삭제.
  3. **별칭 투표를 참석으로 변경 제출**: 위 상태에서 `참석합니다` 제출 → `cancelRSVP('s1', 'mem_old')` 후 `submitRSVP({ ..., memberId: 'mem_canon', status: 'ATTEND' })` 호출 → 중복 없이 대표 ID 투표 1건만 남음.
  4. **일반(비병합) 단원 투표 수정**: `currentVote.memberId === profile.memberId` → `cancelRSVP` 미호출, 기존과 동일하게 `submitRSVP` 1회만 호출.
- **커밋 단위**: `fix(rsvp): resolve merged alias votes in RSVPModal view, edit, and cancel (T3)`

---

## 3. Phase 2 — 다크 모드 전 화면 점검 및 보정 (T4 ~ T5)

### T4. 다크 모드 누락 디자인 토큰 보완 및 하드코딩 라이트 색상 제거
- **원인 (코드 전수 검사 확인)**:
  1. `src/index.css:272-305`의 `html[data-theme='dark'], .app-shell[data-theme='dark']` 블록에 `--status-success-light`, `--status-warning-light`, `--status-danger-light`, `--status-info-light`, `--brand-purple-soft`, `--brand-purple-tint`, `--brand-primary-light`, `--part-*-bg` (6종), `--shadow-sm/card/elevated`가 빠져 있어, 다크 모드에서도 라이트 모드용 밝은 `#ecfdf5`/`#fffbeb`/`#fff1f2`/`#F4F3FF`/`#F6F5FB` 배경이 그대로 렌더링된다.
     - 영향 파일(직접 확인): `src/styles/v3/checkin.css:360,559,568`, `src/styles/v3/profile.css:390,1135,1405`, `src/styles/v3/reactions.css:273`, `src/components/home/HomeActiveScheduleCard.tsx:65`, `src/components/ScheduleDetailBody.tsx:74`, `src/components/profile/ProfileStickersPreviewCard.tsx:76`, `src/components/admin/AdminPracticeTab.tsx:89`, `src/components/admin/AdminStatsTab.tsx:82,295`, `src/components/admin/practice/FailedJobsList.tsx:28`.
  2. `src/styles/v3/studio.css:359,411-413`: `.studio-piece-order`에 `#8b5cf6`, `.studio-badge.badge-new`에 `#fef3c7`/`#b45309`/`#f59e0b` 하드코딩.
  3. `src/components/RSVPModal.tsx:86-96,180-220`: 에러 배너에 `#fef2f2`/`#fecaca`/`#dc2626`, 취소 버튼에 `#fff`/`#ff4d4f` 인라인 hex 하드코딩.
- **할 일**:
  - `src/index.css:272-305` 다크 모드 블록에 누락된 상태/브랜드/파트 배경 토큰 오버라이드 추가 (**순증 ≤ 30줄**, R21 40줄 제한 준수):
    - `--status-success-light: rgba(5, 150, 105, 0.16);`
    - `--status-warning-light: rgba(217, 119, 6, 0.18);`
    - `--status-danger-light: rgba(225, 29, 72, 0.18);`
    - `--status-info-light: rgba(92, 83, 219, 0.18);`
    - `--brand-primary-light: rgba(155, 148, 224, 0.16);`
    - `--brand-purple-soft: rgba(155, 148, 224, 0.12);`
    - `--brand-purple-tint: rgba(155, 148, 224, 0.22);`
    - `--part-soprano-bg` ~ `--part-guest-bg` 6종 다크 반투명 틴트
    - `--shadow-sm`, `--shadow-card`, `--shadow-elevated` 다크 대응 그림자
  - `src/styles/v3/studio.css:359,410-414`의 하드코딩 hex 4건을 `var(--brand-lavender)`, `var(--status-warning-light)`, `var(--brand-apricot-text)`, `var(--brand-apricot)`으로 교체.
  - `src/components/RSVPModal.tsx`의 인라인 hex(`#fef2f2`, `#fecaca`, `#dc2626`, `#fff`, `#ff4d4f`)를 `var(--status-danger-light)`, `var(--status-danger)`, `var(--bg-card)`로 교체하고 `src/styles/hexColorAllowlist.json`에서 제거된 항목 정리.
  - `src/styles/cssVariables.test.ts:186-223`에 위 상태·브랜드·파트 다크 모드 토큰 존재 검증을 추가해 누락 재발을 차단.
- **커밋 단위**: `fix(theme): define missing dark mode surface/status/part tokens and clean studio/RSVP hexes (T4)`

### T5. 실브라우저 `390×844` 다크 모드 전 화면 감사 및 잔여 깨짐 보정
- **할 일**:
  - `npm run build` 후 헤드리스 Chrome `390×844` 다크 모드(`data-theme="dark"`)로 아래 주요 단원 화면을 전부 캡처·검사하고, `document.documentElement.scrollWidth === 390` 및 시각 대비·배경 누수 여부를 확인한다.
    1. 홈 B안 (`HomeTab`: 월간 달력, 오늘/다음 일정 카드, 다가오는 일정)
    2. 일정 상세 시트 + 댓글/반응 (`ScheduleDetailSheet`)
    3. 사전 투표 모달 (`RSVPModal`, 에러 배너·불참 사유 포함)
    4. 출석 인증 화면 (`QRScannerModal`: PIN 탭, 위치 상태 줄, 실패 화면)
    5. 새 소식 시트 (`NewsSheet`)
    6. 연습실 목록 · 곡 상세 · 악보 뷰어 · 모음곡 피커 (`StudioTab`, `PieceDetail`, `ScoreViewer`, `ScoreSuitePicker`)
    7. 내 활동 · 열정 온도 · 스티커 · 출석 기록 · 레벨 계보 (`ProfileTab` 및 시트 4종)
    8. 기기 연동 모달 (`BindingModal`) / 관리자 PIN 모달 (`AdminPinModal`)
  - 스크린샷 검수 중 발견되는 추가 다크 모드 깨짐(밝은 배경 잔존, 저대비 텍스트, 테두리 실종 등)을 `src/styles/v3/*.css` 및 해당 컴포넌트에서 보정한다.
- **미확인 항목**: 관리자 하위 탭(`AdminCalendarView`, `AdminMatrixGrid`, `LocationPickerMap` 등)은 `hexColorAllowlist.json`에 레거시 인라인 색상이 다수 남아 있으므로, 이번 T5에서는 **단원 주요 화면 8종 전체 + 관리자 진입/공통 셸**을 1차 완료 범위로 삼고, 관리자 내부 레거시 모달 전면 다크 리팩터링이 필요하면 별도 후속 티켓으로 분리한다.
- **커밋 단위**: `fix(theme): polish dark mode contrast and surfaces across member screens (T5)`

---

## 4. 전체 파일 변경 예상 (400줄 및 R21 규율 점검)

| 구분 | 파일 경로 | 티켓 | 예상 변경 |
|---|---|---|---|
| 수정 | `src/utils/qr.ts` | T1 | `findActiveScheduleForMasterQR` KST·활성·오픈 창 우선 로직 (~30줄) |
| 수정 | `src/utils/qr.test.ts` | T1 | 경계 테스트 4건 추가 |
| 수정 | `src/utils/geo.ts` | T2 | `MAX_ACCURACY_BUFFER_METERS`, `computeEffectiveRadius`, `isWithinRadius` 선택 인자 (~20줄) |
| 수정 | `src/utils/geo.test.ts` | T2 | 경계 테스트 3건 추가 |
| 수정 | `src/components/QRScannerModal.tsx` | T2 | `isWithinRadius(..., accuracyMeters)` 1줄 전달 |
| 수정 | `src/App.tsx` | T3 | `RSVPModal` `currentVote`를 `resolveMergedMemberIds` + `findMyVote`로 변경 |
| 수정 | `src/components/RSVPModal.tsx` | T3, T4 | 별칭 투표 취소·교체 제출 + 인라인 hex 제거 |
| 수정 | `src/components/RSVPModal.test.tsx` | T3 | 별칭 투표 표시·취소·수정 테스트 추가 |
| 수정 | `src/index.css` | T4 | 다크 모드 토큰 오버라이드 추가 (**순증 ≤ 30줄**, R21 ≤ 40줄 준수) |
| 수정 | `src/styles/v3/studio.css` | T4 | 하드코딩 hex 4건 → CSS 변수 |
| 수정 | `src/styles/hexColorAllowlist.json` | T4, T5 | 제거된 인라인 hex 정리 |
| 수정 | `src/styles/cssVariables.test.ts` | T4 | 다크 모드 상태·브랜드·파트 토큰 검증 추가 |
| 수정 | `src/styles/v3/*.css` (필요 시) | T5 | 실브라우저 캡처에서 발견된 다크 모드 보정 |

---

## 5. 검증 계획 및 멈출 조건

### 필수 결정론적 검증
1. **Green Bar**: `npm run typecheck && npm run lint && npm test && npm run build`
2. **CI 반복 실수 가드**: `BASE_REF=origin/main ./scripts/ci/guards.sh` (R9, R20, **R21 `index.css` 순증 ≤ 40줄**, 규칙 11 통과)
3. **실브라우저 `390×844` 다크·라이트 검증**: 위 T5의 8개 단원 화면 스크린샷 육안 검수 + 모든 화면 `document.documentElement.scrollWidth === 390` 기록.

### 멈출 조건
- `src/index.css` 순증이 40줄을 넘어야 해결되는 구조라면 `src/index.css`에 더 쌓지 않고 별도 `src/styles/v3/darkTokens.css` 분리 여부를 먼저 검토한다.
- T3 별칭 투표 취소 시 서버 RPC(`fn_cancel_rsvp`)가 `memberId` 외 다른 조건(예: 별칭 ID 거부)으로 실패하는 계약이 확인되면 DB 수정 전 멈추고 보고한다.
- `as any`, `: any`, `@ts-ignore`, `eslint-disable`, 빈 `catch`를 써야 하는 상황이 나오면 설계를 재검토한다.

---

## 6. 작성 전 점검표 (`docs/agent/SPEC_WRITING.md`)

- [x] 지목한 모든 기존 함수·파일·CSS 블록에 `파일:행`이 있고, 이번 세션에서 직접 열어 확인했다.
- [x] `Schedule.date/startTime`, `AcquiredPosition.accuracyMeters`, `RSVPVote.memberId`의 실제 데이터 형식을 코드에서 확인했다.
- [x] 이미 구현된 `geoPosition.ts`의 고정밀→저정밀 폴백·오류 분류는 중복 구현하지 않고 기존 계약을 재사용하도록 범위에서 제외했다.
- [x] T1~T3 규칙마다 경계 예시 3~4건과 끝에서 끝까지 손계산을 작성했다.
- [x] 시간 창(`getCheckInWindowState`), KST 날짜(`getKSTDateString`), 별칭 투표(`resolveMergedMemberIds` + `findMyVote`) 모두 단일 원천 함수를 재사용한다.
- [x] R21(`src/index.css` 순증 ≤ 40줄)과 `cssVariables.test.ts` 자동 가드 확장까지 계획에 반영했다.
