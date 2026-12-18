# 22. 관리자 단원 상태 변경 저장 실패 및 동기화 무결성 해결 개발 지시서 (Admin Member Status Persistence & Integrity Guide)

> 작성: dev-lead, 2026-11-24. 기준 코드: `origin/main` @ 최신 커밋.
> 대상 작업: 관리자 모달 단원 상태/파트 변경 시 백엔드 DB 무결성 저장 보장, 레거시 단원 전화번호 검증 완화, 세션 만료 UX 개선.
> 관련 문서: [구조 복구 기록](../ARCHITECTURE_RECOVERY.md) · [반복 실수 금지](../../.agents/rules/recurring-mistakes.md) · [18. 데이터 무결성 검토](18_v3_data_integrity_review.md)

---

## 0. Claude(개발자 에이전트) 작업 지침 & 스킬 사용 프로토콜 (Agent Execution Protocol)

이 문서는 Visual Studio Code 환경의 Claude 개발자 에이전트가 티켓을 자율적이고 결함 없이 완수할 수 있도록 작성된 실행 지시서입니다. Claude는 각 개발 단계마다 프로젝트에 정의된 에이전트 스킬과 워크플로를 반드시 순서대로 실행해야 합니다.

### [프로토콜 1] 착수 전 지시서 대조 (`/spec-check`)
- **실행 시점:** 티켓(T1~T3) 착수 전 가장 먼저 실행.
- **참조 스킬:** `.agents/workflows/spec-check.md`
- **행동 요령:**
  1. 지시서 §2 계약 표에 적힌 기존 이름(함수, 파일, 테이블, 열, RPC, 설정 키)을 `grep -rn "<이름>" src supabase/migrations`으로 직접 검색하여 확인한다.
  2. 매개변수나 열 이름이 지시서와 다르거나 누락된 인자가 있다면 **시작하지 말고 멈추고 보고**한다.
  3. 날짜·시간 문자열 처리의 KST 시간대 가정(`Asia/Seoul`)이 맞는지 쓰는 쪽 코드를 대조한다.
  4. 보고서 맨 앞에 "착수 확인 표"를 작성한다.

### [프로토콜 2] 명세 및 지시서 검토 (`spec-auditor` / `spec-writer`)
- **실행 시점:** 세부 구현 설계 시 또는 예외 케이스 발견 시.
- **참조 스킬:** `.claude/agents/spec-auditor.md`, `.claude/skills/spec-writer`
- **행동 요령:**
  - 설계나 데이터 흐름에서 예외 케이스(예: `historyItem` 누락 페이로드, 중복 이력 충돌, 2999-12-31 다중 레코드)가 없는지 독립된 관점에서 명세를 감사한다.

### [프로토콜 3] 테스트 주도 개발 (TDD Red-Green-Refactor, 규칙 R6)
- **실행 시점:** 코드 수정 직전 및 직후.
- **행동 요령:**
  - "함수가 불렸다"만 보지 말고 "실제 DB에 어떤 값이 저장·마감되었는가"를 검증한다.
  - 버그 수정 전에는 **반드시 실패하는 테스트를 먼저 실행하여 실패를 확인(Red)**하고, 수정 후 통과(Green)를 확인한다.

### [프로토콜 4] 데이터 무결성 연결부 검토 (`data-integrity-review`)
- **실행 시점:** T1 DB 마이그레이션 및 T3 프론트엔드 연동 완료 후 PR 전.
- **참조 스킬:** `.claude/skills/data-integrity-review`
- **행동 요령:**
  - `members` ↔ `member_status_history` ↔ `getEffectiveMemberStatus` ↔ `isMemberRequiredForSchedule` ↔ 출석 매트릭스 그리드로 이어지는 연결부의 8개 항목(관계, 정체성/별칭, KST 시간대, 생애 상태, 단일 원천, 서버↔화면 계약 등)을 점검한다.

