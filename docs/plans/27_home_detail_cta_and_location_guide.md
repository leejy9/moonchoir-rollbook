# 27. 단원 일정 상세 출석·투표 버튼 및 장소 안내 개발 지시서 (묶음 A)

> 작성: 기획/디자인 에이전트, 2026-12-18. 기준 코드: `origin/main` @ `6a3a82c`.
> **독립 감사(`spec-audit`) 반영판**: 지적 11건(치명 2 · 높음 4 · 중간 4 · 낮음 1) 전수 반영 완료(§7).
> 관련 문서: [AGENTS.md](../../AGENTS.md) · [반복 실수 금지](../../.agents/rules/recurring-mistakes.md) · [명세 작성 절차](../agent/SPEC_WRITING.md) · [20. 홈 B안 지시서](20_home_b_implementation_guide.md)
> 브랜치: `main`에서 `feat/schedule-detail-cta-and-location` 생성 후 진행. **DB 변경 없음(운영 DB·마이그레이션 파일 수정 금지).**

---

## 0. 시작 전 필수 점검 & 절대 금지 사항 (Do Not Touch)

1. 구현을 시작하기 전에 반드시 `.agents/rules/recurring-mistakes.md` 17개 항을 읽고 `/spec-check`로 §2 계약 표를 현재 코드에 대 본다. 어긋나는 이름·줄·매개변수가 있으면 시작하지 말고 보고한다.
2. **같은 판정을 새로 만들지 않는다**:
   - 출석/투표 버튼 상태 판정은 반드시 [`deriveTodayCta`](../../src/utils/todayCta.ts)만 사용한다. `ScheduleDetailBody` 안에서 `getCheckInWindowState`나 `reconcileSingleMemberAttendance`를 직접 조합해 별도 `if/else`를 만들지 않는다(CI 가드 위반).
   - CTA 버튼·배지 렌더링 마크업은 공유 컴포넌트 `ScheduleActionCta`로 1곳에 모아 `HomeActiveScheduleCard`와 `ScheduleDetailBody`가 함께 재사용한다.
   - 장소 프리셋 매칭 규칙은 `src/utils/kakaoMaps.ts` 내부의 단일 헬퍼로 통합해 `findScheduleAddress`와 `resolveScheduleLocationNotes`가 공유한다.
3. **CSS 규칙**: 새 스타일은 `src/styles/v3/home.css`에 추가하며 `src/index.css`에 정의된 변수(`--bg-subtle`, `--text-main`, `--text-sub`, `--text-muted`, `--border-subtle`, `--brand-primary`, `--brand-lavender-text`, `--status-warning`, `--status-warning-light`, `--status-danger`, `--status-danger-light`, `--radius-md` 등)만 사용한다. hex 직접 작성 금지, `--color-*` 금지, `src/index.css`에 스타일 누적 금지. `ScheduleDetailBody.tsx`에서 `../styles/v3/home.css`를 직접 import한다(단독 렌더/타 탭 경유 시 스타일 누락 방지).
4. **터치 타깃 & 한글 줄바꿈**: 모든 버튼/링크 터치 높이 최소 `44px` 이상. 안내 문구는 `word-break: keep-all`. 이모지 금지(기존 `src/components/Icons.tsx`의 SVG 아이콘만 사용).
5. **파일 크기 & 금지 패턴**: 새 파일 400줄 이하. `: any`, `as any`, `@ts-ignore`, `@ts-expect-error`, 빈 `catch`, `it.skip`/`it.only`, `package.json` 수정 금지.
6. **배포/머지 금지**: `npm run deploy`, PR 머지 금지.

---

## 1. 바뀌는 것 한 줄 & 데이터 경로

- **바뀌는 것 한 줄**:
  1. 단원이 홈 달력이나 다가오는 일정에서 **일정 상세 시트(`ScheduleDetailSheet`)**를 열었을 때도, 공지사항 바로 아래에서 홈 카드와 동일한 **출석 체크(QR/PIN) 또는 참석 투표 버튼**을 바로 누를 수 있게 한다.
  2. 관리자가 장소 프리셋에 등록한 **상세 주소(`detailAddress`)**와 **찾아오는 길(`entranceNote`)**을 일정 상세 시트의 장소 영역 아래에 표시한다.
