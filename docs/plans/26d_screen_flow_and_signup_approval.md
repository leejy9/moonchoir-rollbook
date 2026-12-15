# Plan 26d — 화면 전환식 흐름, 일반 PIN 입력칸, 가입 신청·승인

> 상태: **확정 초안 (2026-12-16 사용자 피드백 반영, spec-audit 반영본)**. 기준 브랜치: `main` `226c15d`(26c 전부 머지·운영 적용·배포 완료).
> 운영 DB 적용은 리뷰어(Claude)가 한다. 개발 에이전트는 `supabase/migrations/*.sql` 파일만 커밋한다(AGENTS.md §2).
> 시작 전 `.agents/rules/recurring-mistakes.md`를 읽고, 티켓마다 `/spec-check`를 먼저 실행한다. 보고 전 `/report-ready`.

## 0. 사용자 결정과 피드백 (확정)

| 항목 | 결정 |
|---|---|
| 단계 이동 | 지금은 한 팝업·한 카드 안에서 내용만 바뀌어 "페이지가 넘어가는" 느낌이 없다. **한 단계 = 한 화면(전체 화면)**, 다음으로 갈 때 옆으로 밀려 넘어가고, 뒤로 가면 반대로 밀린다. 팝업(시트) 모양은 쓰지 않는다 |
| PIN 입력 | 로그인 화면은 **숫자 키패드를 그리지 않는다.** 아이디·비밀번호 칸처럼 일반 입력칸 하나(점으로 가려짐, 폰에서는 숫자 키보드). (리뷰어 판단: PIN을 만드는 화면도 같은 입력칸으로 통일 — §4 R2) |
| 회원가입 | 초대 코드 입력을 없애고 **가입 신청 → 운영진(최고 관리자 화면)이 수락** |
| PIN 재설정 | 화면 순서: **① 개인정보 동의 → ② 이름·전화번호 → ③ 운영진에게 받은 코드 → ④ 새 PIN → ⑤ 새 PIN 확인 → 완료** |
| PIN 변경(로그인 상태) | 현재 PIN → 새 PIN → 확인, **각각 한 화면** |
| 로그인 후 "PIN 설정하기"에서 연락처가 안 보임 | 오류가 아니라 보안 설계의 결과다(§1-1). 화면에 이유 안내 한 줄을 넣는다 |

### 0-1. 리뷰어가 정한 기본값 (이견 있으면 바꾼다)
- 가입 신청 때 **PIN도 같이 정한다**(신청서에는 PIN의 해시만 저장). 승인되면 그 PIN으로 바로 로그인된다. 승인 전에는 로그인 불가.
- 승인된 단원의 상태는 신청 승인 시 운영진이 고르는 값(기본 `준단원`), 파트·성별은 신청 때 입력한 값.
- 초대 코드 **DB 함수와 최고 관리자 "초대 코드" 탭은 이번에 지우지 않는다**(회원가입 화면에서만 입력을 없앤다). 정리는 나중에.
- 가입 신청 알림(푸시)은 이번에 하지 않는다. 최고 관리자 탭에 **대기 N건 배지**만.

## 1. 현재 동작 (확인한 것)

### 1-1. 연락처가 안 보이는 이유
- 26b 잠금(`20261215000000_members_phone_lockdown.sql`)으로 앱 데이터에는 **전화번호 전체가 내려오지 않는다**(뒷 4자리만).
- 본인 번호는 `fn_member_session_check`가 **로그인 토큰이 있을 때만** 돌려준다(26c R7). 그런데 "처음 PIN 설정" 대상은 아직 PIN이 없어 **토큰이 없다.** 서버는 기기에 저장된 연동 정보(브라우저 값)를 믿을 수 없으므로 번호를 내려줄 수 없다.
- 그래서 `PinSetupSheet`의 전화번호 칸은 비어 있고, **직접 입력한 번호가 명부와 맞는지가 곧 본인 확인**이다(`fn_member_claim_pin`).
- 결론: **고치지 않는다.** PIN 설정을 끝내고 로그인된 뒤에는 개인정보 화면에 번호가 보인다. 대신 번호 칸 아래에 "명부에 등록된 번호를 입력해 주세요. 보안상 저장된 번호는 미리 보여드리지 않습니다." 안내를 넣는다(R9).