### [프로토콜 5] 완료 보고 전 점검 (`/report-ready`)
- **실행 시점:** 모든 수정 및 커밋 완료 후 PR 오픈 및 최종 보고 직전.
- **참조 스킬:** `.agents/workflows/report-ready.md`
- **행동 요령:**
  1. 결정론적 Green Bar 실행: `npm run typecheck && npm run lint && npm test && npm run build`
  2. 반복 실수 CI 가드 검사: `BASE_REF=origin/main ./scripts/ci/guards.sh`
  3. DB 검증 검사: `bash scripts/ci/db-check.sh`
  4. PR 상태 및 CI 확인: `gh pr view <번호> --json number,headRefName,baseRefName,statusCheckRollup`
  5. `.agents/rules/recurring-mistakes.md` 17개 점검표 작성 후 최종 보고.

---

## 1. 배경 및 문제 원인 분석 (Ground Truth Root Causes)

관리자 페이지(단원 관리/출석부)에서 단원의 상태(정단원, 휴단원, 준단원 등)나 파트를 변경하고 저장했을 때, 화면에 일시적으로 반영되었다가 약 1.5초 뒤 이전 상태로 되돌아가는 현상 및 모달 저장 실패 현상이 보고되었다. 코드 분석 결과 다음과 같은 3가지 독립적 원인이 결합되어 발생함을 확인했다.

### 1-1. DB RPC `fn_update_member`의 이력(`historyItem`) 처리 누락으로 인한 상태 롤백
- **경로:** `MemberProfileModal.tsx:353` → `useAttendanceAdmin.ts:96` → `sheetsService.updateMember(memberId, updates, historyItem)` (`sheets.ts:1101`)
- **프론트엔드 동작:**
  - `sheetsService.updateMember`는 로컬 메모리 및 로컬 스토리지에 변경 사항을 반영하고, `historyItem` 또는 상태 변경에 따른 `effectiveHistoryItem`을 생성하여 기존 오픈 이력(`endDate >= startDate`)을 어제 날짜로 마감한 뒤 새 이력(`endDate = '2999-12-31'`)을 추가한다.
  - 이어 `this.syncInBackground('UPDATE_MEMBER', { ...this.members[idx], historyItem: effectiveHistoryItem })`을 호출하여 백엔드 RPC(`fn_update_member`)로 전송한다 (`sheets.ts:1154`).
- **DB RPC의 결함:**
  - `supabase/migrations/20261119000001_rpc_functions.sql:583-603`에 정의된 `fn_update_member` (및 `20261121000000_security_hardening.sql:308`의 `fn_update_member__impl`)는 오직 `members` 테이블만 `UPDATE`하고 `p_payload->'historyItem'`을 완전히 무시한다.
  - 결과적으로 `member_status_history` 테이블의 이전 오픈 이력(`endDate = '2999-12-31', status = '정단원'`)이 마감되지 않고 그대로 남아있으며, 새 이력(`status = '휴단원'`)도 추가되지 않는다.
- **롤백 유발 메커니즘:**
  - 쓰기 후 약 1.5초 뒤 `refreshRemoteData`가 실행되어 `fn_get_remote_data`를 통해 최신 DB 데이터를 다시 불러온다 (`sheets.ts:2274`).
  - `sheetsParser.ts:96`은 `member_status_history`에서 읽어온 이력 배열을 단원 객체에 `statusHistory`로 주입한다.
  - 단원 상태 판정의 핵심 함수인 `getEffectiveMemberStatus` (`src/utils/attendanceStats.ts:19-58`)는 단원의 현재 상태를 판정할 때 `member.memberStatus`보다 `statusHistory`를 1순위로 조회한다.
  - DB의 `member_status_history`에는 여전히 이전의 열려있는 이력(`2999-12-31, 정단원`)만 남아있으므로, `getEffectiveMemberStatus`는 이전 상태를 반환하게 되고, 화면 전체가 이전 상태로 복구(롤백)된다.

### 1-2. `MemberProfileModal.tsx`의 전화번호 유효성 검사로 인한 레거시 단원 수정 차단
- **경로:** `src/components/MemberProfileModal.tsx:258-262`
- **결함 내용:**
  ```typescript
  const digits = String(formData.phone || formData.phoneLast4 || '').replace(/\D/g, '');
  if (digits.length < 10) {
    setErrorMessage('연락처는 전체 휴대폰 번호(10~11자리, 예: 010-1234-5678)를 정확히 입력해주세요.');
    return;
  }
  ```