- **현장 문제 & 데이터 사실**:
  - 단원이 홈 슬라이드 카드를 지난 일정으로 넘겨둔 상태에서 달력의 오늘 날짜를 탭하면 `ScheduleDetailSheet`가 바로 열린다(`HomeTab.tsx:262-275`). 상세 시트 안에 출석 버튼이 없어 단원이 출석 방법을 찾지 못한 사례가 발생했다.
  - DB `schedules` 테이블과 `fn_get_initial_snapshot()`의 `v_schedules`에는 `detail_address`·`entrance_note` 열이 없으며, 원천 데이터는 `locations.detail_address`, `locations.entrance_note` → `parseRemoteLocations` → `sheetsService.getLocationPresets()`에 있다(로컬 편집 직후 메모리 `schedule` 객체에 값이 있을 때만 우선).
  - 또한 `App.tsx:686-697`이 `ScheduleDetailSheet`에 `sheetsService.getMembers()`(병합 회원 제외)로 조회한 fallback 객체를 넘기고 있어, 구 ID로 바인딩된 병합 회원의 `mergedIntoId`/`memberStatus`가 끊기는 버그가 있으므로 함께 교정한다.

### 데이터 경로 (원천 → 조회 → 계산 → 화면)

| 항목 | 원천 → 조회 → 계산 → 화면 |
|---|---|
| 상세 시트 회원 식별 | `App.tsx:372` `activityModel.currentMember` (병합 체인·실제 `joinedAt`·`memberStatus` 보존) → `ScheduleDetailSheet` → `ScheduleDetailBody` |
| 상세 시트 CTA | `schedules` + `rsvp_votes` + `attendance_logs` → `sheetsService.getRSVPVotes(schedule.id)` & `sheetsService.reconcileAttendance(schedule.id, currentNow)` → `findMyVote(votes, memberAliasIds)` + `reconciled` 매칭(`memberAliasIds.has(r.memberId)`) + `deriveTodayCta` → `ScheduleActionCta` (`ScheduleDetailBody` 공지사항 바로 아래) → `onOpenQRScanner(schedule.id)` / `onOpenRSVP(schedule)` |
| 상세 주소 & 찾아오는 길 | `locations.detail_address`, `locations.entrance_note` → `fn_get_initial_snapshot(v_locations)` → `parseRemoteLocations` → `sheetsService.getLocationPresets()` (+ 로컬 `schedule.detailAddress`/`entranceNote` 우선) → `resolveScheduleLocationNotes(schedule, presets)` → `ScheduleDetailBody` 장소 항목 아래 |

---

## 2. 기존 코드 계약 표 (직접 확인한 `origin/main` @ `6a3a82c`)