### 1-2. 단계가 안 넘어가는 이유
- `PinSetupSheet.tsx`(`step` 상태로 내용만 교체), `PinChangeWizard.tsx`(같은 방식), `PinResetForm.tsx`(상단 알약 탭 두 개)는 모두 **같은 컨테이너 안에서 내용만 바꾼다.** 이동 애니메이션과 "한 화면" 구분이 없다.
- 재설정은 ①요청 ②코드 두 알약이고, 개인정보 동의는 ②단계 안의 `MemberClaimPinForm`(`:78`, `:219-221`)이 받는다. 즉 동의가 **맨 앞이 아니라 코드·PIN 입력 화면 속에 섞여 있다**(사용자 요구와 순서가 다르다).

### 1-3. 기존 코드 계약 표 (직접 연 것)

| 이름 | 위치 | 비고 |
|---|---|---|
| `fn_member_request_pin_reset` | `20261213000000_member_auth_p1.sql:854-899` | `{name,phone}`. 5회/15분(번호별)·30회(전체) 잠금, 항상 같은 성공 메시지. `member_pin_reset_requests`에 저장 |
| `fn_member_claim_pin` | `20261216000000_member_login_by_name.sql:158-` | 재설정 시 `{name,phone,pin,claimCode,privacyAgreed}`. 코드 불일치 `CLAIM_CODE_INVALID`, 이름·번호 불일치 `IDENTITY_MISMATCH` |
| `fn_member_login` | 같은 파일 `:39-` | `{name,pin}`. 초기화 상태면 `PIN_RESET_REQUIRED` |
| `fn_member_signup_with_invite` | 같은 파일 `:454-629` | 이번에 UI에서 쓰지 않는다(함수 유지) |
| `fn_check_admin_token(token,'super')`, `fn_admin_auth_required()` | `20261121000000_security_hardening.sql:93`, `:119` | 최고 관리자 RPC 공통 시작부(`fn_super_list_invite_codes` 참고 `20261213000000_member_auth_p1.sql:1071-1103`) |
| `fn_auth_is_locked(kind,max)` / `fn_auth_record_failure(kind)` | `20261121000000_security_hardening.sql:57`, `:67` | 15분 창 기준 |
| `fn_member_name_count(name, exclude_id)` | `20261216000000_member_login_by_name.sql:20` | 이름 유일성 단일 원천 |
| `fn_pin_policy_violation(pin,last4)` / `fn_pin_policy_error(reason)` | `20261215010000_member_auth_hardening.sql:22`, `:59` | PIN 규칙 |
| `callMemberAuthRpc(config, rpcName, body, adminAuth?)` | `src/services/memberAuth.ts` (슈퍼 함수 예: `superListInviteCodes` ≈`:313`) | 새 RPC 래퍼는 이 패턴을 따른다 |
| 화면 | `BindingModal.tsx`(LOGIN/RESET/SIGNUP/LEGACY), `auth/MemberPinLoginForm.tsx`, `auth/PinResetForm.tsx`, `auth/MemberInviteSignupForm.tsx`, `auth/PinSetupSheet.tsx`, `auth/PinKeypad.tsx`, `profile/PinChangeWizard.tsx`, `hooks/useSheetTransition.ts`, `admin/SuperAdminDashboard.tsx`(탭 `INVITES` `:31`·`:774`·`:1806`) | |

## 2. 데이터 경로

| 데이터 | 원천 → 저장 → 조회 → 화면 |
|---|---|
| 가입 신청 | 신청 화면 → `fn_member_request_signup` → `member_signup_requests`(PIN은 `crypt` 해시) → `fn_super_list_signup_requests` → 최고 관리자 "가입 신청" 탭 |
| 승인 | 탭의 승인 → `fn_super_approve_signup_request` → `members` 행 + `member_credentials`(신청서의 PIN 해시 그대로) 생성, 신청서 `APPROVED` → 다음 동기화에서 명부에 나타남 → 신청자는 이름+PIN으로 로그인 |
| 거절 | → `REJECTED`(행은 남긴다. append-only 원칙) |

## 3. DB (PR-D1)

새 파일 `supabase/migrations/20261217000000_member_signup_requests.sql` (이름은 이보다 뒤여야 한다. 기존 최신 `20261216000000`).