- **문제점:**
  - 과거 시트에서 마이그레이션된 단원 중 전체 번호(`phone`) 없이 뒷자리 4자리(`phoneLast4`)만 등록된 회원의 경우, `formData.phone`은 빈 문자열(`""`)이고 `formData.phoneLast4`는 4자리이다.
  - 관리자가 전화번호를 건드리지 않고 파트나 상태만 변경하려 해도 `digits.length === 4`가 되어 `digits.length < 10` 유효성 검사에 걸려 폼 제출 자체가 차단된다.

### 1-3. 관리자 세션 만료 및 침묵의 롤백 UX
- **경로:** `src/services/backend/supabaseBackend.ts:73` 및 `src/services/sheets.ts:2310-2320`
- **결함 내용:**
  - 관리자 세션 토큰(30분 Sliding Window)이 만료되면 백엔드 RPC는 `{ success: false, code: 'ADMIN_AUTH_REQUIRED', message: '관리자 인증이 필요합니다.' }`를 반환한다.
  - `supabaseBackend.ts`는 이를 감지하고 `clearAllAdminTokens()`를 호출하여 토큰을 정리하지만, `syncInBackground`는 에러 코드를 구분하지 않고 일괄적으로 다음 안내를 띄운다:
    `[단원 정보] 저장하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요. 화면은 시트에 저장된 상태로 되돌립니다.`
  - 이와 동시에 `void this.refreshRemoteData({ force: true })`가 실행되어 낙관적으로 반영되었던 모든 변경을 원복시킨다.
  - `sendToGoogleSheet`의 리턴 타입 정의(`sheets.ts:2339`)에 `code?: string`이 누락되어 있어 호출부에서 `ADMIN_AUTH_REQUIRED`를 타입 세이프하게 감지하지 못하고, 사용자는 단순 네트워크 장애로 오인하게 된다.

---

## 2. 기존 코드 계약 표 (Grep & Codebase Ground Truth)

| 항목 / 함수 / 테이블명 | 파일 및 위치 | 현재 동작 및 문제점 | 본 계획에서의 변경 내용 |
|---|---|---|---|
| `fn_update_member` / `fn_update_member__impl` | `supabase/migrations/20261119000001_rpc_functions.sql:583-603`<br>`20261121000000_security_hardening.sql:308` | `members` 테이블만 UPDATE함.<br>`p_payload->'historyItem'`을 무시함. | `historyItem` 수신 시 기존 열린 이력 마감 + 새 이력 등록(INSERT/UPSERT).<br>`historyItem` 누락 시에도 상태 변경 감지 시 방어적 자동 이력 생성.<br>`fn_update_member__body` 및 `__impl`에 public 권한 회수 필수 적용. |
| `member_status_history` 테이블 | `supabase/migrations/20261119000000_schema_and_tables.sql:34-45` | 열: `id`, `member_id`, `name`, `status`, `part`, `start_date`, `end_date`, `reason`, `created_at`, `received_at` | 테이블 구조 유지 (지어내지 않음). RPC에서 이 테이블의 열 이름을 정확히 매핑하여 처리. |
| `members` 테이블 | `supabase/migrations/20261119000000_schema_and_tables.sql:8-32` | 열: `id`, `name`, `part`, `phone_last4`, `phone`, `role`, `status`, `joined_at`, `member_status`, `note`, `updated_at`, `bound_device_id`, `bound_device_at`, `merged_into_id` | 테이블 구조 유지. `updated_at = now()` 갱신 유지. |
| `MemberProfileModal.tsx` 유효성 검사 | `src/components/MemberProfileModal.tsx:258-266` | `digits.length < 10` 무조건 차단으로 과거 4자리 단원 저장 불가 | 전화번호 미입력 상태에서 기존 4자리 단원인 경우 기존 `phoneLast4` 보존 및 제출 허용.<br>전화번호를 새로 입력한 경우에만 10~11자리 검증. |
| `sendToGoogleSheet` 리턴 타입 | `src/services/sheets.ts:2339` | `Promise<{ success: boolean; message?: string; ... }>` (code 누락) | `code?: string` 추가하여 백엔드 응답 코드 전달 보장. |
| `syncInBackground` 실패 처리 | `src/services/sheets.ts:2310-2328` | 실패 원인 무관 "네트워크를 확인..." 일괄 알림 후 강제 롤백 | `result.code === 'ADMIN_AUTH_REQUIRED'` 감지 시 "관리자 세션이 만료되었습니다. 다시 로그인한 후 변경해 주세요." 명확한 알림 표출. |
| `getEffectiveMemberStatus` | `src/utils/attendanceStats.ts:19-58` | `statusHistory` 매칭 결과를 `memberStatus`보다 우선함 | 불변식 유지 (이력 우선순위는 정상 동작이므로 건드리지 않음). |