| 이름 | 정의 위치 (`파일:행`) | 호출부 (`파일:행`) | 받는 것 → 돌려주는 것 | 빠뜨리면 생기는 일 | 이 티켓에서 |
|---|---|---|---|---|---|
| `ScheduleDetailSheet` | `src/components/ScheduleDetailSheet.tsx:14` | `src/App.tsx:681` | `{ isOpen, date, scheduleId?, schedules, member, onClose }` | `onOpenQRScanner`, `onOpenRSVP`가 없으면 출석/투표 모달을 열 수 없음 | optional props `onOpenQRScanner?: (scheduleId: string) => void`, `onOpenRSVP?: (schedule: Schedule) => void` 추가 후 `ScheduleDetailBody`로 전달 |
| `ScheduleDetailBody` | `src/components/ScheduleDetailBody.tsx:16` | `src/components/ScheduleDetailSheet.tsx:313`, `src/components/mergedScheduleTargets.test.tsx:61` | `{ schedule, member }` | 현재 CTA 버튼·장소 안내 없고, `home.css`를 import하지 않아 단독 렌더 시 스타일 누락 | `import '../styles/v3/home.css'` 추가. optional props `onOpenQRScanner?`, `onOpenRSVP?` 추가. 장소 아래 `detailAddress`/`entranceNote`, 공지사항 아래 `ScheduleActionCta` 배치 |
| `App.tsx` 상세 시트 연결 | `src/App.tsx:680-700` | — | `ScheduleDetailSheet` props + `activityModel.currentMember` (`App.tsx:372`) | `sheetsService.getMembers()`(병합 행 제외) fallback을 쓰면 구 ID 바인딩 병합 회원의 `isRequired`·CTA가 오판정됨! `OPEN`을 중첩 호출하면 닫기 시 시트로 되돌아감 | `member={activityModel.currentMember}` 전달. `onOpenQRScanner={(scheduleId) => navigate({ type: 'REPLACE_OVERLAY', overlay: { kind: 'qr', scheduleId } })}`, `onOpenRSVP={(sch) => navigate({ type: 'REPLACE_OVERLAY', overlay: { kind: 'rsvp', scheduleId: sch.id } })}` 전달 |
| `route.ts` / `useHashRoute.ts` | `src/utils/route.ts:71-102, 142-162`<br>`src/hooks/useHashRoute.ts:60-64, 98-103` | `src/App.tsx` | `REPLACE_OVERLAY`는 `{ mcOverlay: true }`를 유지해 1회 `CLOSE`로 직전 화면 복귀 | `NewsSheet`가 `studio`/`profile` 탭에서 `scheduleSheet`를 연 뒤 `REPLACE_OVERLAY`로 `qr`/`rsvp` 전환 시 `formatRoute`는 `#/studio?qr=1&sid=...`를 쓰지만 `parseRoute`는 `home` 외 탭의 `qr`/`rsvp`를 파싱하지 못함 | `parseRoute` (`route.ts:71-102`)가 `member` 영역의 모든 탭(`home`/`studio`/`profile`)에서 `qr`/`rsvp` 쿼리 파라미터를 파싱하도록 함께 보강(또는 `qr`/`rsvp` 전환 시 `tab: 'home'` 이동이 아닌 현재 탭 유지 대칭화) |
| `deriveTodayCta` | `src/utils/todayCta.ts:38` | `src/components/HomeTab.tsx:173` | `TodayCtaInput` (`schedule`, `now`, `isRequired`, `myVote?`, `myReconciled?`, `isOnline: boolean`) → `TodayCtaState` | Node 22(Vitest 기본 `node` 환경)에서 `navigator.onLine`은 `undefined`이므로 단순 `navigator.onLine`을 쓰면 `OFFLINE` 오판정! | 그대로 재사용. `isOnline`은 `HomeTab.tsx:186-188`과 동일하게 `typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true` + `online`/`offline` 이벤트 사용 |
| `findMyVote` | `src/utils/myVote.ts:9-14` | `src/App.tsx:728`, `HomeTab.tsx:177, 221`, `memberRecords.ts:99`, `news.ts:296` | `(votes: RSVPVote[], aliasIds: ReadonlySet<string>) → RSVPVote \| undefined` | 2번째 인자는 배열이 아니라 **`ReadonlySet<string>`**임 | `ScheduleDetailBody.tsx:25`의 `memberAliasIds`(`Set<string>`)를 그대로 전달 |
| `resolveMergedMemberIds` | `src/utils/attendanceStats.ts:208-213` | `ScheduleDetailBody.tsx:25, 48`, `App.tsx:730`, `HomeTab.tsx` 등 | `(memberId: string, allMembers: Member[]) → Set<string>` | 반환값이 **`Set<string>`**이므로 `.includes()`를 부르면 타입 오류 및 런타임 `TypeError` 발생! | `myReconciled` 조회 시 반드시 **`memberAliasIds.has(r.memberId)`** 사용 |
| `isMemberRequiredForSchedule` | `src/utils/attendanceStats.ts:65` | `ScheduleDetailBody.tsx:26, 44` | `(member, date, schedule, aliasIds, allMembers) → boolean` | 필참/자율 참여 구분 오류 | 이미 `ScheduleDetailBody.tsx:26-32`에서 계산된 `isRequired` 그대로 전달 |
| `sheetsService.reconcileAttendance` | `src/services/sheets.ts:2099` | `ScheduleDetailBody.tsx:53` | `(scheduleId: string, now?: Date) → AttendanceReconciliation[]` | 이미 호출 중이므로 중복 호출 금지 | 53행의 `reconciled` 배열에서 내 레코드(`myReconciled`) 추출 |
| `findScheduleAddress` | `src/utils/kakaoMaps.ts:142-151` | `ScheduleDetailBody.tsx:34`, `HomeActiveScheduleCard.tsx:48` | `(schedule, presets) → string \| undefined` | 프리셋 매칭 규칙이 두 함수로 갈라지면 불일치 발생 | 내부 단일 헬퍼 `findMatchingLocationPreset(schedule, presets)` 추출해 `findScheduleAddress`와 새 함수 `resolveScheduleLocationNotes`가 공유 (`isDefault: true` 프리셋으로의 오매칭 절대 금지!) |
| `HomeActiveScheduleCard` CTA 블록 | `src/components/home/HomeActiveScheduleCard.tsx:140-206` | `HomeCardCarousel.tsx` | `cta.isButton` 분기 + 상태 배지 마크업 | 현재 `.my-status-banner.absent`·`.status-indicator-dot.late` 클래스가 CSS 어디에도 정의되지 않음(`src/index.css:665-710` 누락) | 공유 컴포넌트 `src/components/home/ScheduleActionCta.tsx`로 추출해 `HomeActiveScheduleCard`와 `ScheduleDetailBody` 양쪽에서 재사용하고, `home.css`에 모든 상태 배지 스타일(`attended`, `late`, `absent`, `muted`)을 `src/index.css` 토큰으로 정의 |