**테이블** `member_signup_requests`
- `id bigserial primary key`, `name text not null`, `phone text not null`(전체 번호, 승인 때 `members.phone`에 복사), `phone_last4 text not null`, `part text not null`, `gender text not null default ''`, `pin_hash text not null`, `privacy_agreed_at text not null`(KST 문자열, `fn_get_kst_now_string()`), `status text not null default 'PENDING'`(`PENDING`/`APPROVED`/`REJECTED`), `member_status text not null default ''`, `member_id text`, `created_at timestamptz not null default now()`, `resolved_at timestamptz`, `resolved_note text not null default ''`.
- RLS 켜고 `revoke all ... from public, anon, authenticated`(`member_pin_reset_requests`와 동일, `20261213000000_member_auth_p1.sql:78-92`).
- 인덱스 `(status, created_at desc)`.
- 상태 값은 코드에서 닫지 않는다: 읽는 쪽은 모르는 값을 만나면 원문 그대로 보여 준다(AGENTS.md §1).

**함수 1** `fn_member_request_signup(p_payload jsonb)` → anon 실행 가능
- 입력 `{name, phone, part, gender?, pin, privacyAgreed}`. 모든 문자열은 `trim`. 전화번호는 숫자만 뽑아 10~11자리.
- 순서: ① 개인정보 미동의 `PRIVACY_REQUIRED` ② PIN 형식 `INVALID_PIN`(`fn_is_valid_pin_format`) ③ 이름·번호·파트 비었거나 번호 자릿수(10~11) 이상 `INVALID_INPUT` ④ **PIN 규칙** `fn_pin_policy_error(fn_pin_policy_violation(pin, 뒷4자리))` — 여기까지는 한도를 소모하지 않는다(약한 PIN을 여러 번 쳐도 잠기지 않게) ⑤ 잠금 확인 `fn_auth_is_locked('signup_phone:'||digits, 3)` 또는 `fn_auth_is_locked('signup_global', 30)` → `RATE_LIMITED`(15분) ⑥ 두 종류 모두 `fn_auth_record_failure`로 기록(통과한 요청마다 소모. 이후 단계의 실패도 소모한다) ⑦ `pg_advisory_xact_lock(hashtext('member_name:'||이름))` 후 `fn_member_name_count(이름) >= 1` **또는** 같은 이름의 `PENDING` 신청이 이미 있으면 → `NAME_TAKEN`. 문구 "같은 이름의 단원이나 신청이 이미 있습니다. 운영진에게 문의해 주세요."(대기 중 신청과 기존 단원을 **구분하지 않는다**: 번호가 같든 다르든 같은 응답, 기존 신청서는 절대 수정하지 않는다) ⑧ 삽입.
- `member_signup_requests`에 **부분 유니크 인덱스** `create unique index if not exists uq_member_signup_pending_name on member_signup_requests (trim(name)) where status = 'PENDING'`. 동시에 두 신청이 들어와도 한쪽은 유니크 위반이 나므로 그 예외를 잡아 `NAME_TAKEN`으로 돌려준다. 거절·승인된 뒤에는 같은 이름으로 **다시 신청할 수 있다**(새 행).
- `phone`에는 클라이언트가 보낸 값을 `trim`만 해서 저장한다(앱은 `formatPhoneNumber`로 보냄). 검증·`phone_last4`는 숫자만 뽑아 계산.
- 한계: 공격자가 15분에 30건(`signup_global`)을 보내면 그 시간 동안 모든 신청이 막힌다(§8에 명시).
- 성공 응답 `{success:true, message:'가입 신청이 접수되었습니다. 운영진이 승인하면 이름과 PIN으로 로그인할 수 있습니다.'}`. 토큰은 주지 않는다.
- 실패 응답 형식은 기존 함수와 같게 `{success:false, code, message}`.

**함수 2** `fn_super_list_signup_requests(p_payload)` — `fn_check_admin_token(..., 'super')` 아니면 `fn_admin_auth_required()`. 반환 `{success:true, requests:[{id, name, phone, part, gender, status, memberStatus, memberId, createdAt, resolvedAt, resolvedNote}]}` **대기(`PENDING`) 전부** + 처리된 건 최근 100건, 최신순. 응답에 `pendingCount`(대기 총 건수)를 함께 준다(배지는 이 값). `pin_hash`는 **절대** 반환하지 않는다. 시각은 `fn_super_list_invite_codes`와 같은 KST ISO 형식(`created_at`, `resolved_at`만. 신청서의 `privacy_agreed_at` 문자열은 반환하지 않는다).

