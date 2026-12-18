# 29. 관리자 공연↔연습카드↔일정 통합 · 폴더링 · 드래그 순서 변경 개발 지시서 (묶음 C)

> 작성: 기획/디자인 에이전트, 2026-12-18. 기준 코드: `origin/main` @ `6a3a82c`.
> **독립 감사(`spec-audit`) 반영판**: 지적 13건(상 6 · 중 6 · 하 1) 전수 반영 완료(§7).
> 관련 문서: [AGENTS.md](../../AGENTS.md) · [반복 실수 금지](../../.agents/rules/recurring-mistakes.md) · [명세 작성 절차](../agent/SPEC_WRITING.md) · [18. 데이터 무결성 검토](18_v3_data_integrity_review.md)
> 브랜치: `main`에서 `feat/admin-performance-integration-dnd` 생성 후 진행. **DB 마이그레이션 1건 포함(파일 커밋만 수행, 운영 DB 직접 실행 및 사용자 실행 요청 절대 금지!).**

---

## 0. 시작 전 필수 점검 & 절대 금지 사항 (Do Not Touch)

1. 구현 전 `.agents/rules/recurring-mistakes.md` 17개 항을 읽고 `/spec-check`로 §2 계약 표를 현재 코드에 대 본다. 어긋나면 시작하지 말고 보고한다.
2. **운영 DB 규칙 (반복 실수 #1, #2, #4)**:
   - 마이그레이션 파일(`supabase/migrations/<타임스탬프>_program_card_performance_link.sql`, 최신 파일 `20261218000000_member_signup_status.sql` 이후 타임스탬프 예: `20261218010000_...`)만 작성·커밋한다. **운영 DB에 직접 실행하거나 사용자에게 실행을 요청하지 않는다.**
   - 기존 SQL 함수 수정 시 **절대 처음부터 다시 쓰지 않는다.** 아래 §2에 명시된 **가장 최신 정의를 그대로 복사**해 필요한 줄만 수정하고, 복사 원본(`파일:행`)과 변경 줄을 주석·PR 본문에 적는다.
   - `fn_save_program_card`의 **바깥 래퍼를 덮어쓰지 말고 반드시 내부 함수 `fn_save_program_card__impl(jsonb)`**만 수정하며, `as $$ ... $$;` 달러 인용(`rpcContract.test.ts:22-25` 정규식 호환)과 `set search_path = public, extensions`를 포함하고, 직후에 **`revoke all on function fn_save_program_card__impl(jsonb) from public, anon, authenticated;`**를 반드시 적는다!
   - 검증 스크립트(`supabase/tests/v3_program_card_performance_check.sql`)를 작성해 빈 PostgreSQL CI(`scripts/ci/db-check.sh`)에서 100% 통과시킨다.
3. **외부 패키지 설치 금지**: 드래그 앤 드롭은 외부 라이브러리 없이 **브라우저 표준 Pointer Events**로 구현한다(`package.json` 무수정).
4. **신규 테이블 생성 금지**: 별도 `folders` 테이블을 만들지 않는다. 기존 `performances` 테이블(`performance_date = ''` 허용)을 그대로 활용해 **예정된 공연 / 상시 폴더(날짜 미정) / 지난 공연(그레이존)** 3구간으로 분류한다.
5. **CSS 변수 & G4 가드 (반복 실수 #8)**: `AdminProgramCardForm.tsx`·`AdminScheduleForm.tsx`는 기존 인라인 hex가 `src/styles/hexColorAllowlist.json`에 등록되어 있으므로, 주변 코드를 복사해 **새 hex를 추가하면 `src/styles/cssVariables.test.ts` (G4)가 실패**한다! 신규 UI는 반드시 `src/index.css` 변수(`var(--...)`)만 사용한다. 새 파일 400줄 이하. `: any`, `as any`, `@ts-ignore`, 빈 `catch` 금지.
6. **저장 후 화면/캐시 갱신 (반복 실수 #7)**: 공연 생성·삭제 후 로컬 `practiceCatalog`와 `programCards` 캐시가 어긋나지 않도록 반드시 동기화한다.

---

## 1. 바뀌는 것 한 줄 & 데이터 릴레이션

- **바뀌는 것 한 줄**:
  1. `program_cards` 테이블에 선택적 연결 키 `performance_id` (`references performances(id) on delete set null`)를 추가해 **공연(`performances`) ↔ 연습 카드(`program_cards`) ↔ 일정(`schedules`)**을 데이터로 연결하고, 공연 카드 생성 시 연습실 공연 탭 이중 등록을 제거하며, 공연 시간과 연습 시간이 섞여 덮어써지는 문제를 해결한다.
  2. 관리자 연습곡/공연 페이지(`AdminPracticeTab`)를 **예정된 공연 카드 / 상시 폴더(날짜 미정) / 지난 공연 그레이존**으로 개편하고, 공연(폴더) 내부 곡 순서를 **Pointer Events 드래그 앤 드롭**으로 바꿀 수 있게 하며, 곡 목록에 **누락 자료 빠른 필터**와 **소속 공연 맥락**을 추가한다.
- **V3-16 의도적 스펙 변경 고지**: 기존 V3-16 §3-1/§4-3의 "지난 공연을 흐리게 하지 않음(`opacity: 1`)" 규칙은 2026-12-18 사용자 확정 결정("지난 공연은 그레이존에 들어가고 예정된 공연 중심으로 카드 형태로 보이면 좋겠다")에 따라 **의도적으로 변경**한다. 이에 맞춰 `PerformanceSection.test.tsx:65, 106-133`을 갱신한다.

### 데이터 릴레이션 (To-Be, 하위 호환 100%)

```text
performances (id, title, performance_date, venue, archived_at)
   ├──< practice_performance_pieces (performance_id, piece_id, order_index) >── practice_pieces
   └──< program_cards (performance_id NULLABLE FK -> performances.id ON DELETE SET NULL)
           └──< schedules (program_id -> program_cards.id)
```

---

## 2. 기존 코드 계약 표 (직접 확인한 `origin/main` @ `6a3a82c`)

| 이름 | 정의 위치 (`파일:행`) | 호출부 / 관련 파일 | 받는 것 → 돌려주는 것 | 빠뜨리면 생기는 일 | 이 티켓에서 |
|---|---|---|---|---|---|
| `program_cards` 테이블 | `supabase/migrations/20261119000000_schema_and_tables.sql:49-63` | — | 기존 13열 (`id`, `title`, ..., `received_at`) | `performance_id` 열 없으면 저장 실패 | `alter table program_cards add column if not exists performance_id text references performances(id) on delete set null;` + 인덱스 `idx_program_cards_performance_id` 추가 |
| `fn_save_program_card__impl` | 원본: `supabase/migrations/20261119000001_rpc_functions.sql:838-875`<br>래핑: `supabase/migrations/20261121000000_security_hardening.sql:281-342` (`'fn_save_program_card'`는 `:298`) | `fn_save_program_card` 래퍼가 토큰 검증 후 호출 | `p_payload jsonb` → `{ success, message }` | ① `fn_save_program_card` 덮어쓰면 **보안 토큰 검사 소실**; ② `on conflict`에 `performance_id` 누락 시 수정 미반영; ③ `targetParts`/`targetMemberIds` JSON `null`·문자열 입력 시 scalar 오류; ④ `as $$ ... $$;` 외 달러 인용 쓰면 `rpcContract.test.ts` 파싱 실패 | `fn_save_program_card__impl(p_payload jsonb)`만 수정 (`set search_path = public, extensions`, `as $$ ... $$;`). `performance_id`는 `p_payload ? 'performanceId' or p_payload ? 'performance_id'`일 때만 갱신(키 생략 구버전 호출 시 기존 값 보존, `''`이면 `NULL`). `on conflict (id) do update set`에 `performance_id` 포함. `targetParts`/`targetMemberIds` `jsonb_typeof` 방어 적용. 직후 `revoke all ... from public, anon, authenticated;` 필수 |
| `fn_get_initial_snapshot` | **최신 정의**: `supabase/migrations/20261215000000_members_phone_lockdown.sql:27-237` (`v_program_cards`는 **163-179행**) | `SupabaseBackend.requestSnapshot` (`supabaseBackend.ts:36`) | `{}` → `{ success, data: { ..., programCards, ... } }` | 옛 마이그레이션 복사 시 전화번호 잠금 등 최신 패치 소실! `:177` 끝 쉼표 누락 시 구문 오류 | **`20261215000000_members_phone_lockdown.sql:27-237` 전체를 그대로 복사**한 뒤 177행 끝에 `,` 붙이고 다음 줄에 `'performanceId', c.performance_id` 1줄만 추가 |
| `rpcContract.test.ts` | `src/services/backend/rpcContract.test.ts:22-25, 66-152, 165-176` | CI `npm test` | SQL `as $$ ... $$;` 본문과 `clientKeys` 대조 | 계약 불일치 시 CI 실패 | `contracts`에 `fn_save_program_card__impl` (`clientKeys: ['id', 'title', 'category', 'description', 'defaultLocationId', 'defaultStartTime', 'defaultEndTime', 'targetAudienceType', 'targetParts', 'targetMemberIds', 'isArchived', 'performanceId']`) 추가 |
| `ProgramCard` & 파서·리얼타임 | `src/types/rollbook.ts:103-116`<br>`src/services/sheetsParser.ts:241-270`<br>`src/services/realtime/supabaseRealtime.ts:305-338` | 원격·실시간 동기화 | `ProgramCard` ↔ `program_cards` | 어느 한 곳이라도 빠지면 동기화 시 `performanceId` 증발 | 3곳 모두 `performanceId?: string` 추가 |
| `sheetsService.deletePerformance` | `src/services/sheets.ts:1035-1040`, `src/services/practice/deleteFlow.ts:68-75` | 공연 삭제 흐름 | DB 물리 삭제(`ON DELETE SET NULL`) 후 로컬 캐시 갱신 | 현재 `refreshPracticeCatalog()`만 호출하고 로컬 `this.programCards`를 정리하지 않아(`program_cards`는 Realtime 미전송, `supabaseRealtime.ts:412`), 삭제된 `performanceId`가 카드에 남아 재저장 시 R1-4 오류! | `deletePerformance` 성공 시 로컬 `this.programCards`에서 `card.performanceId === performanceId`인 카드의 `performanceId`를 `undefined`로 정리하고 스토리지 저장 |
| `useScheduleAdmin.ts` 시즌 복제 | `src/hooks/useScheduleAdmin.ts:358-364` | 시리즈 복제 | `{ ...matchingCard }`로 새 카드 복제 | 구 공연의 `performanceId`까지 새 시즌 카드로 잘못 복사됨 | 복제 시 `performanceId: undefined`로 초기화 |
| `AdminDashboard.tsx` → `AdminPracticeTab` & `AdminSchedulesTab` | `src/components/AdminDashboard.tsx:337-407` | 관리자 대시보드 | `AdminPracticeTab`에 현재 **`schedules`를 전달하지 않음(`:403-407`)**! `AdminSchedulesTab`에는 `performances`가 없음 | `PerformanceSection`의 `schedules`가 항상 `[]`가 되고, `AdminSchedulesTab`의 공연 드롭다운이 비어 있음 | `AdminDashboard.tsx:403-407`에 `schedules={schedules}` 전달 추가. `AdminSchedulesTab` 마운트/카드 폼 진입 시 `sheetsService.refreshPracticeCatalog()`로 `performances` 로드 및 `onCreatePerformance` 콜백 1곳에서 `savePerformance` + `refreshPracticeCatalog()` 실행 |
| `AdminProgramCardForm` & `AdminScheduleForm` | `src/components/admin/AdminProgramCardForm.tsx:7-16, 18`<br>`src/components/admin/AdminScheduleForm.tsx:39-54, 101, 118-120, 188-208, 808-815` | `AdminSchedulesTab.tsx:362-396` | 두 폼 모두 `config`·`performanceCategories` prop이 없고 `AppConfig`에 `endTime` 없음(`rollbook.ts:345-371`) | 공연 카테고리 판별 기준과 연습 기본 시간(`config.startTime`)을 알 수 없음 | `AdminSchedulesTab.tsx:362-396`에서 두 폼에 `performanceCategories={config.performanceCategories}`, `defaultPracticeStartTime={config.startTime}` optional prop 전달 (기본 `DEFAULT_PERFORMANCE_CATEGORIES`, `'19:30'`) |
| `PerformanceSection` & `PerformancePieceOrderView` & `PieceListSection` | `src/components/admin/practice/PerformanceSection.tsx`<br>`src/components/admin/practice/PerformancePieceOrderView.tsx:22, 62-94, 190-222`<br>`src/components/admin/practice/PieceListSection.tsx:54-61, 130-132` | `AdminPracticeTab.tsx:123-145` | `PerformancePieceOrderView`의 기존 버튼은 `↑`/`↓`(`aria-label="위로 이동"`/`"아래로 이동"`). `catch`에서 `localOverride` 미롤백. 보관 공연(`isArchived`) 저장 거절됨 | 드래그 실패 시 UI와 DB 어긋남, `pieceMap` 누락 시 DOM 인덱스 불일치, 보관 공연에서 드래그 오작동 | `isArchived` 또는 1곡 이하 시 드래그 비활성화, `catch`에서 `setLocalOverride(null)` + 오류 메시지 표시, 행 `data-index` 매핑, 기존 `↑`/`↓` 버튼 유지 |

---

## 3. 데이터 형식 및 제약 사전

| 대상 | 형식 / 제약 | 확인 근거 (`파일:행`) |
|---|---|---|
| `program_cards.performance_id` | `text null references performances(id) on delete set null` | 빈 문자열 `''` 금지 → `nullif(trim(...), '')`로 `NULL` 저장 |
| `performances.performance_date` | `text not null default ''`, `''` 또는 `'YYYY-MM-DD'` | `20261123010000_v3_performances.sql:14` (`''` = 상시 폴더/날짜 미정) |
| D-day 계산 기준 | `todayStr` (`YYYY-MM-DD`, `getKSTDateString()`)와 `performanceDate` (`YYYY-MM-DD`)의 **순수 달력 날짜 정수 차이** | `new Date('YYYY-MM-DD')`와 로컬 `new Date()` 혼용 금지(반복 실수 #12 — UTC 9시간 오차 방지). `Date.UTC(y, m-1, d)` 끼리의 일수 차이로만 계산 |
| `연결 일정 K건` 정의 | 해당 `perf.id`에 연결된 **활성(미보관) `programCards`**에 속한 **미보관(`!isArchived`) · 미취소(`!isCancelled`) `schedules` 개수** | `programCards.filter(c => !c.isArchived && c.performanceId === perf.id)` → 해당 `card.id`들의 유효 `schedules` 수 |
| `음원 B/N` · `음원 없음` 정의 | 해당 곡의 활성 트랙 중 **`!isVideoTrack(t)`(실제 오디오 트랙)가 1개 이상인 곡** (참고영상만 있는 곡은 `음원 없음`에 포함!) | `PieceListSection.tsx:130-132` 기준과 일치 |
| `공연 미배정` 필터 정의 | 기존 불변식 유지: **보관된 공연에라도 연결 이력이 있는 곡은 미배정으로 치지 않음** (`PieceListSection.tsx:54-61`, `PerformanceSection.test.tsx:135-155`) | `unassignedPieceIds` 기존 계산 그대로 재사용 |

---

## 4. 상세 규칙 및 경계 예시

### R1. DB 마이그레이션 및 클라이언트 캐시 정합성
1. **마이그레이션 파일**: `supabase/migrations/20261218010000_program_card_performance_link.sql` (반드시 `20261218000000_member_signup_status.sql` 이후 타임스탬프).
2. **재실행 안전**: `add column if not exists`, `create index if not exists`, `create or replace function`만 사용(`scripts/ci/db-check.sh` 2회 실행 통과 필수).
3. **`fn_save_program_card__impl(p_payload jsonb)` 규칙**:
   - `set search_path = public, extensions`, `as $$ ... $$;`.
   - `performanceId` 처리:
     - `v_has_perf_key := (p_payload ? 'performanceId') or (p_payload ? 'performance_id');`
     - `v_perf_id := nullif(trim(coalesce(p_payload->>'performanceId', p_payload->>'performance_id', '')), '');`
     - `v_perf_id is not null`일 때 `exists (select 1 from performances where id = v_perf_id)` 검사(`archived_at`과 무관하게 존재만 확인 — 보관된 공연에 이미 연결된 카드를 수정 저장할 수 있어야 함). 없으면 `{ success: false, message: '연결할 공연을 찾을 수 없습니다.' }` 반환.
     - `on conflict (id) do update set`: `performance_id = case when v_has_perf_key then excluded.performance_id else program_cards.performance_id end` (구버전 호출이 키를 생략했을 때 기존 연결 보존!).
   - `targetParts` / `targetMemberIds`: `jsonb_typeof(...) = 'array'`이면 `jsonb_array_elements_text`, `string`이면 `string_to_array`, 그 외(`null` 등)는 `'{}'::text[]` 안전 처리(`20261124020000_fix_update_schedule_arrays.sql:34-49` 패턴).
   - 직후 `revoke all on function fn_save_program_card__impl(jsonb) from public, anon, authenticated;`.
4. **클라이언트 캐시 일관성 (`sheets.ts`)**: `sheetsService.deletePerformance(id)` 성공 시 로컬 `this.programCards`에서 `c.performanceId === id`인 항목의 `performanceId`를 `undefined`로 정리하고 스토리지에 저장한다.

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| `fn_save_program_card` 신규 저장 시 `performanceId` 생략 | `program_cards.performance_id = NULL` 저장 |
| 기존 `performance_id = 'perf_1'`인 카드를 `performanceId` 키 없이 UPDATE | `case when v_has_perf_key`로 기존 `'perf_1'` 보존 |
| 기존 `performance_id = 'perf_1'`인 카드에 `performanceId: ''` 전달 | `NULL`로 연결 해제 |
| 존재하지 않는 `performanceId: 'perf_missing'` 전달 | `{ success: false, message: '연결할 공연을 찾을 수 없습니다.' }` 반환 |
| 보관된 공연(`archived_at` 존재) `'perf_old'`에 연결된 카드 재저장 | `performances(id)` 존재하므로 정상 저장 |
| `anon` 또는 `authenticated`의 `fn_save_program_card__impl(jsonb)` 실행 권한 | 둘 다 `has_function_privilege(..., 'EXECUTE') === false` |
| `fn_delete_performance('perf_1')` 실행 | DB `program_cards.performance_id`는 `NULL`, 클라이언트 로컬 `programCards`에서도 `performanceId`가 `undefined`로 정리됨 |

### R2. 공연 카드 ↔ 연습 카드 연동 및 공연/연습 시간·장소 분리
1. **`AdminProgramCardForm.tsx` (공연 생성은 `onCreatePerformance` 콜백 1곳으로 통일)**:
   - Props 추가: `performances?: Performance[]`, `performanceCategories?: string[]`, `onCreatePerformance?: (payload: { title: string; performanceDate?: string; venue?: string }) => Promise<Performance>`.
   - `AdminSchedulesTab.tsx`가 마운트(또는 카드 폼 열림) 시 `sheetsService.refreshPracticeCatalog()`로 활성 `performances`를 로드해 내려주고, `onCreatePerformance` 안에서 `sheetsService.savePerformance(...)` 직후 `await sheetsService.refreshPracticeCatalog()`로 캐시를 즉시 갱신한다(반복 실수 #7).
   - 폼에 "연결된 공연 (선택)" 드롭다운: `연결 안 함 (일반 일정)` / 활성 공연 목록 / `+ 새 공연 만들기 (연습실 공연 탭에 자동 등록)`.
   - **부분 실패 방어**: `+ 새 공연 만들기`로 `onCreatePerformance`가 성공해 `createdPerf.id`를 받은 뒤 이어지는 `onSave(cardData)`가 실패하면, 폼 상태(`selectedPerformanceId`)를 즉시 `createdPerf.id`로 전환해 사용자가 재시도할 때 공연이 중복 생성되지 않게 한다!
   - 라벨 분리: `cardCategory`가 `performanceCategories`에 포함되면 `공연 시간` / `공연장`, 아니면 `기본 연습 시간` / `기본 연습 장소`.
2. **`AdminScheduleForm.tsx` (시간/장소 덮어쓰기 방지)**:
   - Props 추가: `performanceCategories?: string[]` (기본 `DEFAULT_PERFORMANCE_CATEGORIES`), `defaultPracticeStartTime?: string` (기본 `'19:30'`).
   - 폼 내부에 `userEditedTimeRef` / `userEditedLocationRef` (사용자가 시간·장소를 직접 조작했는지 추적)를 둔다.
   - **규칙 (a) — 카드 선택 시 (`handleProgramCardChange`)**:
     - `card`가 공연 카테고리이고 현재 일정 카테고리(`newCategory`)가 연습 카테고리(비공연)이면, **공연 카드의 `defaultStartTime`/`defaultEndTime`/`defaultLocationId`로 연습 시간·장소를 덮어쓰지 않고** 연결(`programId`)만 적용 + 1줄 안내(`공연 카드와 연결되었어요. 연습 시간·장소를 확인해 주세요.`).
     - 일반 연습 카드를 선택했을 때는 사용자가 시간·장소를 직접 수정하지 않았다면 기존처럼 카드의 기본 연습 시간·장소를 자동 채움.
   - **규칙 (b) — 구분 `<select>` 변경 시 (`AdminScheduleForm.tsx:808-815`)**:
     - 공연 카드가 연결된 상태에서 구분을 공연 카테고리 → 연습 카테고리(`정기연습` 등)로 바꿀 때, 사용자가 시간을 직접 수정하지 않았다면 `defaultPracticeStartTime`(예: `'19:30'`)과 기본 연습실(`defaultLoc`)로 복구하고 안내 문구를 표시한다.

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| `AdminProgramCardForm`에서 `+ 새 공연 만들기` 후 `onCreatePerformance` 성공, `onSave` 실패 후 재클릭 | 1차 성공 시 생성된 `perf.id`가 선택 상태로 유지되어 2차 저장 시 공연 중복 생성 없음 |
| 공연 카드(`category: '연주'`, `19:00~21:00`, `아트홀`) 연결 상태에서 구분을 `'정기연습'`으로 변경 | 시간/장소가 연습 기본값(`defaultPracticeStartTime`, 기본 연습실)으로 복구됨 |
| 사용자가 시간을 `14:00~17:00`으로 직접 수정한 뒤 카드 선택 | 사용자가 직접 수정한 시간 `14:00~17:00` 보존 |
| `useScheduleAdmin.ts:358-364` 시즌 복제 실행 | 복제된 새 카드의 `performanceId`는 `undefined` |

### R3. 관리자 공연·폴더 카드 뷰(그레이존) + 곡 목록 빠른 필터
1. **순수 함수 (`src/utils/adminPracticeGroups.ts`)**:
   - `computeCalendarDDay(targetDateYmd: string, todayStr: string): number` (`Date.UTC` 정수 차, 시간대 무관).
   - `partitionAdminPerformances(performances: Performance[], todayStr: string)` → `{ upcoming: Performance[]; folders: Performance[]; past: Performance[]; archived: Performance[] }`:
     - `isArchived` → `archived`
     - `!performanceDate` → `folders` (상시 폴더 · 날짜 미정, 제목 가나다순)
     - `performanceDate >= todayStr` → `upcoming` (가까운 날짜순, 오늘 날짜는 `D-Day`로 `upcoming` 포함!)
     - `performanceDate < todayStr` → `past` (최근 날짜순, 지난 공연 그레이존)
   - `summarizePerformanceReadiness(perfId, catalog, programCards, schedules)`:
     - `pieceCount`: 해당 공연의 미보관 곡 수
     - `scoreCount`: 그중 `scoreStorageKey || scoreUrl` 보유 곡 수
     - `audioCount`: 그중 활성 오디오 트랙(`!isVideoTrack(t)`)이 1개 이상인 곡 수
     - `linkedScheduleCount`: 활성 연결 카드(`!c.isArchived && c.performanceId === perfId`)의 미보관·미취소 일정 수
   - `filterAdminPiecesByQuickChip(pieces, tracks, unassignedPieceIds, chip: 'ALL' | 'NO_SCORE' | 'NO_AUDIO' | 'UNASSIGNED')`.
2. **공연 탭 UI (`PerformanceSection.tsx`)**:
   - **예정된 공연**: 상단 카드 그리드(모바일 1열, `>= 720px` 2열). D-day(`D-N` / `D-Day`) · 날짜 · 공연장 · `곡 N개 · 악보 A/N · 음원 B/N · 연결 일정 K건`.
   - **상시 폴더 (날짜 미정)**: 폴더 SVG 아이콘 카드 섹션.
   - **지난 공연 (그레이존)**: 하단 `<details>` 아코디언(`지난 공연 (N)`, 기본 접힘, 내부 카드는 `var(--bg-subtle)` + `opacity: 0.78` 그레이존 — `<details>`를 쓰면 DOM에 텍스트가 존재하면서 화면 공간을 차지하지 않음).
3. **곡 탭 UI (`PieceListSection.tsx`)**:
   - 빠른 필터 칩 4개(`전체` / `악보 없음` / `음원 없음` / `공연 미배정`, `aria-pressed`, 최소 높이 `40~44px`).
   - 각 곡 행에 소속 공연 배지(최대 2개 + `+N`) 및 자료 상태 칩(`악보` / 경고 톤 `악보 없음`, `음원 N` / `음원 없음`).

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| `todayStr = '2026-12-18'`, 공연 4건(`2026-12-18`, `2026-12-25`, `''`, `2026-11-01`) | `upcoming`: `[2026-12-18 (D-Day), 2026-12-25 (D-7)]`, `folders`: `['']`, `past`: `[2026-11-01]` |
| 곡에 유튜브 참고영상만 있고 오디오 트랙은 없음 | `audioCount`에 미포함, `음원 없음` 빠른 필터에 포함됨 |
| 보관된 공연에만 연결된 곡 | 기존 불변식대로 `공연 미배정` 필터에 포함되지 않음 |

### R4. 공연(폴더) 내부 Pointer Events 드래그 앤 드롭 (`PerformancePieceOrderView.tsx`)
1. **순수 함수 (`src/utils/adminPracticeGroups.ts`)**: `reorderArray<T>(items: readonly T[], fromIndex: number, toIndex: number): T[]`.
2. **드래그 동작 & 경계 방어**:
   - `performance.isArchived === true`이거나 표시 가능한 곡이 **1곡 이하**이면 드래그 핸들을 비활성화(`disabled`)한다.
   - 각 렌더링된 행에 `data-index={idx}` 속성을 부여해, `pieceMap.get(pieceId)` 누락으로 건너뛴 항목이 있어도 DOM 행과 `orderedPieceIds` 인덱스가 어긋나지 않게 한다.
   - 드래그 핸들(`44×44px`, `⋮⋮` SVG, `touch-action: none`, `aria-label="순서 끌어 옮기기"`)에서 `onPointerDown` → `setPointerCapture` → `onPointerMove`로 드롭 대상 `overIndex` 계산 + 라벤더 구분선(`var(--brand-lavender)`) 표시 → `onPointerUp` 시 `reorderArray` + `triggerDebouncedSave(next)`.
   - `onPointerCancel` 또는 `Escape` 시 드래그 안전 취소.
   - **저장 실패 롤백 (`PerformancePieceOrderView.tsx:67-75`)**: `sheetsService.setPerformancePieces` 실패(`catch`) 시 반드시 `setLocalOverride(null)`로 낙관적 상태를 원복하고 오류 메시지를 화면에 표시한다.
   - 기존 `↑` / `↓` 버튼(`aria-label="위로 이동"` / `"아래로 이동"`)은 접근성 및 미세 조정용으로 그대로 유지한다.

| 입력 (경계 예시) | 기대 출력 |
|---|---|
| `reorderArray(['a', 'b', 'c', 'd'], 0, 2)` | `['b', 'c', 'a', 'd']` (원본 불변) |
| `reorderArray(['a', 'b'], 1, 1)` 또는 범위 밖(`-1`, `5`) | 원본과 같은 순서 반환, 예외 없음 |
| `performance.isArchived === true` 또는 1곡만 존재 | 드래그 핸들 비활성화, 드래그 미동작 |
| 드래그 드롭 후 `setPerformancePieces`가 오류 throw | `localOverride`가 `null`로 롤백되어 서버 순서로 복귀 + 오류 메시지 표시 |

---

## 5. 끝에서 끝까지 시나리오 추적

1. 운영진이 관리자 → 일정 관리 → `연습 카드 추가` → 제목 `'2026 봄 정기연주회'`, 카테고리 `'연주'`, 연결된 공연에서 `+ 새 공연 만들기`(공연일 `2026-05-20`, 공연장 `아트홀`) 선택 후 저장.
2. `onCreatePerformance`가 `savePerformance` + `refreshPracticeCatalog()` 실행(`perf_abc` 생성) → `saveProgramCard`가 `program_cards.performance_id = 'perf_abc'` 저장.
3. 운영진이 관리자 → 연습곡 → `공연` 탭 진입 (`AdminDashboard`가 `schedules`까지 전달함) → 상단 **예정된 공연 카드**에 `'2026 봄 정기연주회'` (`D-N · 5월 20일 · 아트홀 · 곡 0개 · 연결 일정 0건`) 자동 표시.
4. 카드 진입 → 곡 3개 추가 → 드래그 핸들(`⋮⋮`)로 3번 곡을 1번으로 드롭 → 300ms 디바운스 후 `fn_set_performance_pieces` 저장 완료.

---

## 6. 티켓 분할 (구현 순서)

### 티켓 C-1: DB 마이그레이션 · 검증 스크립트 · 클라이언트 파서/캐시 동기화
- **새 파일**:
  - `supabase/migrations/20261218010000_program_card_performance_link.sql`
  - `supabase/tests/v3_program_card_performance_check.sql` (`anon`·`authenticated` 권한 회수, NULL/키생략/빈문자열/유효 ID/잘못된 ID/보관 공연 ID/`fn_delete_performance` `ON DELETE SET NULL` 전수 검증)
- **수정 파일**:
  - `src/types/rollbook.ts` (`ProgramCard.performanceId?: string`)
  - `src/services/sheetsParser.ts` (`parseRemoteProgramCards`)
  - `src/services/realtime/supabaseRealtime.ts` (`mapSnakeToCamelProgramCard`)
  - `src/services/sheets.ts` (`deletePerformance` 성공 시 로컬 `this.programCards` 정리)
  - `src/hooks/useScheduleAdmin.ts:358-364` (시즌 복제 시 `performanceId: undefined`)
  - `src/services/backend/rpcContract.test.ts` (`fn_save_program_card__impl` 계약 추가)
- **테스트**: `npm test` (파서·리얼타임·삭제 캐시 정리·계약 테스트) + CI `DB 변경 파일 + 검증 스크립트 (빈 PostgreSQL)` 통과.

### 티켓 C-2: 공연 카드 ↔ 연습 카드 연동 & 시간/장소 분리
- **수정 파일**:
  - `src/components/admin/AdminProgramCardForm.tsx` (공연 연결 드롭다운 + `+ 새 공연 만들기` + 부분 실패 시 생성 ID 보존 + 라벨 분리, 신규 스타일은 `var(--...)`만 사용!)
  - `src/components/admin/AdminSchedulesTab.tsx` (`performances` 로드, `onCreatePerformance` + `refreshPracticeCatalog()`, 두 폼에 `performanceCategories`/`defaultPracticeStartTime` 전달)
  - `src/components/admin/AdminScheduleForm.tsx` (R2-2 `userEditedTimeRef`/`userEditedLocationRef` 및 구분 전환 시 연습 기본값 복구)
- **테스트**: `AdminProgramCardForm.test.tsx`, `AdminScheduleForm.test.tsx` (R2 경계 예시 전수 + `cssVariables.test.ts` G4 통과 확인).

### 티켓 C-3: 관리자 공연/폴더 카드 뷰(그레이존) + 곡 빠른 필터 + 드래그 앤 드롭
- **새 파일**:
  - `src/utils/adminPracticeGroups.ts`, `src/utils/adminPracticeGroups.test.ts` (각 400줄 이하)
- **수정 파일**:
  - `src/components/AdminDashboard.tsx:403-407` (`AdminPracticeTab`에 `schedules={schedules}` 전달 추가!)
  - `src/components/admin/AdminPracticeTab.tsx` (`programCards`, `schedules`를 `PerformanceSection`에 전달)
  - `src/components/admin/practice/PerformanceSection.tsx` & `PerformanceSection.test.tsx` (3구간 개편 + V3-16 의도적 변경 반영)
  - `src/components/admin/practice/PerformancePieceOrderView.tsx` (Pointer Events 드래그 핸들 + `data-index` + 실패 시 `localOverride` 롤백 + 기존 `↑`/`↓` 유지)
  - `src/components/admin/practice/PieceListSection.tsx` (빠른 필터 칩 4종 + 소속 공연/자료 상태 표시)
  - `src/styles/v3/adminPractice.css` (`src/index.css` 변수만 사용)
- **화면 확인 (390×844 및 1280×800)**: Playwright 캡처로 예정 카드/상시 폴더/지난 공연 그레이존·곡 필터 칩 `scrollWidth === innerWidth` 확인.

---

## 7. 보내기 전 점검표 & `spec-audit` 반영 기록
- [x] 지목한 모든 기존 함수·파일·테이블·열의 `파일:행`을 실제 코드와 대조했다
- [x] `spec-audit` 13건 전수 반영: ① `AdminDashboard.tsx:403-407` `schedules` 전달 누락 수정, ② `AdminSchedulesTab` `performances` 로드 + `onCreatePerformance` 단일화 및 `refreshPracticeCatalog()`, ③ `deletePerformance` 후 로컬 `programCards` 캐시 정리, ④ `performanceCategories`/`defaultPracticeStartTime` prop 경로 및 `userEdited*Ref` 복구 규칙 구체화, ⑤ V3-16 `PerformanceSection.test.tsx` 의도적 변경 명시, ⑥ 최신 마이그레이션 `20261218000000_member_signup_status.sql` 정정, ⑦ `fn_save_program_card__impl` `search_path`·`as $$ ... $$;`·`on conflict`·`jsonb_typeof` 방어, ⑧ `authenticated` 권한 검사·보관 공연 허용·키 생략 보존, ⑨ `연결 일정 K건`·`음원 없음`·`공연 미배정` 집계 정의 확정, ⑩ `PerformancePieceOrderView` 보관 공연 비활성화·`data-index`·롤백·`↑`/`↓` 유지, ⑪ 새 공연 부분 실패 ID 보존 및 시즌 복제 `performanceId` 초기화, ⑫ G4 `cssVariables.test.ts` 경고 및 `Date.UTC` D-day 계산, ⑬ §2 행 번호 5건 전수 정정.