---

## 3. 데이터 형식 및 제약 사전

| 필드 | 타입 및 출처 | 빈 값 / 경계 규칙 |
|---|---|---|
| `memberAliasIds` | `Set<string>` (`resolveMergedMemberIds` 반환값) | 반드시 `.has(id)` 사용 (`.includes()` 절대 금지) |
| `myReconciled` | `AttendanceReconciliation \| undefined` | `reconciled.find((r) => r.memberId === member.id) ?? reconciled.find((r) => memberAliasIds.has(r.memberId))` (대표 ID 우선, 없으면 병합 이전 ID 매칭) |
| `isOnline` | `boolean` | 초기값 `typeof navigator !== 'undefined' && typeof navigator.onLine === 'boolean' ? navigator.onLine : true` (`window.addEventListener('online' / 'offline')` 동기화) |
| `detailAddress` / `entranceNote` | `string \| undefined` | `locations` 프리셋(`sheetsService.getLocationPresets()`)이 서버 원천. 로컬 `schedule.detailAddress?.trim()`이 비어 있거나 공백(`'   '`)이면 일치하는 프리셋의 `detailAddress?.trim()`으로 fallback (`entranceNote` 동일). 일치하는 프리셋이 없을 때 `isDefault: true` 프리셋으로 억지 매칭 금지! |

---

## 4. 상세 규칙 및 경계 예시

### R1. 일정 상세 시트 내 출석·투표 CTA (`ScheduleActionCta.tsx`)
1. **공유 컴포넌트 추출**: `src/components/home/ScheduleActionCta.tsx`를 신설해 `HomeActiveScheduleCard.tsx:140-206`의 CTA 렌더링을 옮기고, `HomeActiveScheduleCard`와 `ScheduleDetailBody` 양쪽에서 동일하게 호출한다.
   - Props: `{ schedule: Schedule; cta: TodayCtaState; onOpenQRScanner?: (scheduleId: string) => void; onOpenRSVP?: (schedule: Schedule) => void }`
   - 콜백 호출은 `onOpenQRScanner?.(schedule.id)` / `onOpenRSVP?.(schedule)`로 안전하게 처리한다(콜백 미전달 테스트 환경에서 클릭 시 no-op, 크래시 없음).
2. **배치 위치 (`ScheduleDetailBody.tsx`)**:
   - **공지사항(`schedule.description`) 바로 아래**, `HomeRsvpTallySection` 바로 위에 렌더링한다.
   - 공지사항이 없는 일정이면 시간·장소 정보 블록(`schedule-info-grid`) 바로 아래에 렌더링한다.