**함수 3** `fn_super_approve_signup_request(p_payload)` — 같은 인증. 입력 `{id, memberStatus?}`. `id`는 숫자(정수 변환 실패·없음 → `{success:false, code:'INVALID_INPUT', message:'신청 ID가 올바르지 않습니다.'}`, 행 없음 → `NOT_FOUND`/'가입 신청을 찾을 수 없습니다.') → `for update`로 신청 행 잠금 → 이미 `PENDING`이 아니면 `{success:false, code:'ALREADY_RESOLVED', message:'이미 처리된 신청입니다.'}` → `pg_advisory_xact_lock(hashtext('member_name:'||이름))` 후 `fn_member_name_count(name) >= 1`이면 `NAME_TAKEN`(신청은 그대로 두고 운영진이 거절) → `memberStatus`는 **검증하지 않고 원문 보존**(빈 값이면 `준단원`, AGENTS.md §1) → `members`에 `fn_member_signup_with_invite`(`:454-629`의 INSERT)와 **같은 방식**으로 행 생성(id `mem_YYYYMMDDHH24MISS_<hex6>`, role `MEMBER`, status `ACTIVE`, `joined_at` 오늘, `member_status` = 입력값 → 없으면 `준단원`, gender, `privacy_agreed_at` = 신청서 값) → `member_credentials`에 `pin_hash` 복사(`pin_must_reset=false`, `pin_set_at` 지금 KST) → 신청서 `APPROVED`, `member_id`, `resolved_at` → `{success:true, memberId}`.

**함수 4** `fn_super_reject_signup_request(p_payload)` — 같은 인증. 입력 `{id, note?}`(`note`는 `trim` 후 200자까지만 저장, 넘으면 잘라 저장). `id` 오류·없음은 함수 3과 같은 코드·문구. `PENDING`만 `REJECTED`로. 아니면 `ALREADY_RESOLVED`(문구 동일). 행은 지우지 않는다. 승인·거절 응답에도 `pin_hash`는 없다.

- **재실행 안전**: `create table if not exists`, `create index/unique index if not exists`, `create or replace function`만 쓴다(`scripts/ci/db-check.sh`가 2회 실행). `supabase/tests/*.sql`은 CI가 전부 돌리므로 파일만 추가하면 된다. `fn_get_kst_now_string()`은 anon 실행권이 없다 — security definer 함수 안에서만 호출하고 grant 목록에 넣지 않는다.
- 네 함수 모두 `security definer set search_path = public, extensions`, 파일 끝에서 `revoke all ... from public; grant execute ... to anon, authenticated;`(기존 공개 RPC와 같은 방식. 인증은 함수 안에서).
- 리뷰어가 운영 적용 후 `anon`이 테이블을 직접 읽지 못하는지 확인한다.
- 검증 스크립트: 기존 `supabase/tests/member_auth_p1_check.sql` 패턴에 맞춰 `supabase/tests/member_signup_requests_check.sql`을 추가하고 CI(빈 PostgreSQL)에서 돌린다. 경계 예시(§5)를 전부 넣는다.

## 4. 화면 규칙