---

## 3. 단계별 작업 지시 (Tasks Breakdown)

### T1. DB 마이그레이션 및 검증 테스트 작성 (DB RPC `fn_update_member` 수정)
- **원칙:** 운영 DB 직접 실행 금지(규칙 R2). 마이그레이션 파일 커밋 및 `scripts/ci/db-check.sh` 테스트로 검증.
- **새 마이그레이션 파일:** `supabase/migrations/20261124040000_fix_update_member_history.sql` (타임스탬프 주의: 20261124030000은 PR #64에서 사용됨)
- **복사 원본:** `supabase/migrations/20261119000001_rpc_functions.sql:583-603` (`fn_update_member`)
- **보안 권한 회수 필수:** 새 함수 `fn_update_member__body` 및 `fn_update_member__impl`에 대해 `revoke all on function ... from public, anon, authenticated;`를 반드시 포함한다 (`pg_default_acl`로 인한 무권한 공개 노출 방지).
- **구체적 SQL 로직:**
  1. `fn_update_member__body(p_payload jsonb)` 함수를 작성한다.
     - `members` 테이블을 업데이트한다 (`name`, `part`, `phone_last4`, `phone`, `role`, `status`, `joined_at`, `member_status`, `note`, `updated_at = now()`).
     - `p_payload->'historyItem'`이 존재하는 경우:
       - `v_hist_id := coalesce(v_history->>'id', 'hist_' || replace(gen_random_uuid()::text, '-', ''));`
       - `v_hist_start := coalesce(v_history->>'startDate', to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD'));`
       - `v_hist_end := coalesce(v_history->>'endDate', '2999-12-31');`
       - `v_hist_status := coalesce(v_history->>'status', p_payload->>'memberStatus', '');`
       - `v_hist_part := coalesce(v_history->>'part', p_payload->>'part', '');`
       - `v_hist_reason := coalesce(v_history->>'reason', '');`
       - `v_prev_day := to_char((v_hist_start::date - 1), 'YYYY-MM-DD');`
       - **기존 오픈 이력 마감:** 동일 단원(`member_id = v_member_id`)에 대해 `id != v_hist_id`이고 `end_date >= v_hist_start`인 행의 `end_date`를 `case when start_date < v_hist_start then v_prev_day else v_hist_start end`로 업데이트.
       - **새 이력 삽입/갱신:** `member_status_history`에 `insert into ... on conflict (id) do update set status = excluded.status, part = excluded.part, start_date = excluded.start_date, end_date = excluded.end_date, reason = excluded.reason;`
     - **방어 로직 (historyItem이 누락되었으나 member_status가 변경된 경우):**
       - 기존 `members.member_status`와 `p_payload->>'memberStatus'`를 비교하여 달라졌고 `historyItem`이 없으면, KST 오늘 날짜(`to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD')`) 기준으로 자동 이력을 생성하고 기존 오픈 이력을 마감한다.
  2. `fn_update_member__impl(p_payload jsonb)`를 정의하여 `fn_update_member__body(p_payload)`를 호출하도록 한다.
  3. 권한 회수:
     ```sql
     revoke all on function fn_update_member__body(jsonb) from public, anon, authenticated;
     revoke all on function fn_update_member__impl(jsonb) from public, anon, authenticated;
     ```
- **새 검증 테스트 파일:** `supabase/tests/update_member_history_check.sql`
  - 테스트 시나리오 (TDD: 마이그레이션 적용 전 실패 확인 후 적용):
    1. 테스트 단원 1명 생성 (`fn_register_member`).
    2. 초기 상태 확인 (`member_status = '정단원'`).
    3. `fn_update_member`를 호출하여 상태를 `'휴단원'`으로 변경하고 `historyItem`(`startDate = '2026-12-01'`, `endDate = '2999-12-31'`)을 전달.
    4. `member_status_history` 테이블 조회:
       - 이전 오픈 이력이 마감되었는지 확인 (`end_date = '2026-11-30'`).
       - 새 이력(`status = '휴단원'`, `start_date = '2026-12-01'`, `end_date = '2999-12-31'`)이 저장되었는지 확인.
    5. `fn_get_remote_data`를 호출하여 반환된 JSON에서 `members` 및 `memberHistory`가 정상적으로 내려오는지 검증.
    6. 권한 검사: `anon` 및 `authenticated`가 `fn_update_member__body` 및 `fn_update_member__impl`을 직접 실행할 수 없는지 검증 (`has_function_privilege` = false).
- **검증 명령:**
  - `bash scripts/ci/db-check.sh`

---

### T2. `MemberProfileModal.tsx` 레거시 전화번호 유효성 검사 수정 및 하위 호환성 보장
- **대상 파일:** `src/components/MemberProfileModal.tsx:258-266`
- **변경 지침:**
  - 사용자가 입력한 번호(`formData.phone`)가 비어 있는 경우:
    - 만약 기존 단원에게 유효한 `initialData.phoneLast4`(4자리)가 이미 등록되어 있다면:
      - 전체 번호 입력을 강제하지 않고, 기존 `phoneLast4`를 그대로 유지한다 (`finalPhone = initialData.phone || ''`, `finalLast4 = initialData.phoneLast4`).
      - 저장을 허용한다.
    - 만약 기존 `phoneLast4`도 없는 경우(완전 신규 단원 추가 시 등):
      - 10~11자리 필수 입력 오류를 표시한다.
  - 사용자가 전화번호 필드에 값을 입력한 경우(`formData.phone.trim() !== ''`):
    - 정규식 추출 숫자 길이 `digits.length`가 10자리 미만이거나 11자리를 초과하면 오류를 표시한다 (`10~11자리, 예: 010-1234-5678`).
- **UI 안내 문구 개선 (`MemberProfileModal.tsx:484-490`):**
  - 전화번호 입력 필드 placeholder 또는 하단 도움말에 `initialData.phoneLast4 && !initialData.phone`인 경우 안내를 표시한다:
    `기존 번호(뒷자리: ****-${initialData.phoneLast4})가 보존됩니다. 변경하려면 전체 11자리를 입력하세요.`
- **단위 테스트 추가 (`src/components/MemberProfileModal.test.tsx`):**
  - 과거 4자리 단원(`phone: '', phoneLast4: '1234'`)이 전화번호를 입력하지 않고 파트나 상태만 변경하여 제출했을 때, 유효성 검사를 통과하고 `onSave`에 기존 `phoneLast4: '1234'`가 온전히 전달되는지 검증하는 테스트 케이스 작성.

---

### T3. 관리자 세션 만료 에러 감지 및 동기화 UX 개선
- **대상 파일:** `src/services/sheets.ts:2310-2370`, `src/services/backend/supabaseBackend.ts`
- **변경 지침:**
  1. `sheets.ts:2339`의 `sendToGoogleSheet` 및 `postToGoogleSheet` 리턴 타입에 `code?: string`을 추가한다.
     ```typescript
     public sendToGoogleSheet(...): Promise<{
       success: boolean;
       message?: string;
       code?: string;
       existingMemberId?: string;
       boundDeviceId?: string;
       data?: unknown;
     }>
     ```
  2. `sheets.ts:2310`의 `syncInBackground`에서 `result.success === false` 처리 시 `result.code`를 확인한다:
     ```typescript
     if (result.code === 'ADMIN_AUTH_REQUIRED') {
       this.emitNotice(
         `write:${action}`,
         `[${label}] 관리자 세션이 만료되었습니다. 다시 로그인한 후 변경해 주세요.`
       );
     } else {
       this.emitNotice(
         `write:${action}`,
         `[${label}] 저장하지 못했어요. 네트워크를 확인하고 다시 시도해 주세요. 화면은 시트에 저장된 상태로 되돌립니다.`
       );
     }
     void this.refreshRemoteData({ force: true });
     ```
  3. `src/components/AdminDashboard.tsx` 등 관리자 화면에서 관리자 토큰 삭제 또는 세션 만료 이벤트 수신 시 안전하게 로그인 모달을 다시 띄우거나 관리자 모드 만료를 안내할 수 있는 처리 점검.
- **단위 테스트 추가 (`src/services/sheetsSync.test.ts` / `src/services/sheets.test.ts`):**
  - `sendToGoogleSheet`가 `{ success: false, code: 'ADMIN_AUTH_REQUIRED' }`를 반환했을 때, `syncInBackground`가 관리자 세션 만료 전용 공지 메시지를 `emitNotice`로 방출하는지 검증.

---

### T4. 전체 빌드 센서(Green Bar) 및 회귀 검증
- **검증 명령어 순서:**
  1. `npm run typecheck` (TypeScript 정적 타입 검사)
  2. `npm run lint` (린터 검사)
  3. `npm test` (전체 유닛 테스트 통과 확인)
  4. `BASE_REF=origin/main ./scripts/ci/guards.sh` (반복 실수 방지 CI 가드 검사)
  5. `bash scripts/ci/db-check.sh` (빈 PostgreSQL 환경 마이그레이션 적용 및 SQL 테스트 검증)

---

## 4. 데이터 무결성 및 시스템 불변식 (Invariants Verification)

1. **이벤트 소싱 및 Append-Only 원천 이력 보존:**
   - 단원 상태 이력은 덮어쓰기나 임의 삭제 없이, 기간 마감(`endDate`) 및 신규 추가(`startDate`)로 축적된다.
   - 단원 출석 쿼럼(과거 출석률) 계산 시 과거 시점의 상태(`getEffectiveMemberStatus`)가 영구 보존된다.
2. **KST 시간대 보존:**
   - 날짜 및 시각 문자열 생성 시 반드시 KST 기준(`Asia/Seoul`)을 적용한다 (`to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD')`).
3. **스키마 하위 호환성 (Zero-Downtime Migration):**
   - 기존 `fn_update_member` 호출 클라이언트(모바일 단원 앱, 이전 빌드)와의 시그니처(`p_payload jsonb`) 호환성을 100% 유지한다.
   - `historyItem`이 없는 페이로드가 전달되어도 에러 없이 기존처럼 단원 기본 정보가 업데이트된다.
4. **400줄 이하 파일 유지 및 모바일 터치 타깃 44px 이상 유지:**
   - 수정 대상 파일이 규칙 한도를 초과하지 않도록 컴포넌트 크기 관리.

---

## 5. 자가 점검표 (Self-Audit vs `.agents/rules/recurring-mistakes.md`)

- [x] **R1 (DB 이름):** `members`, `member_status_history`, `fn_update_member`, `fn_get_kst_now_string` 등 실제 존재하는 객체명만 사용하였는가? (grep 확인 완료)
- [x] **R2 (운영 DB 직접 실행 금지):** 마이그레이션 파일과 검증 테스트 스크립트 작성 계획으로만 수립하였는가?
- [x] **R3 (실행하지 않은 결과 쓰지 않기):** 추정이나 가상의 URL/결과를 배제하고 코드 기반 사실만 기술하였는가?
- [x] **R4 (SQL 복사 원본 명시):** `supabase/migrations/20261119000001_rpc_functions.sql:583-603` 복사 원본과 diff 방식을 명시하였는가?
- [x] **R5 (오류 숨김 금지):** `as any`, `@ts-ignore` 등을 배제하고 명시적 인터페이스 확장을 계획하였는가?
- [x] **R6 (실제 결과 검사):** 테스트가 호출 여부가 아닌 실제 저장/마감된 데이터 값을 검사하도록 설계되었는가?
- [x] **R11 (출결 계산 함수 재사용):** `getEffectiveMemberStatus`의 기존 불변식을 보존하도록 설계되었는가?
- [x] **R12 (KST 시간대):** SQL 및 코드의 시각 처리에 KST(`Asia/Seoul`)를 명시하였는가?