3. **상태 배지 CSS 완성 (`src/styles/v3/home.css`)**:
   - `ATTENDED` / `MANUAL_OK`: 성공 톤 (`--status-success`, `--status-success-light`)
   - `LATE`: 경고 톤 (`--status-warning`, `--status-warning-light`)
   - `MANUAL_ABSENT` / `CLOSED_ABSENT`: 오류 톤 (`--status-danger`, `--status-danger-light`)
   - `CANCELLED` / `EXCUSED` / `CLOSED_EXEMPT`: 흐린 중립 톤 (`--text-muted`, `--bg-subtle`, `--border-subtle`)
   - 버튼 높이 `min-height: 44px`, 한글 `word-break: keep-all`.
4. **오버레이 전환 (`App.tsx` + `route.ts`)**:
   - `App.tsx:681` `ScheduleDetailSheet`에 `member={activityModel.currentMember}`, `onOpenQRScanner` (`REPLACE_OVERLAY` `kind: 'qr'`), `onOpenRSVP` (`REPLACE_OVERLAY` `kind: 'rsvp'`)를 전달한다.
   - `src/utils/route.ts:71-102` `parseRoute`에서 `member` 영역의 어느 탭(`home`, `studio`, `profile`)에서도 `?qr=1&sid=...` 및 `?rsvp=1&sid=...`를 대칭 파싱하도록 보강한다(`NewsSheet` 경유 진입 시 해시 깨짐 방지).

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| 오늘 일정, 출석 창 열림, 필참, 미출석, 온라인 | 공지사항 아래 `'QR 찍기 / PIN 출석'` 활성 버튼 → 클릭 시 `onOpenQRScanner(schedule.id)` 호출 |
| 오늘 일정, 출석 창 열림, **자율 참여(`isRequired: false`)**, 미출석 | `'자율 참여 출석'` 활성 버튼 표시 |
| 오늘 일정, 출석 창 열림, **이미 출석 완료(`19:15`)** | 버튼 미노출, `'출석 완료 19:15'` 상태 배지 표시 |
| 오늘 일정, **지각 출석(`19:45`)** | 버튼 미노출, `'출석(지각) 19:45'` 경고 톤 배지 표시 |
| 오늘 일정, 출석 창 열림, **오프라인(`navigator.onLine === false`)** | `'인터넷 연결 후 출석할 수 있어요'` `disabled` 버튼 표시 |
| Node 22 테스트 환경(`navigator.onLine === undefined`), 출석 창 열림 | 온라인(`true`)으로 간주해 `'QR 찍기 / PIN 출석'` 활성 버튼 표시 |
| 미래 일정, 미투표 → `'참석 투표하기'` / 기투표(`ATTEND`) → `'투표 수정 · 현재 참석'` | 클릭 시 `onOpenRSVP(schedule)` 호출 |
| 취소 일정(`isCancelled: true`) / 마감 후 사유결석(`EXCUSED`) / 마감 후 결석(`CLOSED_ABSENT`) | 버튼 미노출, 해당 상태 배지(`'취소된 일정'` 등) 표시 |
| **구 ID 바인딩 병합 회원**(`profile.memberId = 'm_old'`, `mergedIntoId = 'm_new'`) | `activityModel.currentMember` + `memberAliasIds.has()`로 필참 여부·출석 상태 정확 판정 |
| 공지사항 없는 오늘 일정 / 콜백(`onOpenQRScanner`) 미전달 | 시간·장소 블록 바로 아래 CTA 표시, 콜백 없이 클릭해도 예외 없음 |