### R1. 전체 화면 단계 이동 (공용)
- 새 컴포넌트 `src/components/auth/StepScreen.tsx`(+ `src/styles/v3/stepScreen.css`, **index.css에 스타일 추가 금지**). 화면 전체를 덮고(`position:fixed; inset:0`, 안전영역 패딩), 위에 **← 뒤로** 버튼(터치 44px 이상)과 `n / 전체` 표시, 아래 본문, 하단에 큰 주 버튼 영역.
- 단계가 바뀌면 방향에 따라 본문이 옆으로 이동한다: 앞으로 = 오른쪽에서 들어옴, 뒤로 = 왼쪽에서 들어옴, 220ms. `prefers-reduced-motion`이면 애니메이션 없이 즉시 교체(`useSheetTransition.ts:5`의 `prefersReducedMotion`은 export되지 않은 지역 함수다 — **export로 바꿔 재사용**한다).
- 호출부는 단계 번호만 바꾸면 되도록 `<StepScreen step={n} total={t} onBack={...} title="...">children</StepScreen>` 형태. 방향은 이전 `step`과 비교해 컴포넌트가 계산한다.
- 이동 직후 첫 입력칸(있으면)에 포커스.
- 팝업(`mc-sheet-*`) 모양은 이 흐름에서 쓰지 않는다. `PinSetupSheet`와 `PinChangeWizard`의 이름은 유지해도 되지만 겉모양은 `StepScreen`이다. `useSheetTransition`은 `MemberProfileSheet`(개인정보 관리 시트)에서 계속 쓴다.
- 파일 400줄 이하(반복 실수 #9). 현재 `PinSetupSheet.tsx`가 366줄이므로 단계별 화면을 별도 파일로 쪼개는 것을 권장.

### R2. PIN 입력칸 (공용)
- 새 컴포넌트 `src/components/auth/PinField.tsx`: `<input type="password" inputMode="numeric" autoComplete="..." maxLength={6} pattern="[0-9]*">` 하나 + 보기/숨기기 토글(44px). 숫자 외 문자는 입력 즉시 제거. `label`·`id`·`autoComplete`(`current-password`/`new-password`)·`disabled`를 props로.
- 로그인(`MemberPinLoginForm`)의 `PinKeypad`를 `PinField`로 교체. **이름 칸은 `autoComplete="username"`** 으로 해 비밀번호 관리자가 이름+PIN을 저장·채우게 한다.
- 로그인 버튼은 6자리일 때 활성(현재와 같음). 엔터로 제출.
- PIN을 만드는 화면(새 PIN, 확인, 변경 마법사)도 `PinField`를 쓴다. 단계 화면에서는 6자리가 차면 **자동으로 넘어가지 않고** 하단 "다음" 버튼으로 넘어간다(일반 비밀번호 입력과 같은 감각, 오입력 방지). `PinKeypad`는 이 흐름에서 쓰지 않는다. 다른 곳에서 쓰이지 않으면 파일은 지우지 말고 둔다(정리는 나중).
- 이름 칸 바로 아래 PIN 칸, 순서 유지.
- **자동 진행 폐지에 따라 이 PR이 고칠 기존 테스트·명세**: 26c R15-1("6자리 채우면 자동 다음", `26c_login_and_profile_ux.md:117`)은 이 문서가 대체한다. `PinSetupSheet.tsx:308`·`PinSetupSheet.test.tsx:157-163`, `PinChangeWizard.tsx`(+테스트), `MemberPinLoginForm` 테스트는 "다음 버튼" 방식으로 고친다.
- **파일 처리표**: `PinKeypad.tsx`·`PinKeypad.test.tsx` 유지(지금 흐름에서는 안 씀, 정리는 나중) / `MemberClaimPinForm.tsx`·`MemberInviteSignupForm.tsx`와 `PinTooWeakUi.test.tsx` **그대로 유지**(UI에서 안 쓰지만 삭제하지 않는다. 테스트는 계속 통과해야 함) / `PinResetForm.tsx`·`PinSetupSheet.tsx`·`PinChangeWizard.tsx`·`MemberPinLoginForm.tsx`는 개편.

### R3. 로그인 화면
- 로그인 한 장: 이름, PIN(`PinField`), 로그인 버튼, 아래 링크 둘 **PIN 재설정 / 회원가입**(문구 유지). "전화번호로 들어가기(임시)"는 현재처럼 `memberAuthEnforced !== 'true'`일 때만.

### R4. 회원가입 = 가입 신청
- `MemberInviteSignupForm`을 대체하는 `MemberSignupRequestForm`. 단계(전체 `StepScreen`):
  1. 개인정보 수집·이용 동의(`PrivacyConsentBox` 재사용, 체크해야 "동의하고 계속")
  2. 이름 · 전화번호 · 파트(선택, 운영진이 설정한 파트 목록 — 현재 `MemberInviteSignupForm`이 쓰는 방식 그대로) · 성별 토글(`GenderToggle`, 선택 안 하면 빈 값)
  3. PIN(`PinField`, 새 비밀번호) → "다음"
  4. PIN 확인 → "가입 신청"
  5. 완료 화면: "가입 신청이 접수되었습니다. 운영진이 승인하면 이름과 PIN으로 로그인할 수 있습니다." + "로그인 화면으로"
- 서버 오류 코드별 처리: `PRIVACY_REQUIRED`→1단계, `INVALID_INPUT`→2단계, `INVALID_PIN`·`PIN_TOO_WEAK`→3단계(문구는 서버 `message` 그대로), `NAME_TAKEN`→2단계, `RATE_LIMITED`→현재 단계에 문구, 네트워크 오류→재시도 버튼.
- `PIN_TOO_WEAK` 같은 코드는 닫힌 목록으로 취급하지 않는다: 모르는 `code`면 `message`를 그대로 보여 준다.

### R5. PIN 재설정 화면 순서
- `PinResetForm` 개편. 단계(전체 `StepScreen`):
  1. 개인정보 수집·이용 동의
  2. 이름·전화번호 + 두 버튼 **"재설정 요청하기"**(→ `fn_member_request_pin_reset`, 성공하면 접수 안내 화면), **"이미 코드를 받았어요"**(→ 3단계로 바로, 이름·전화번호는 유지·필수)
  2-b. 접수 안내: "운영진에게 요청이 전달되었습니다. 코드를 받으면 아래 버튼으로 이어서 진행해 주세요." + "코드 입력하러 가기"(→3단계) / "로그인으로"
  3. 운영진에게 받은 코드 6자리
  4. 새 PIN (`PinField`)
  5. 새 PIN 확인 → 제출 `fn_member_claim_pin({name,phone,pin,claimCode,privacyAgreed:true})`
  6. 완료(로그인된 상태로 앱 진입, 기존 `completeMemberAuth` 사용)
- 서버 오류: `IDENTITY_MISMATCH`→2단계, `CLAIM_CODE_REQUIRED`/`CLAIM_CODE_INVALID`→3단계, `PIN_TOO_WEAK`/`INVALID_PIN`→4단계, `RATE_LIMITED`→문구.
- 로그인에서 `PIN_RESET_REQUIRED`가 오면(운영진이 초기화함) **1단계(동의)부터 시작하되 이름 칸은 채워 둔다.** 현재는 `BindingModal.openReset(2, name)`이 코드 입력 단계로 바로 보내므로 `initialStep` 값을 새 단계 번호에 맞게 바꾸고, 사용자 요구 순서(동의가 맨 앞)를 지킨다.

### R6. 처음 PIN 설정(로그인된 기존 단원, `PinSetupSheet`)
- 단계(전체 `StepScreen`): 안내 → ① 개인정보 동의 → ② 이름(채워짐)·전화번호(+ R9 안내) → ③ 새 PIN → ④ 새 PIN 확인 → 완료. (순서·서버 호출 시점은 26c R12 그대로: 서버 확인은 마지막 저장 한 번.)
- "나중에" 버튼은 `memberAuthEnforced !== 'true'`일 때만(현재와 같음).

### R7. PIN 변경(로그인 상태, `PinChangeWizard`)
- 단계(전체 `StepScreen`, 부모는 개인정보 시트): 1 현재 PIN → 2 새 PIN → 3 새 PIN 확인 → 완료. 각 단계 하단 "다음". 오류 처리·API(`memberUpdateProfile({memberToken, currentPin, newPin})`)는 26c R15와 같다.
- 개인정보 시트(`MemberProfileSheet`) 위에 겹치는 전체 화면으로 연다(시트 안 내용 교체 금지).

### R8. 최고 관리자 "가입 신청" 탭
- `SuperAdminDashboard.tsx`는 이미 1800줄이라 **탭 버튼 한 개와 `{activeTab === 'SIGNUP_REQUESTS' && <SuperSignupRequestPanel />}` 한 줄만** 추가한다(`SuperAdminTab` 유니온에 `'SIGNUP_REQUESTS'`, `'INVITES'` 바로 앞이나 뒤). 내용은 새 파일 `src/components/admin/SuperSignupRequestPanel.tsx`(+ 필요시 `styles/v3/` css).
- 목록: 이름, 파트, 성별, 번호, 신청 시각, 상태 배지(`대기`/`승인`/`거절`, 모르는 값은 원문). 기본은 `PENDING`만 위에, 처리된 건 접어서 아래. 각 대기 건에 **승인**(상태 `memberStatus` 선택: 기본 `준단원`, 운영진이 설정한 단원 상태 목록 사용 — 하드코딩 금지, 기존 단원 수정 창이 쓰는 목록과 같은 출처) / **거절**(사유 선택 입력). 확인 대화상자 한 번.
- 탭 버튼에 대기 건수 배지(0이면 숨김). 처음 열 때 한 번 조회, "새로고침" 버튼.
- 승인 성공 후 `sheetsService.refreshRemoteData({ force: true })`로 명부를 갱신.
- 서비스: `memberAuth.ts`에 `memberRequestSignup`, `superListSignupRequests`, `superApproveSignupRequest`, `superRejectSignupRequest` 추가(`callMemberAuthRpc` 패턴, 슈퍼 함수는 네 번째 인자 `true`), `sheets.ts`에 같은 이름의 얇은 메서드. 타입은 `memberAuth.ts`에 정의.
- 터치 타깃 44px 이상.

### R9. 연락처 안내문
- `PinSetupSheet` 전화번호 칸 아래: "명부에 등록된 번호를 입력해 주세요. 보안을 위해 저장된 번호는 미리 보여드리지 않습니다."(`.ma-hint` 같은 기존 힌트 스타일이 있으면 그것을 쓰고, 없으면 `authScreens.css`에 추가).

## 5. 경계 예시 (CI 검증과 단위 테스트에 모두 넣는다)

| 입력 | 기대 |
|---|---|
| 신청: 동의 안 함 | `PRIVACY_REQUIRED` (행 없음) |
| 신청: PIN `12345`(5자리) | `INVALID_PIN` |
| 신청: PIN `123456`, 번호 뒷4자리 `3456` 또는 `111111` | 26b PIN 규칙 거절(`PIN_TOO_WEAK` 계열, 서버 `message` 그대로) |
| 신청: 번호 9자리 | `INVALID_INPUT` |
| 신청: 이미 단원인 이름 | `NAME_TAKEN` (행 없음) |
| 신청: 같은 이름 대기 건 있음 (번호가 같든 다르든) | 둘 다 같은 `NAME_TAKEN` 응답. **기존 신청서의 `pin_hash`·파트·성별은 변하지 않는다** |
| 신청: 거절·승인된 이름으로 다시 신청(승인된 경우는 단원이 생겼으니 `NAME_TAKEN`) | 거절된 이름은 새 행 허용 |
| 같은 번호로 통과한 신청 3회 뒤 4번째 | `RATE_LIMITED` |
| 약한 PIN(규칙 위반)을 5번 보낸 뒤 정상 신청 | 한도 소모 없음, 성공 |
| 이름 `홍길동 `(뒤 공백)·`홍길동`(공백 없음) | 같은 이름으로 취급(`trim`) → 기존 단원이면 `NAME_TAKEN` |
| 번호 `01012345678`(11자리), `0101234567`(10자리), `010-1234-5678` | 모두 허용 · 9자리와 12자리는 `INVALID_INPUT` |
| 같은 이름 대기 2건을 순서대로 승인 | 첫째 성공, 둘째는(대기가 둘일 수 없으므로 유니크 인덱스 단계에서 둘째 신청 자체가 `NAME_TAKEN`) — CI에는 "대기 1건 승인 뒤 같은 이름으로 신청" 순서만 넣는다 |
| 승인: `memberStatus` 빈 값 / 설정에 없는 값 | 빈 값→`준단원`, 없는 값→그대로 저장 |
| 처리된 건 101개 이상 + 오래된 대기 1건 | 목록에 대기 건 포함, `pendingCount`에 포함 |
| 승인·거절 응답 본문 | `pin_hash`/`pinHash` 없음 |
| 승인/거절에 `id` 없음·`abc`·없는 번호 | `INVALID_INPUT` / `INVALID_INPUT` / `NOT_FOUND` |
| 이름이 `status`가 보관 상태인 단원과 같음 | `fn_member_name_count`는 ACTIVE/INACTIVE만 센다 → 신청 가능(재사용 허용, 현재 이름 유일성 규칙과 같음) |
| `PIN_RESET_REQUIRED`로 재설정 진입 | **첫 화면은 개인정보 동의**, 이름 칸은 채워져 있다 |
| 승인: 이미 승인·거절된 건 | `ALREADY_RESOLVED` |
| 승인: 신청 뒤 같은 이름 단원이 다른 경로(관리자 추가 등)로 생김 | `NAME_TAKEN`, 신청은 `PENDING` 유지 |
| 승인 직후 이름 + 신청 때 PIN으로 로그인 | 성공 |
| 승인 전 이름 + PIN으로 로그인 | `INVALID_CREDENTIALS`(기존 문구) |
| 목록 응답에 `pin_hash`/`pinHash` 키 | **없음** |
| 일반(비최고) 토큰으로 목록·승인·거절 | `fn_admin_auth_required()` 응답 |
| `anon`으로 `member_signup_requests` 직접 SELECT | 권한 거부 |

## 6. 티켓

| 순서 | 티켓 | 내용 |
|---|---|---|
| 1 | **PR-D1 (서버)** | §3 마이그레이션 파일 + `supabase/tests/member_signup_requests_check.sql`. UI 변경 없음. 머지 후 리뷰어가 운영 적용·검증 |
| 2 | **PR-D2 (공용·로그인·가입·재설정)** | R1 `StepScreen`, R2 `PinField`, R3 로그인, R4 가입 신청, R5 재설정, `BindingModal` 문구(가입 안내문 "운영진에게 받은 초대 코드로…"를 "가입 신청 후 운영진이 승인하면…"으로), 서비스 래퍼 + 타입, 테스트 |
| 3 | **PR-D3 (로그인 후 화면·관리자)** | R6 처음 PIN 설정, R7 PIN 변경, R8 관리자 탭, R9 안내문, 테스트 |

- PR-D2는 PR-D1이 **운영에 적용된 뒤** 머지한다(화면이 새 RPC를 부른다. 서버 먼저).
- PR-D3의 관리자 탭은 PR-D1 적용 후에만 동작한다.

## 7. 리뷰어 적용 순서와 확인 (개발자 참고)

1. PR-D1 머지 → 리뷰어가 `20261217000000_member_signup_requests.sql` 원본을 운영에 적용, MD5로 파일과 대조, `anon` 직접 접근 거부·함수 실행권한 확인.
2. PR-D2, PR-D3 머지 → 리뷰어가 `main`에서 빌드해 `gh-pages`에 배포.
3. 폰에서: 로그인 입력칸, 가입 신청→관리자 승인→로그인, 재설정 5단계, PIN 변경 3단계가 한 화면씩 넘어가는지.

## 8. 알려진 한계 (이번에 해결하지 않음)

- 가입 신청 알림(푸시·이메일) 없음. 운영진이 탭을 열어 봐야 한다.
- 신청자는 승인 전에 상태를 확인할 방법이 없다(로그인이 실패로만 보인다). 필요하면 이후에 "신청 상태 조회"를 추가.
- 초대 코드 함수·탭은 남겨 둔다. `fn_member_signup_with_invite`에는 이름 직렬화 잠금을 넣지 않는다(UI에서 안 쓰는 경로, 이번 변경 범위 밖).
- 신청 한도(`signup_global` 15분 30건)를 채우면 모든 신청이 막힌다(DoS 가능). 소규모 합창단 규모라 감수.
- 신청 후 같은 이름 단원이 다른 경로로 생기면 승인이 `NAME_TAKEN`으로 막히고 운영진이 거절·정리해야 한다.
- 번호가 다른 사람이 같은 이름으로 신청해도 `NAME_TAKEN`으로 막힌다(동명이인은 26c와 같이 이번에 다루지 않음).
- 신청서에 `pin_hash`가 남는다: 거절·승인 후에도 지우지 않는다(감사 기록). 필요하면 이후 비우는 정책 추가.

## 9. 점검표

- [ ] 모든 단계가 한 화면씩 옆으로 이동하고, 뒤로 가면 반대로 이동한다. reduced-motion이면 즉시 교체.
- [ ] 로그인에 키패드가 없다. 일반 입력칸 + 이름 칸 `autoComplete="username"`.
- [ ] 재설정 순서가 ①동의 ②이름·번호 ③코드 ④새 PIN ⑤확인이다.
- [ ] 가입 화면에 초대 코드 칸이 없다.
- [ ] 신청 목록 응답에 PIN 해시가 없다. `anon`이 신청 테이블을 읽지 못한다.
- [ ] 승인 → 명부 갱신 → 승인된 단원이 이름+PIN으로 로그인된다.
- [ ] 모든 새 터치 요소 44px 이상, 390px 폭에서 가로 넘침 없음.
- [ ] 새 파일 400줄 이하, `index.css` 변경 없음, `npm install` 없음.
- [ ] `npm run typecheck` / `npm run lint` / `npm test` / `npm run build` 통과, CI 초록.

## 검토 기록 (spec-auditor, 2026-12-16)

| # | 지적 | 처리 |
|---|---|---|
| 1 | 대기 신청 덮어쓰기로 PIN 가로채기·번호 오라클 | 갱신 삭제, 번호 무관 동일 `NAME_TAKEN`, 부분 유니크 인덱스 |
| 2 | 승인 경쟁으로 이름 중복 | 이름 advisory lock + 유니크 인덱스 |
| 3 | 자동 진행 폐지가 기존 테스트와 충돌 | R2에 고칠 테스트·명세 목록 명시 |
| 4 | 동의 현황 오서술, `PIN_RESET_REQUIRED`가 동의 건너뜀 | §1-2 수정, 1단계부터 시작 |
| 5 | 한도 기록 시점이 정상 사용자를 잠금, DoS | PIN 규칙 검사를 기록 앞으로, DoS 한계 명시 |
| 6 | 목록 200건 상한과 배지 불일치 | 대기 전부 + `pendingCount` |
| 7-8 | 입력·실패 코드, 전화 형식, 시각 형식 | 코드·문구·저장 형식 확정 |
| 9-10 | 파일 처리표, reduced-motion export | 표·export 명시 |
