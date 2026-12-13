# Plan 26 — 단원 PIN 인증 · 초대 코드 가입 · 개인정보 관리 및 최소 공개

> 상태: **확정 (2026-12-13 사용자 합의 완료)**.
> 운영 DB 적용은 리뷰어(Claude)가 한다. 개발 에이전트는 `supabase/migrations/*.sql` 파일만 커밋한다.
> 구현은 **3개 Phase(PR 3건)**로 나누어 안전하게 반영한다: **Phase 1 (DB·서비스 기반, 동작 불변)** → **Phase 2 (단원·마스터 관리자 UI + 개인정보 관리하기 + 개인정보 동의)** → **Phase 3 (쓰기 RPC 토큰 검사 + 전화번호·기기ID 차단, 스위치 제어)**.

## 0. 한눈에 보기

- **기존 단원 인증**: 새 아이디/비밀번호 계정을 만들지 않고, 기존 `members` 행에 **6자리 숫자 PIN**을 붙인다. 시도 횟수 제한(15분 내 5회 실패 시 잠금)으로 보완한다.
- **기존 단원 전환 동선**: 이미 로그인(기기 프로필 보유)된 PIN 미설정 단원에게는 **알림/소식 배지 + 팝업("새 PIN을 설정해 주세요")**이 뜨고, 누르면 내 활동([`ProfileTab.tsx`](file:///home/antigravity/leejy9/moonchoir-rollbook/src/components/ProfileTab.tsx))의 **개인정보 관리하기**로 연결된다.
- **개인정보 관리하기 (보안 순서 엄수)**:
  - **PIN 미설정 상태**: 이름·연락처·성별·입단일자 수정은 잠기고 **PIN 설정(+개인정보 수집·이용 1회 동의)만 먼저** 할 수 있다.
  - **PIN 설정 + 로그인(세션 토큰) 완료 후**: **이름, 연락처, 성별(`gender`), 입단일자(`joined_at`), PIN 변경**을 직접 수정할 수 있다.
- **신규 가입**: 운영진 승인 대기 없이 **초대 코드 방식**(기본 1회용, 필요 시 마스터 관리자가 다회용·만료일 지정 가능, 기본 상태 `'준단원'`). 초대 코드 발급·관리는 **마스터 관리자 페이지(`SuperAdminDashboard`, `super` 티어)**에서 한다. 가입 화면에 **개인정보 수집·이용 안내 및 동의**를 포함한다.
- **로그인 전 화면**: **로그인 필수 유지** (읽기 전용 화면 제공 안 함).
- **PIN 분실**: Plan 26에서는 최소한의 **"PIN 초기화 요청"**(이름+전화번호 입력 → 마스터/운영진 화면에 요청 표시, 도배 제한)만 넣는다.
- **다음 작업 메모**: **마음의 편지함(운영진 익명/기명 건의 + 개발자 오류 제보)**은 Plan 27 후보로 분리하여 [GitHub Issue #74](https://github.com/leejy9/moonchoir-rollbook/issues/74) 및 `docs/plans/19_post_v3_memo.md`에 기록했다.

---

## 1. 확인된 보안 문제 (코드로 확인함)

| # | 문제 | 근거 (`파일:행`) | 위험도 | 해결 Phase |
|---|---|---|---|---|
| S1 | 누구나 `members` 전체의 전화번호(`phone`)를 읽는다. | `20261119000000_schema_and_tables.sql:237` (`using (true)`), `20261128010000_fix_rpc_sync_phase3.sql:740-776` (`'phone', m.phone`) | **높음** | Phase 3 |
| S2 | 투표·댓글·출석·반응 RPC가 클라이언트의 `memberId`를 검증 없이 신뢰한다. | `fn_submit_rsvp` (`20261128000000...:187`), `fn_add_comment` (`20261128010000...:116`), `fn_record_attendance` (`20261121010000...:14`) | **높음** | Phase 3 |
| S3 | `boundDeviceId`는 공개 메타데이터라 보안 장치가 아니다. | `src/types/rollbook.ts:83`, `20261128010000...:16-100` | **높음** | Phase 1~3 |
| S4 | `fn_bind_existing_member`에 실패 횟수 제한이 없다. | `20261128010000_fix_rpc_sync_phase3.sql:16-100` | **높음** | Phase 1~3 |
| S5 | 신규 가입이 이름+전화만으로 즉시 생성된다(코드 없음). | `20261128000000_fix_rpc_contracts_phase1.sql:14-105` | 중간 | Phase 1~3 |
| S6 | 관리자 PIN·세션·실패 제한은 이미 안전하다. **단원 인증에 그대로 재사용한다.** | `20261121000000_security_hardening.sql:27-117` | 참고 | Phase 1 |

---

## 2. 기존 코드 계약 표 (이번 세션에서 직접 열어 확인)

| 이름 | 정의 위치 (`파일:행`) | 매개변수 / 반환 | 이번 작업과의 관계 |
|---|---|---|---|
| `members` 테이블 | `20261119000000_schema_and_tables.sql:10-25` | `id, name, part, phone_last4, phone, role, status, joined_at, member_status, note, bound_device_id, bound_device_at, merged_into_id` | **열 추가만**: `gender`, `pin_hash`, `pin_set_at`, `pin_must_reset`, `privacy_agreed_at`. 기존 열 삭제·변경 금지 |
| `idx_members_active_name_phone` | 같은 파일 `:28-30` | `trim(name), regexp_replace(phone, '[^0-9]', '', 'g')` where `status in ('ACTIVE','INACTIVE')` | 로그인 식별자 및 개인정보 수정 시 중복 검사 기준 |
| `admin_sessions` / `fn_admin_token_hash` / `fn_check_admin_token` | `20261121000000_security_hardening.sql:27, 49, 93` | `(p_token text, p_min_tier text default 'admin') => boolean` | 단원 세션(`member_sessions`)이 동일 해시 패턴 재사용. 마스터 전용 RPC는 `p_min_tier = 'super'` |
| `auth_failures` / `fn_auth_is_locked` / `fn_auth_record_failure` | 같은 파일 `:37, 57, 67` | `(p_kind text, p_max integer) => boolean` (15분 창) | `member:<id>`, `invite_code`, `pin_reset` 종류로 재사용 |
| `fn_get_kst_now_string` | `20261119000001_rpc_functions.sql:8` | `() => text` (KST 시각 문자열) | `pin_set_at`, `privacy_agreed_at` 등에 재사용 |
| `fn_register_and_bind_member` (+`__impl`) | `20261128000000_fix_rpc_contracts_phase1.sql:14, 107` | `(p_payload jsonb) => jsonb` | Phase 3에서 `memberAuthEnforced=true`면 거절(초대 코드 가입으로 안내) |
| `fn_bind_existing_member` | `20261128010000_fix_rpc_sync_phase3.sql:16` | `(p_payload jsonb) => jsonb` | Phase 3에서 `memberAuthEnforced=true`면 거절(PIN 로그인으로 안내) |
| `fn_get_initial_snapshot` | `20261128010000_fix_rpc_sync_phase3.sql:740` | `() => jsonb` (P3에서 `p_admin_token text default null` 오버로드 또는 `fn_admin_get_members_private` 분리) | Phase 1: `gender`, `hasPin`, `pinMustReset`, `privacyAgreedAt`만 추가(**`pin_hash` 절대 미포함**). Phase 3: 스위치 on 시 `phone`, `boundDeviceId` 제거 |
| `members` SELECT RLS | `20261119000000_schema_and_tables.sql:237` | `for select using (true)` | Phase 3에서 제거(스냅샷/관리자 RPC로만 읽기) |
| `ProfileSettingsSection` | `src/components/profile/ProfileSettingsSection.tsx` | 내 활동 설정 섹션 | "개인정보 관리하기" 진입점 추가 |
| `SuperAdminDashboard` | `src/components/admin/SuperAdminDashboard.tsx:778` | 마스터 관리자 탭(`DEVICES` 등) | 초대 코드 발급/관리 + PIN 현황·초기화 요청 처리 탭 추가 |
| `src/services/auth.ts` | `src/services/auth.ts:61-106` | `getBoundDeviceProfile`, `bindDeviceProfile`, `updateBoundDeviceProfile` | `BoundDeviceProfile`에 선택적 `sessionToken?: string` 추가(하위 호환) |
| `src/services/sheets.ts` | `src/services/sheets.ts` | 단일 백엔드 어댑터 | 로직을 쌓지 않고 새 `src/services/memberAuth.ts`로 분리, 얇게 위임 |
| DB CI 검증 | `scripts/ci/db-check.sh` | `supabase/migrations/*.sql` 1회+멱등 재실행 + `supabase/tests/*.sql` 실행 | 새 마이그레이션마다 `supabase/tests/member_auth_*.sql` 검증 스크립트 추가 |

---

## 3. 데이터 및 RPC 설계

### Phase 1 마이그레이션: `supabase/migrations/20261213000000_member_auth_p1.sql` (추가 전용, 기존 동작 불변)

1. **`members` 열 추가 (`add column if not exists`)**:
   - `gender text default ''` (자유 문자열, 닫힌 enum 금지)
   - `privacy_agreed_at text default ''` (KST 문자열)
   - **주의**: Phase 1 시점에는 `members`에 `Allow read members (using true)` 정책이 열려 있으므로 `pin_hash`·`pin_set_at`·`pin_must_reset`은 `members`에 두지 않고 아래 잠금 테이블 `member_credentials`로 분리한다.
2. **새 테이블 (모두 RLS 활성화 + `revoke all from public, anon, authenticated`)**:
   - `member_credentials (member_id text primary key references members(id) on delete cascade, pin_hash text not null default '', pin_set_at text not null default '', pin_must_reset boolean not null default false, updated_at timestamptz not null default now())` — pgcrypto `crypt(pin, gen_salt('bf', 10))`, **절대 클라이언트에 반환하지 않음**.
   - `member_sessions (token_hash text primary key, member_id text not null references members(id) on delete cascade, created_at timestamptz not null default now(), last_used_at timestamptz not null default now(), expires_at timestamptz not null)`
     - 60일 슬라이딩 만료, 180일 절대 만료.
   - `member_invite_codes (id text primary key, code_hash text not null unique, code_hint text not null default '', max_uses integer not null default 1 check (max_uses >= 1), used_count integer not null default 0, default_member_status text not null default '준단원', note text not null default '', expires_at timestamptz, revoked_at timestamptz, created_at timestamptz not null default now())`
     - 기본 1회용(`max_uses = 1`). 마스터 관리자가 필요 시 다회용·만료일 지정 가능. `code_hint`는 앞 2자리+`*` 등 식별용 표시만(원문 미저장).
   - `member_claim_codes (id bigserial primary key, member_id text not null references members(id) on delete cascade, code_hash text not null, expires_at timestamptz not null, used_at timestamptz, failed_attempts integer not null default 0, created_at timestamptz not null default now())`
     - 기존 단원 `code_only` 전환 후 또는 PIN 초기화 후 일회용 6자리 코드(24시간 유효, 5회 실패 시 폐기).
   - `member_pin_reset_requests (id bigserial primary key, member_id text references members(id) on delete set null, input_name text not null, input_phone_last4 text not null default '', status text not null default 'PENDING', created_at timestamptz not null default now(), resolved_at timestamptz, resolved_note text default '')`
     - PIN 분실 시 최소한의 초기화 요청 기록 (`status`는 열린 문자열 `'PENDING'`/`'RESOLVED'`/`'DISMISSED'`).
3. **내부 헬퍼 함수 (모두 `revoke all ... from public, anon, authenticated`)**:
   - `fn_member_token_hash(p_token text) returns text` — SHA-256 hex (`fn_admin_token_hash` 동일 방식)
   - `fn_issue_member_session(p_member_id text) returns jsonb` — 32바이트 랜덤 hex 토큰 발급, 만료 세션 정리
   - `fn_check_member_token(p_token text) returns text` — 유효하면 `member_id` 반환 + 슬라이딩 연장, 무효면 `null`
   - `fn_resolve_member_alias_ids(p_member_id text) returns text[]` — 해당 대표 `member_id` + `merged_into_id = p_member_id`인 별칭 ID 집합 반환(병합 계정 정합성)
   - `fn_is_valid_pin_format(p_pin text) returns boolean` — `p_pin ~ '^[0-9]{6}$'`
4. **단원용 공개 RPC (`security definer`, `set search_path = public, extensions`, `grant execute ... to anon, authenticated`)**:
   - `fn_member_login(p_payload jsonb)`
     - 입력: `{ name, phone, pin }`
     - `status in ('ACTIVE','INACTIVE')`에서 이름+정규화 전화 일치 단원 탐색(없거나 PIN 미설정이면 `auth_failures` 기록 후 통일된 오류 메시지: `"이름, 전화번호 또는 PIN이 일치하지 않습니다."`)
     - `fn_auth_is_locked('member:' || v_id, 5)` 검사 → 잠기면 `"PIN 입력 횟수를 초과했습니다. 15분 후 다시 시도해 주세요."`
     - `pin_must_reset = true`이면 `"운영진에 의해 PIN 초기화가 필요합니다. 새 PIN을 설정해 주세요."` + `code: 'PIN_RESET_REQUIRED'`
     - `crypt(pin, pin_hash) = pin_hash` 일치 시 세션 발급 + `{ success: true, token, member: { id, name, part, phoneLast4, gender, joinedAt, memberStatus, hasPin: true, privacyAgreedAt } }` 반환.
   - `fn_member_claim_pin(p_payload jsonb)`
     - 입력: `{ name, phone, pin, claimCode?, privacyAgreed: boolean }`
     - `privacyAgreed !== true`이면 거절. PIN 6자리 검증.
     - `app_config.memberClaimMode`(기본 `'open'`, 전환 시 `'code_only'`) 확인.
     - 이미 `pin_hash <> ''`이고 `pin_must_reset = false`이면 거절(`"이미 PIN이 설정되어 있습니다. 잊으셨다면 PIN 초기화를 요청해 주세요."`).
     - `code_only`이거나 `pin_must_reset = true`인 경우 유효한 `member_claim_codes` 일치 필수(실패 시 `failed_attempts + 1`, 5회 시 폐기).
     - 성공 시 `pin_hash = crypt(...)`, `pin_set_at = fn_get_kst_now_string()`, `pin_must_reset = false`, `privacy_agreed_at = coalesce(nullif(privacy_agreed_at,''), fn_get_kst_now_string())`, 기존 세션 폐기 후 새 세션 발급.
   - `fn_member_signup_with_invite(p_payload jsonb)`
     - 입력: `{ inviteCode, name, phone, part, gender?, pin, privacyAgreed: boolean }`
     - `fn_auth_is_locked('invite_code', 5)` 검사. `privacyAgreed !== true` 거절. PIN 6자리·이름·전화(10~11자리) 검증.
     - 초대 코드 해시 검증(`revoked_at is null`, 만료 전, `used_count < max_uses`). 실패 시 `auth_failures('invite_code')` 기록.
     - **중복 선검사(코드 소진 전)**: 같은 이름+정규화 전화의 `ACTIVE`/`INACTIVE` 단원이 이미 있으면 **코드를 소진하지 않고** `code: 'ALREADY_MEMBER'`로 거절(`"이미 등록된 단원입니다. PIN 설정으로 이동해 주세요."`).
     - 통과 시 `used_count = used_count + 1` 원자적 증가 + `members` INSERT(`member_status = v_invite.default_member_status`, `role = 'MEMBER'`, `status = 'ACTIVE'`, `pin_hash`, `pin_set_at`, `privacy_agreed_at`, `gender`) + 세션 즉시 발급.
   - `fn_member_update_profile(p_payload jsonb)`
     - 입력: `{ memberToken, name?, phone?, gender?, joinedAt?, currentPin?, newPin? }`
     - **토큰 필수**: `fn_check_member_token(memberToken)`으로 본인 `v_member_id` 확인. 무효면 `code: 'MEMBER_AUTH_REQUIRED'`.
     - **PIN 미설정 단원 차단**: `pin_hash = ''` 또는 `pin_must_reset = true`면 거절(`"PIN을 먼저 설정해 주세요."`).
     - `name`/`phone` 변경 시 `idx_members_active_name_phone` 충돌 선검사(다른 `ACTIVE`/`INACTIVE` 단원과 겹치면 거절). `phone` 변경 시 `phone_last4`도 자동 동기화.
     - `joinedAt` 변경 시 `YYYY-MM-DD` 형식 검증(`^\d{4}-\d{2}-\d{2}$`).
     - `newPin` 변경 시 `currentPin` 검증 필수(틀리면 `auth_failures` 기록), 일치 시 `pin_hash` 갱신 + 다른 기기 세션 정리 후 현재 세션 유지(또는 새 토큰 발급).
   - `fn_member_request_pin_reset(p_payload jsonb)`
     - 입력: `{ name, phone }`
     - `fn_auth_is_locked('pin_reset', 5)` 검사. 이름+전화 일치 시 해당 `member_id` 연결, 불일치해도 요청 남용 방지를 위해 동일한 성공 안내 반환(`"초기화 요청이 접수되었습니다. 운영진 확인 후 안내해 드립니다."`, 단원 존재 여부 노출 방지).
   - `fn_member_logout(p_payload jsonb)` / `fn_member_session_check(p_payload jsonb)`
5. **마스터 관리자(`super`) 전용 RPC (`fn_check_admin_token(token, 'super')`)**:
   - `fn_super_create_invite_code(p_payload jsonb)` — 8자리 대문자+숫자(혼동 문자 `0/O/1/I` 제외) 랜덤 코드 생성, 해시만 저장하고 **생성 직후 1회만 원문 반환**, `maxUses`(기본 1), `expiresInDays`(기본 7), `defaultMemberStatus`(기본 `'준단원'`), `note`.
   - `fn_super_list_invite_codes(p_payload jsonb)` — 목록 조회(`codeHint`, `maxUses`, `usedCount`, `defaultMemberStatus`, `expiresAt`, `revokedAt`, `note`, `createdAt`).
   - `fn_super_revoke_invite_code(p_payload jsonb)` — 코드 즉시 폐기(`revoked_at = now()`).
   - `fn_super_list_pin_status(p_payload jsonb)` — 단원별 PIN 설정 여부, `pinSetAt`, `pinMustReset`, 대기 중인 `member_pin_reset_requests` 목록.
   - `fn_super_reset_member_pin(p_payload jsonb)` — 대상 단원의 `pin_hash = ''`, `pin_must_reset = true`, `member_sessions` 전부 삭제, 일회용 `claimCode`(6자리 숫자, 24시간) 자동 발급 후 원문 1회 반환, 관련 `PENDING` 초기화 요청을 `'RESOLVED'`로 갱신.
   - `fn_super_issue_claim_code(p_payload jsonb)` — 미설정 단원용 일회용 6자리 코드 발급(원문 1회 반환).
6. **스냅샷 확장 (Phase 1 — 기존 필드 유지)**:
   - `fn_get_initial_snapshot()` (복사 원본: `20261128010000_fix_rpc_sync_phase3.sql:740`)에서 `members m left join member_credentials mc on mc.member_id = m.id`로 `'gender', m.gender`, `'hasPin', (coalesce(mc.pin_hash, '') <> '')`, `'pinMustReset', coalesce(mc.pin_must_reset, false)`, `'privacyAgreedAt', m.privacy_agreed_at`만 추가. **`pin_hash`는 절대 넣지 않는다.**

### Phase 3 마이그레이션: `supabase/migrations/20261213010000_member_auth_enforce.sql` (스위치 제어)

- `app_config.memberAuthEnforced` (기본 `'false'`).
- 단원 쓰기 RPC(`fn_submit_rsvp`, `fn_cancel_rsvp`, `fn_add_comment`, `fn_edit_comment`, `fn_delete_comment`, `fn_add_reaction`, `fn_mark_seen`, `fn_get_seen_state`, `fn_record_attendance`)가 `memberAuthEnforced = 'true'`일 때:
  - 유효한 `adminToken`이 있으면 기존처럼 통과(운영진 대리 기능 보존).
  - 그렇지 않으면 `memberToken` 검증 → 반환된 `v_token_member_id`가 요청의 `memberId`이거나 `fn_resolve_member_alias_ids(v_token_member_id)`에 포함돼야 통과. 실패 시 `{ success: false, code: 'MEMBER_AUTH_REQUIRED', message: '다시 로그인해 주세요.' }`.
- `fn_bind_existing_member`, `fn_register_and_bind_member`: `memberAuthEnforced = 'true'`면 거절하고 PIN 로그인/초대 코드 가입으로 안내.
- `fn_admin_get_members_private(p_payload jsonb)`: `admin` 이상 토큰 확인 후 `phone`, `boundDeviceId` 포함 단원 목록 반환.
- `fn_get_initial_snapshot()`: `memberAuthEnforced = 'true'`일 때 `phone`, `boundDeviceId`를 빈 문자열로 마스킹.
- `members` 테이블의 `Allow read members` 정책(`using (true)`) 제거는 **스위치를 켠 직후(또는 별도 소형 마이그레이션)** 적용하되, 앱 전체가 `fn_get_initial_snapshot` + `fn_admin_get_members_private`로 전환된 상태인지 CI·코드 grep으로 확인한다.

---

## 4. 화면 설계 (Phase 2, 390×844 모바일 기준, 터치 ≥44px)

1. **로그인 전 진입 (`BindingModal` 개편 — 로그인 필수 유지)**:
   - **첫 선택**: `이미 단원이에요 (PIN 로그인)` / `초대 코드로 신규 가입` / 작은 링크 `PIN을 처음 만드는 기존 단원`.
   - **PIN 키패드**: 6칸 점 표시 + 4×3 숫자 키패드(버튼 높이 ≥56px) + 접근성용 숨김/호환 입력.
   - **PIN 로그인**: 이름 + 전화번호 + PIN 6자리. 하단에 `PIN을 잊었어요` → 이름+전화번호 입력 후 `PIN 초기화 요청` 전송.
   - **초대 코드 신규 가입 (3단계)**:
     1. 초대 코드 입력 (마스터 관리자에게 받은 코드)
     2. 이름 · 전화번호 · 파트(기존 동적 파트 목록 + 직접입력 허용) · 성별(선택, 자유입력/선택) · PIN 6자리 2회
     3. **개인정보 수집·이용 안내 및 동의**: 수집 항목(이름, 전화번호, 파트, 성별), 목적(출석 확인·운영진 연락), 위치정보(출석 체크 시점만 사용·미저장), 보관·삭제 문의 안내 → 체크 후 `가입 완료` → 즉시 로그인.
2. **기존 단원 전환 알림 → 개인정보 관리하기**:
   - 이미 기기 프로필이 있는 단원 중 `hasPin === false`이면:
     - 홈/상단 알림 배지(및 1회 안내 팝업)로 **"새 PIN을 설정해 주세요"** 표시.
     - 클릭 시 내 활동(`ProfileTab`)의 **개인정보 관리하기 시트**로 바로 이동.
   - **개인정보 관리하기 시트 (`MemberProfileSheet.tsx`)**:
     - **PIN 미설정 상태**: 상단에 "보안을 위해 PIN을 먼저 설정해 주세요" 안내 + 개인정보 수집·이용 동의 체크 + 6자리 PIN 2회 입력만 활성화. 이름·연락처·성별·입단일자 필드는 읽기 전용(잠금 표시).
     - **PIN 설정 및 로그인 완료 상태**: 이름, 연락처, 성별, 입단일자(`YYYY-MM-DD`), PIN 변경(현재 PIN + 새 PIN 2회) 모두 수정 가능. 저장 후 `sheetsService.getMembers(true)` 등으로 최신 목록 재조회 + 기기 프로필 동기화.
3. **마스터 관리자 페이지 (`SuperAdminDashboard`)**:
   - **초대 코드 관리 탭**: 새 코드 발급(1회용 기본 / 다회용 횟수 / 만료일 / 기본 상태 `'준단원'` / 메모) → 발급 직후 복사 버튼으로 1회 표시, 활성/만료/소진 목록, 즉시 폐기 버튼.
   - **PIN · 초기화 요청 탭**: PIN 설정률(`설정 N / 전체 M`), 대기 중인 초기화 요청 목록, 단원별 "PIN 초기화 + 일회용 코드 발급" 및 "미설정 단원 코드 발급" 버튼(발급된 6자리 코드 복사 지원).

---

## 5. 티켓 목록 및 Phase 분할

| Phase | 티켓 | 범위 |
|---|---|---|
| **Phase 1 (PR 1)** | T1 | `supabase/migrations/20261213000000_member_auth_p1.sql` + `supabase/tests/member_auth_p1_check.sql` (빈 PG + 멱등성 + 권한/실패제한/중복/세션 검증) |
| **Phase 1 (PR 1)** | T2 | `src/types/rollbook.ts` (`gender`, `hasPin`, `pinMustReset`, `privacyAgreedAt`, `sessionToken`), `src/services/memberAuth.ts`, `src/services/auth.ts`, `src/services/sheets.ts` 얇은 위임 + 단위 테스트 |
| **Phase 2 (PR 2)** | T3 | PIN 키패드(`PinKeypad.tsx`), 로그인/첫 PIN 설정/PIN 초기화 요청 흐름, 기존 단원 알림 배지→개인정보 관리하기 연결 |
| **Phase 2 (PR 2)** | T4 | 초대 코드 신규 가입 3단계(개인정보 동의 포함) + 내 활동 `MemberProfileSheet.tsx` (PIN 선설정 잠금 → 설정 후 이름·연락처·성별·입단일·PIN 수정) |
| **Phase 2 (PR 2)** | T5 | `SuperAdminDashboard` 초대 코드 발급·관리 탭 + PIN 현황·초기화 요청 처리 탭 |
| **Phase 3 (PR 3)** | T6 | `supabase/migrations/20261213010000_member_auth_enforce.sql` + `supabase/tests/member_auth_enforce_check.sql` (스위치 기반 쓰기 RPC 토큰 검사, 스냅샷 마스킹, `fn_admin_get_members_private`) + 클라이언트 `memberToken` 전송 및 `MEMBER_AUTH_REQUIRED` 처리 |

---

## 6. 경계 예시 (입력 → 기대 결과)

1. **PIN 미설정 단원이 개인정보 수정 시도**: `fn_member_update_profile` 호출 시 토큰이 없거나 `pin_hash = ''` → 거절(`MEMBER_AUTH_REQUIRED` 또는 `"PIN을 먼저 설정해 주세요"`), DB 변경 없음.
2. **PIN 로그인 5회 연속 실패**: 6번째 시도는 올바른 PIN을 넣어도 15분 잠금으로 거절(`auth_failures` kind `member:<id>`).
3. **이미 등록된 단원이 초대 코드로 가입 시도**: 이름+전화번호 일치 → **초대 코드 `used_count` 증가하지 않음**, `code: 'ALREADY_MEMBER'` 반환.
4. **1회용 초대 코드 2번째 사용 시도**: 1회 사용 후 `used_count = max_uses` → 거절(`"사용 횟수가 소진된 초대 코드입니다."`).
5. **개인정보 수정에서 다른 단원과 이름+전화번호 충돌**: `fn_member_update_profile`이 사전 검사로 거절, 기존 값 유지.
6. **입단일자 잘못된 형식(`"2026/12/13"` 등)**: `fn_member_update_profile`이 `YYYY-MM-DD` 정규식 검증으로 거절.
7. **병합된 단원(`status = 'MERGED'`) 로그인 시도**: 제외되어 로그인 불가. 대표 단원으로 로그인 후 별칭 ID로 기록된 과거 투표 취소(Phase 3) → `fn_resolve_member_alias_ids`로 본인 확인 통과.
8. **스위치 `memberAuthEnforced = 'false'` 상태(Phase 1~2)**: 기존 클라이언트의 토큰 없는 출석/투표/댓글 모두 정상 동작(무중단 전환).

---

## 7. 끝에서 끝까지 손계산 (초대 코드 신규 가입 → 개인정보 수정)

1. 마스터 관리자가 `fn_super_create_invite_code({ adminToken, maxUses: 1, defaultMemberStatus: '준단원' })` 호출 → 서버가 `super` 토큰 확인 → 코드 `K7M3P9Q2` 생성 → `member_invite_codes`에 `sha256('K7M3P9Q2')`, `max_uses=1`, `used_count=0`, `default_member_status='준단원'` 저장 → 원문 1회 반환.
2. 신입 단원이 `fn_member_signup_with_invite({ inviteCode: 'K7M3P9Q2', name: '박새봄', phone: '010-9876-5432', part: '알토', gender: '여성', pin: '482910', privacyAgreed: true })` 호출 → 해시 일치·미소진 확인 → 중복 없음 확인 → `used_count`를 `1`로 증가 → `members`에 `member_status='준단원'`, `gender='여성'`, `pin_hash=crypt(...)`, `privacy_agreed_at=<KST>` 저장 → `member_sessions`에 토큰 해시 저장 후 원문 토큰 반환.
3. 신입 단원이 내 활동 → 개인정보 관리하기에서 `joinedAt: '2026-12-01'`로 수정 → `fn_member_update_profile({ memberToken, joinedAt: '2026-12-01' })` → 토큰 유효 & `pin_hash <> ''` 확인 → `YYYY-MM-DD` 검증 통과 → `members.joined_at = '2026-12-01'` 갱신.

---

## 8. 중단 조건

- 기존 테이블(`members`, `rsvp_votes` 등)의 기존 열 삭제·타입 변경이 필요해질 때.
- 기존 RPC 최신 정의가 계약 표의 파일·행에 없을 때(복사 원본 불일치).
- `scripts/ci/db-check.sh`의 1회차·2회차(멱등성)·검증 스크립트 중 하나라도 실패할 때.
- `pin_hash`나 `code_hash`가 어떤 RPC 응답·스냅샷·로그에라도 노출될 가능성이 발견될 때.
- 새 파일 400줄 초과(R20), `src/index.css` 순증 40줄 초과(R21), `any`/lint 비활성화 등 반복 실수 규칙 위반.