### R2. 장소 상세 주소(`detailAddress`) 및 찾아오는 길(`entranceNote`) 표시
1. **단일 프리셋 매칭 & 순수 헬퍼 (`src/utils/kakaoMaps.ts`)**:
   - 내부 헬퍼 `findMatchingLocationPreset(schedule, presets)`를 작성해 `findScheduleAddress`와 새 함수 **`resolveScheduleLocationNotes(schedule, presets)`**가 공유한다.
   - 매칭 우선순위: ① `schedule.locationId`가 정확히 일치하는 프리셋 → ② 없으면 `schedule.locationName.trim()`이 정확히 일치하는 프리셋 → ③ 일치하는 프리셋이 없으면 `undefined` (**`isDefault: true` 프리셋으로 절대 대체하지 않음**).
   - `resolveScheduleLocationNotes(schedule, presets)` 반환값: `{ detailAddress?: string; entranceNote?: string }`:
     - `detailAddress`: `schedule.detailAddress?.trim() || preset?.detailAddress?.trim() || undefined`
     - `entranceNote`: `schedule.entranceNote?.trim() || preset?.entranceNote?.trim() || undefined`
2. **UI 배치 (`ScheduleDetailBody.tsx`)**:
   - 장소명(`schedule.locationName` + 카카오맵 링크) 아래에 `.schedule-location-details` 블록 표시:
     - `detailAddress` 존재 시: 1줄 보조 텍스트(`13px`, `var(--text-sub)`, `word-break: keep-all`).
     - `entranceNote` 존재 시: 안내 박스(`.schedule-entrance-note`, 배경 `var(--bg-subtle)`, 테두리 `1px solid var(--border-subtle)`, 라벨 `찾아오는 길`, 본문 `white-space: pre-line`, `word-break: keep-all`).
   - 둘 다 `undefined`이면 추가 영역 미렌더링. 한쪽만 있으면 해당 항목만 렌더링.
3. **홈 슬라이드 카드(`HomeActiveScheduleCard.tsx`)는 장소 안내를 추가하지 않는다.**

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| `schedule.detailAddress = '4층'`, `schedule.entranceNote = '정문 엘리베이터'` | 둘 다 정상 표시 |
| `schedule.detailAddress = '   '`(공백), 일치 프리셋에 `detailAddress: '지하 1층'` 존재 | 공백 무시 후 프리셋 `'지하 1층'`으로 fallback 표시 |
| `schedule`에 `detailAddress`/`entranceNote` 없고, 미등록 장소명 `'외부 카페'` + 프리셋에 `isDefault: true` 존재 | 기본 프리셋으로 오매칭하지 않고 `{ detailAddress: undefined, entranceNote: undefined }` 반환 → 미렌더링 |
| `detailAddress`만 있고 `entranceNote`는 없음 (또는 반대) | 존재하는 1개 항목만 깔끔히 렌더링, 빈 박스 없음 |
| `entranceNote`에 개행 포함(`'1번 출구 직진\n우측 지하 계단'`) | `white-space: pre-line`으로 줄바꿈 유지, 390px 가로 넘침 없음 |

---

## 5. 끝에서 끝까지 시나리오 추적

1. 단원(구 ID 바인딩 병합 회원 포함)이 12월 18일 19:10(정기연습 19:30 시작, 20분 전)에 앱을 열었으나 홈 슬라이드 카드가 지난 일정에 머물러 있음.
2. 달력에서 **18일** 탭 → `App.tsx:681`이 `member={activityModel.currentMember}`와 `REPLACE_OVERLAY` 콜백을 담아 `ScheduleDetailSheet`를 염.
3. `ScheduleDetailBody`가 렌더링됨:
   - 장소명(`문콰이어 연습실`, 카카오맵 링크) 아래에 프리셋에서 매칭된 `대경빌딩 4층 대연습실`과 `찾아오는 길` 박스(`건물 정문 엘리베이터 탑승 후 4층`) 표시.
   - 공지사항 아래에 `ScheduleActionCta`가 `deriveTodayCta` 결과(`CHECKIN_OPEN`)로 **`QR 찍기 / PIN 출석`** 버튼 표시.
4. 버튼 탭 → `REPLACE_OVERLAY`로 `QRScannerModal`로 즉시 전환 → 출석 완료 후 닫기 시 홈으로 1회 복귀(시트로 되돌아가지 않음).

---

## 6. 티켓 분할 (구현 순서)

### 티켓 A-1: 장소 헬퍼 통합 + 공유 `ScheduleActionCta` + `ScheduleDetailSheet`/`App.tsx`/`route.ts` 연결
- **새 파일**: `src/components/home/ScheduleActionCta.tsx` (400줄 이하)
- **수정 파일**:
  - `src/utils/kakaoMaps.ts` (`findMatchingLocationPreset`, `resolveScheduleLocationNotes` 추가 및 `findScheduleAddress` 통합)
  - `src/components/home/HomeActiveScheduleCard.tsx` (`ScheduleActionCta` 재사용으로 교체)
  - `src/components/ScheduleDetailBody.tsx` (`home.css` import, `resolveScheduleLocationNotes` 표시, 공지사항 아래 `ScheduleActionCta` 배치, `memberAliasIds.has()` 및 `typeof navigator.onLine === 'boolean'` 적용)
  - `src/components/ScheduleDetailSheet.tsx` (`onOpenQRScanner`, `onOpenRSVP` optional props 전달)
  - `src/App.tsx` (`activityModel.currentMember`, `REPLACE_OVERLAY` 콜백 전달)
  - `src/utils/route.ts` (`parseRoute`가 `studio`/`profile` 탭에서도 `qr`/`rsvp` 쿼리 대칭 파싱)
  - `src/styles/v3/home.css` (장소 안내 + 전체 상태 배지 스타일 정의, `src/index.css` 토큰만 사용)
- **테스트 (수정 전 실패 확인 필수, §4 경계 예시 1:1 반영)**:
  - `src/utils/kakaoMaps.test.ts`: `resolveScheduleLocationNotes` 5개 경계 예시(직접 값, 공백→프리셋 fallback, `isDefault` 비오매칭, 한쪽만 존재, 개행 포함).
  - `src/components/ScheduleDetailSheet.test.tsx`: `CHECKIN_OPEN`(필참/자율 참여), `ATTENDED`, `LATE`, `OFFLINE`, `RSVP_NEW`, `RSVP_EDIT`, `CANCELLED`, `EXCUSED`/`CLOSED_ABSENT`, 공지 없음 배치, 콜백 미전달 무오류, 병합 회원(`memberAliasIds.has()`), `detailAddress`/`entranceNote` 렌더링 및 미렌더링.
  - `src/utils/route.test.ts` & `src/App.test.tsx`: 비-홈 탭(`studio`) 경유 `scheduleSheet → REPLACE_OVERLAY(qr/rsvp) → CLOSE` 왕복 검증 + 구 ID 바인딩 병합 회원의 `ScheduleDetailSheet` 전달 검증.
- **화면 확인 (390×844)**:
  - `scripts/dev/capture-screens.mjs`에 `scheduleSheet`(출석 창 열림 + 상세 주소/찾아오는 길 포함) 캡처 시나리오를 추가하거나 `node scripts/dev/capture-screens.mjs --home`으로 상세 시트 열림 상태를 캡처해 `document.documentElement.scrollWidth === 390`, 버튼 높이 `>= 44px`, 다크 모드 대비를 확인·보고한다.

---

## 7. 보내기 전 점검표 & `spec-audit` 반영 기록
- [x] 지목한 모든 기존 함수·파일·타입(`Set<string>`, `ReadonlySet<string>`)에 실제 `파일:행`을 대조했다
- [x] 같은 판정을 두 군데서 하지 않도록 `ScheduleActionCta` 및 `findMatchingLocationPreset` 단일화 확정
- [x] `spec-audit` 11건 전수 반영: ① `Set<string>` `.has()` 정정, ② `App.tsx` `activityModel.currentMember` 전달, ③ Node 22 `typeof navigator.onLine === 'boolean'` 가드, ④ `locations` 실제 원천 경로 정정, ⑤ `resolveScheduleLocationNotes` 명칭 통일, ⑥ `REPLACE_OVERLAY` 확정 및 `parseRoute` 대칭화, ⑦ `ScheduleDetailBody` `home.css` 직접 import 및 미정의 배지 CSS 보완, ⑧ 단일 헬퍼/공유 컴포넌트 확정, ⑨ §2 줄 번호·호출부 전수 정정, ⑩ §4↔§6 경계 테스트 1:1 일치, ⑪ 콜백 no-op·캡처 절차 구체화.
