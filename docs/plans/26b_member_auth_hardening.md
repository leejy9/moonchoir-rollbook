# Plan 26b — 단원 인증 보안 보강 (전화번호 공개 차단 · 코드 전용 PIN 설정 · PIN 규칙)

> 상태: **확정 (2026-12-15 사용자 결정), spec-audit 반영본**. 기준 브랜치: `main` `19f3b14`.
> 운영 DB 적용은 리뷰어(Claude)가 한다. 개발 에이전트는 `supabase/migrations/*.sql` 파일만 커밋한다(AGENTS.md §2).
> 시작 전 `.agents/rules/recurring-mistakes.md`를 읽고, 티켓마다 `/spec-check`를 먼저 실행한다. 보고 전 `/report-ready`.

## 0. 사용자 결정

| 항목 | 결정 |
|---|---|
| 인증 방식 | **PIN 유지.** 아이디/비밀번호로 바꾸지 않는다(구멍이 PIN 때문이 아니라서 바꿔도 남는다). |
| PIN 길이 | **6자리 유지.** 4자리 허용 안 함(경우의 수 1만 개). |
| 이번에 막을 것 | ① 전화번호 공개 차단 ② PIN 최초 설정을 운영진 일회용 코드로만 ③ 쉬운 PIN 거절 |
| 운영 반영 | 리뷰어가 마이그레이션을 순서대로 적용. `memberAuthEnforced` 전환은 이 작업 뒤에 따로 결정 |

**설계 결정(리뷰어, 검토 반영)**: PIN 규칙은 **서버 함수 하나만** 판정한다. 화면에는 같은 규칙을 다시 만들지 않는다(두 구현이 어긋나는 것을 막기 위해). 대신 서버가 거절하면 같은 문구를 보여 주고 PIN 입력 단계로 되돌린다.

## 1. 바뀌는 것과 경로

**한 줄**: 로그인 없이 누구나 읽던 단원 전화번호를 막고, 처음 PIN을 만드는 길을 "운영진이 준 코드" 하나로 좁히고, 뻔한 PIN을 거절한다.

| 데이터 | 원천 → 저장 → 조회 → 화면 |
|---|---|
| 전화번호 | `members.phone` → 조회 경로 3개(`members` 직접 읽기 / `members_public` 뷰 / `fn_get_initial_snapshot`) → `sheetsParser` → 단원 목록·운영진 수정 화면. **변경 후**: 3개 모두 비공개. 운영진은 `fn_admin_get_members_private`로만 받아 메모리에만 둔다(저장소에는 두지 않음). |
| 첫 PIN 설정 | 이름·전화·PIN·코드 → `fn_member_claim_pin` → `member_credentials`. **변경 후**: 운영진 코드(`member_claim_codes`)가 필요하고, 응답으로 단원 존재 여부를 알 수 없다. |
| 새 PIN | 입력 → 서버 `fn_member_claim_pin` / `fn_member_signup_with_invite` / `fn_member_update_profile` → `member_credentials`. **변경 후**: 서버가 규칙으로 거절. |

## 2. 기존 코드 계약 표 (이번 세션에서 직접 연 것만)

### 2-1. DB

| 이름 | 정의 위치 | 받는 것 → 돌려주는 것 | 빠뜨리면 | 이번 작업 |
|---|---|---|---|---|
| `fn_get_initial_snapshot()` (최신) | `20261213010000_member_auth_enforce.sql:946-1156` (`v_masked` `:962`, `phone` `:971`, `boundDeviceId` `:977`) | `() → jsonb` | **같은 파일 머리말 `:21`은 직전 정의(`member_auth_p1.sql:1317-1523`)를 원본이라 적고 있다 — 그걸 복사하면 안 된다.** 이 정의가 최신 | `phone`만 항상 `''`. `boundDeviceId`는 스위치 그대로 |
| `fn_member_auth_enforced()` | 같은 파일 `:32-40` | `() → boolean` | — | 재사용 |
| `fn_admin_get_members_private` | 같은 파일 `:899-941` | `{adminToken}`(admin 이상) → 전체 단원 + `phone` + `boundDeviceId` | 토큰 없으면 `ADMIN_AUTH_REQUIRED` | 변경 없음. 운영진 전화번호의 유일한 경로 |
| `fn_update_member` → `__impl` → `__body` | 래퍼 `20261121000000_security_hardening.sql:322-335`, `__impl` `20261124040000_fix_update_member_history.sql:135-141`, **`__body` 최신 `20261128010000_fix_rpc_sync_phase3.sql:290-402`** (`phone_last4` `:319`, `phone` `:320`) | 두 열은 `coalesce(p_payload->>'…', 기존값)` → 빈 문자열 `''`은 NULL이 아니라 **저장된 번호를 지운다**. 다른 열(`name` 등)도 같은 방식이지만 이번에는 전화 두 열만 바꾼다 | — | 두 줄만 `nullif(trim(…),'')` |
| `members` 읽기 정책 | `20261119000000_schema_and_tables.sql:236-237` | `"Allow read members"`, `using (true)` | — | 삭제 + select 권한 회수 |
| `members_public` 뷰 | 같은 파일 `:202-219` | `phone`, `bound_device_id` 포함. 뷰는 소유자 권한으로 실행돼 `members` 권한을 회수해도 계속 읽힌다 | — | `anon`/`authenticated`/`public` 권한 회수(뷰는 삭제하지 않음) |
| 기존 보류 파일 | `20261213020000_members_direct_read_lockdown.sql` | 정책 삭제 + `members` select 회수(**뷰 없음**) | 이것만 적용하면 뷰로 샌다 | 새 파일이 같은 문장을 포함. 리뷰어가 둘 다 적용(멱등) |
| `fn_member_claim_pin` | `20261213000000_member_auth_p1.sql:313-476` | 순서: 동의 `:333` → PIN 형식 `:341` → 이름·전화 `:349` → **단원 조회 `:357-371`(없으면 `MEMBER_NOT_FOUND`)** → 이미 설정 `:381-387`(`PIN_ALREADY_SET`) → 모드 `:389-393` → 코드 `:395-436`(메시지 `:417`, `:428`) → 저장 `:440` | 응답 코드가 단원 존재 여부를 알려 준다 | 코드 전용 모드의 순서 변경(T3) |
| `fn_member_signup_with_invite` | 같은 파일 `:479-648` (PIN 형식 `:518`, 중복 `ALREADY_MEMBER` `:589-596`, 초대 소모 `:598`, 삽입 `:617`) | `{inviteCode,name,phone,part,gender?,pin,privacyAgreed}` | — | PIN 규칙을 `:596`과 `:598` 사이에 추가(T4) |
| `fn_member_update_profile` | 같은 파일 `:651-851` (잠금 `:787`, 형식 `:795`, 현재 PIN 확인 `:803-810`, 저장 `:814`; 다음 전화 `v_next_phone_digits` `:722`/`:733`) | `{memberToken,…,currentPin?,newPin?}` | — | 규칙을 현재 PIN 확인(`:810`) 뒤, 저장(`:812`) 앞에 추가(T4) |
| `fn_member_login` | 같은 파일 `:208-310` | 단원이 **있을 때만** `PIN_LOCKED`(`:255-261`), `PIN_RESET_REQUIRED`(`:263-269`)를 돌려준다. 없는 단원은 `INVALID_CREDENTIALS`(`:246-253`)이고 `member:unknown` 기록만 하며 잠금은 확인하지 않는다 | 응답 코드로 존재 여부가 샌다 | **이번에 바꾸지 않는다**(§8) |
| `fn_bind_existing_member` | `20261213010000_member_auth_enforce.sql:745-845` (스위치 거절 `:764-770`, 단원 없음 `:772-775`, 번호 불일치 `:781-790`, 성공 시 기기 연동 `:827-833`) | `{memberId,phone,phoneLast4?,deviceId}`. **`fn_auth_` 호출이 하나도 없다**(시도 제한 없음) | `memberId`는 스냅샷에 공개돼 있어 `010` 뒤 가운데 4자리 1만 가지를 대입하면 전화번호가 확인된다 | 시도 제한 추가(T3) |
| `fn_is_valid_pin_format` | `member_auth_p1.sql:103-108` (`^[0-9]{6}$`) | `(text) → boolean` | — | 그대로. 규칙은 **새 함수**로 분리 |
| `fn_auth_is_locked(kind,max)` / `fn_auth_record_failure(kind)` | `20261121000000_security_hardening.sql:57-73` | 15분 창. 실패 기록은 하루가 지나면 삭제 | — | 재사용. 새 kind만 추가 |
| `fn_super_issue_claim_code` / `fn_super_reset_member_pin` | `member_auth_p1.sql:1250-1291` / `:1188-1247` | 6자리 숫자 코드 24시간, 원문 1회 반환. **`issue_claim_code`는 PIN 유무와 상관없이 ACTIVE/INACTIVE 단원 누구에게나 발급한다** | 코드가 있으면 PIN이 있는 단원도 덮어쓸 수 있게 되는 구멍 | 변경 없음. `PIN_ALREADY_SET` 검사는 반드시 유지(R2-1) |
| `memberClaimMode` | 읽는 곳 `member_auth_p1.sql:389-393`, 화면 `MemberClaimPinForm.tsx:32` | `app_config` 키 `'open'`/`'code_only'`. 운영 DB에는 키가 **없음**(= `open`) | — | 별도 마이그레이션으로 기록 |

### 2-2. 화면·서비스·테스트

| 이름 | 정의 위치 | 사실 | 이번 작업 |
|---|---|---|---|
| `overlayAdminPrivateMembers` | `src/services/sheets.ts:2115-2122` (스위치 검사 `:2117`) | 스위치 `true`일 때만 운영진 비공개 목록을 덮어씌운다 | 운영진 토큰이 있으면 항상 덮어씌움 |
| `persistMembersCache` | `sheets.ts:2124-2131` | 스위치 `true`일 때만 전화·기기ID를 지우고 저장 | **전화는 항상 지운다**(토큰 무관). 기기ID는 스위치 그대로 |
| `logoutAdminSession` | `sheets.ts:1841-1857` (`:1850`) | 로그아웃 시 스위치 `true`일 때만 비공개값 제거 | 메모리의 전화도 항상 제거 |
| 캐시 로드 | `sheets.ts:232`, 키 `moonchoir_members_v3`(`sheetsStorage.ts:2`) | 이미 전화번호가 든 **기존 브라우저 캐시**가 있다 | 로드 직후 같은 제거 함수를 적용 후 다시 저장 |
| `mergeAdminPrivateFields` / `stripAdminPrivateFields` | `src/services/adminMembersPrivate.ts:9-33` | 병합은 `priv.phone \|\| member.phone`. `strip`은 전화와 기기ID를 **함께** 지운다 | 전화만 지우는 경로 추가(재사용 가능하게) |
| `updateMember` 동기화 | `sheets.ts:1389-1393` | `UPDATE_MEMBER`에 `...this.members[idx]`를 통째로 보냄 → 가려진 빈 `phone`도 실려 감 | 서버 R1-4가 방어 |
| `mergeMembers` (로컬) | `sheets.ts:1546-1548` (`!canonical.phone && secondary.phone`), 기존 테스트 `sheets.test.ts:715-748` | 가려진 상태에서는 둘 다 `''`라 조용히 건너뜀. 서버 병합은 전화를 옮긴다(`contract_regression_phase3_check.sql:190-206`) | R1-7 |
| `bindExistingMember` | `sheets.ts:1290` 부근 | 입력한 전화를 `this.members`(메모리)에 넣는다 | 메모리에는 허용, 저장소에는 persist가 지움(R1-5) |
| 프로필 시트의 미리 채움 | `MemberProfileSheet.tsx:39`, `:329`, `:341` | `member.phone`을 시트 칸과 `MemberClaimPinForm`·`MemberPinLoginForm`의 `initialPhone`에 넣는다(`currentMember`는 공개 스냅샷) | 이제 빈칸으로 시작. 전화칸은 readOnly가 아니라 입력 가능(`MemberPinLoginForm.tsx:246-259`) → R1-6 |
| `resolvePhoneForSubmit` | `src/utils/memberPhone.ts:37-63` | 전화를 안 건드렸고 뒷자리가 있으면 `phone:''` + 뒷자리 반환 | 변경 없음. 서버 R1-4와 맞물림 |
| 레거시 기기 연동 | `LegacyPhoneBindingForm.tsx:49-52` | 목록에서 이름 선택 → 공개 `phoneLast4`로 화면에서 먼저 대조 → 서버가 전체 번호 확인 | 변경 없음 |
| 실시간 구독 | `src/services/realtime/supabaseRealtime.ts:407-414` | `members`는 구독 대상 아님(:520 분기는 죽은 코드) | 잠금이 실시간을 깨지 않는다 |
| PIN 6자리 검사 위치 | `MemberInviteSignupForm.tsx:74`, `MemberClaimPinForm.tsx:72`, `MemberProfileSheet.tsx:77-81`, 로그인 `MemberPinLoginForm.tsx:60` | 형식만 검사 | **바꾸지 않는다.** 서버 `PIN_TOO_WEAK` 응답 처리만 추가(T4) |
| 운영진 코드 발급 화면 | `SuperMemberPinPanel.tsx:194-262` | 단원마다 "PIN 초기화 & 코드 발급", "일회용 코드 발급" 두 버튼 | 변경 없음 |
| 기존 검증 스크립트 | 아래 §6에서 줄 단위로 지정 | — | 의도된 변경만 고치고 목록 보고 |
| CI 준비 단계 | `scripts/ci/db-check.sh` 상단 | 빈 PostgreSQL에 역할과 **함수** 기본 권한만 준다. **테이블·뷰의 `anon select` 기본 권한은 없다**(운영 Supabase와 다름) | 권한 회수 테스트는 운영 상태를 직접 재현해야 의미가 있다(§6 T1) |

## 3. 데이터 형식 확인 (운영 DB 읽기 전용 집계, 2026-12-15)

| 확인 | 결과 |
|---|---|
| `members.phone` 형식 | 26/26 `010-NNNN-NNNN`. 빈 값 0, 다른 형식 0 |
| `phone_last4` | 26/26 숫자 4자리, 26/26 전화번호 끝 4자리와 일치, `0000`/`----`/빈 값 0 |
| 단원 상태 | 26/26 `ACTIVE` |
| PIN·세션·초대 코드 | `member_credentials` 0행, `member_sessions` 0행, `member_invite_codes` 0행 |
| `memberClaimMode` 키 | 없음(→ `open`) |
| 전화번호를 **돌려주는** 공개 RPC | 카탈로그에서 `anon` 실행 가능 + 본문에 phone 참조가 있는 함수 8개(`fn_admin_get_members_private`, `fn_bind_existing_member`, `fn_get_initial_snapshot`, `fn_member_claim_pin`, `fn_member_login`, `fn_member_request_pin_reset`, `fn_member_signup_with_invite`, `fn_member_update_profile`). 코드를 읽어 확인: **돌려주는 것은 앞의 `fn_get_initial_snapshot`과 `fn_admin_get_members_private` 둘뿐**, 나머지는 입력 대조용. 개발자는 `grep -n "'phone'" supabase/migrations`로 다시 확인 |
| 브라우저에 저장된 전화번호 | `moonchoir_members_v3`(확인). 그 밖의 저장 위치는 **미확인** → `grep -rn "saveToStorage\|localStorage" src`로 찾아 보고하고 있으면 같은 방식으로 정리 |
| 운영 `members`, `members_public`의 `anon` select | 둘 다 있음(`has_table_privilege` true) |
| `claim` 응답 문구를 문자열로 비교하는 곳 | `src`와 `supabase/tests`에 없음(grep 0건). 화면은 `res.code === 'CLAIM_CODE_REQUIRED'`만 비교(`MemberClaimPinForm.tsx`) |

## 4. 규칙과 경계 예시

### A. 전화번호 비공개 (T1 서버, T2 화면)

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R1-1 | `fn_get_initial_snapshot()`의 `phone`은 스위치와 무관하게 항상 `''` | 스위치 `false`: `010-5555-1111` → `phone:''`, `phoneLast4:'1111'` | 스위치 `false`여도 `boundDeviceId`는 **그대로 보임**(`dev-secret-1`). `true`면 `''` |
| R1-2 | `members`·`members_public`을 `anon`/`authenticated`가 select 못 한다 | 적용 후 `has_table_privilege` 4곳 모두 false | 테스트는 **운영 상태를 먼저 재현**(권한 부여 + 정책 생성 → true 확인)한 뒤 적용해 false로 바뀌는 것을 본다 |
| R1-3 | 운영진 토큰이 있으면 화면이 `fn_admin_get_members_private`로 전화를 채운다(스위치 무관) | 운영진 로그인 → 단원 수정 창에 `010-5555-1111` | 로그아웃 → 메모리에서 전화 제거 |
| R1-4 | `fn_update_member__body`는 빈 `phone`/`phoneLast4`로 기존 값을 덮지 않는다. **전화는 빈 값으로 지울 수 없다(의도)** | `{phone:'010-9999-0000', phoneLast4:'0000'}` → 저장 | `{phone:''}`, `{phone:'  '}` → 기존 번호 유지 |
| R1-5 | **저장소(localStorage)에는 토큰 유무와 상관없이 전화번호를 두지 않는다.** 운영진 화면은 메모리 + 서버 비공개 목록만 쓴다. 제거 판정은 `persistMembersCache` 한 곳 | 캐시에 전화 26개 → 로드 직후 `''`으로 다시 저장 | 운영진이 단원 1명을 수정해도 저장소에는 전화가 없다. 메모리에는 남는다 |
| R1-6 | 단원 본인 프로필·PIN 설정·로그인 화면의 전화칸은 **빈칸에서 시작**하고 본인이 입력한다 | 프로필 시트 열기 → 전화칸 빈칸, 입력 후 저장 시 `phone` 키 전송 | 전화칸을 건드리지 않으면 `memberUpdateProfile`에 `phone` 키 없음(`MemberProfileSheet.tsx:96`). `MemberClaimPinForm`/`MemberPinLoginForm`을 프로필 시트에서 열면 `initialPhone`이 빈 문자열 |
| R1-7 | 가려진 상태에서 로컬 `mergeMembers`는 전화를 옮기지 않는다(둘 다 `''`) | 서버 병합 후 새로고침(운영진 보강 포함) → 대표 단원 전화가 서버 값 | `sheets.test.ts:715-748`(메모리에 전화를 넣어 둔 기존 시나리오)은 그대로 통과 |
| R1-8 | `bindExistingMember`가 메모리에 넣은 입력 전화는 저장소로 가지 않는다 | 연동 직후 저장소 단원 목록의 전화 `''` | — |

### B. 코드 전용 PIN 설정 (T3)

`memberClaimMode`가 `code_only`이면 `fn_member_claim_pin`의 **전체 순서**는 이것 하나다(번호가 응답 우선순위).

1. 동의 안 함 → `PRIVACY_REQUIRED`
2. PIN 형식 위반 → `INVALID_PIN`
3. 이름·전화 비어 있음 → `INVALID_INPUT`
4. **잠금 확인**: `claim_code:<전화 숫자>`가 15분 5회 이상 실패 → `RATE_LIMITED`
5. `claimCode`가 비어 있음 → `CLAIM_CODE_REQUIRED` (**단원이 있든 없든 동일**)
6. 단원 조회 + 그 단원의 유효 코드 행(미사용·미만료·`failed_attempts < 5`) 조회 + 코드 일치. 단원 없음, 코드 행 없음, 코드 불일치 **모두 같은 응답** `CLAIM_CODE_INVALID`. 이 단계의 모든 실패는 `claim_code:<전화 숫자>`로 기록하고, 코드 행이 있을 때 불일치면 기존대로 `failed_attempts + 1`
7. (코드가 유효함) 이미 PIN이 있고 `pin_must_reset`이 아님 → `PIN_ALREADY_SET`
8. PIN 규칙 위반 → `PIN_TOO_WEAK` (**코드를 소모하지 않는다**)
9. 코드 사용 처리 → 저장 → 세션 발급

`open` 모드는 **기존 순서와 응답 그대로**(R2-4)이고, 거기에 PIN 규칙(`PIN_TOO_WEAK`)만 끼운다. 위치는 R3-3과 같다: 코드가 필요한 경우 코드 일치 확인(`:422-431`) 뒤·코드 사용 처리(`:433`) 앞, 코드가 필요 없는 경우 저장(`:440`) 앞. 즉 `open` 모드는 존재 여부가 계속 새는 것이 알려진 한계다(§8). 코드 전용 전환이 그 해결이다.

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R2-1 | 위 순서를 따른다. 특히 7번(`PIN_ALREADY_SET`)을 지우거나 코드 앞으로 옮기지 않는다 | 유효 코드 + PIN 없는 단원 + `135790` → 성공 | **유효 코드 + 이미 PIN이 있는 단원(초기화 아님)** → `PIN_ALREADY_SET`(기존 PIN이 덮이지 않음) |
| R2-2 | 5~6번 응답 문구는 하나: `인증 코드가 일치하지 않거나 만료되었습니다. 운영진에게 새 코드를 요청해 주세요.` | — | 없는 번호 + 코드 `123456`, 있는 번호 + 틀린 코드, 있는 번호 + 만료 코드 → **글자까지 같은** 응답 |
| R2-3 | 실패 기록 kind는 `claim_code:<전화 숫자>` **하나**(15분 5회). 전체 합산 잠금은 두지 않는다(서비스 거부가 쉬워서) | 4회 실패 후 5번째 성공 → 성공 | 5회 실패 후 올바른 코드 → `RATE_LIMITED`. 잠긴 상태에서 코드 없이 호출해도 `RATE_LIMITED`(4번이 5번보다 앞) |
| R2-4 | `open` 모드는 응답을 바꾸지 않는다(롤백 가능) | `open` + 없는 번호 → `MEMBER_NOT_FOUND` | — |
| R2-5 | `pin_must_reset = true`인 단원은 `open` 모드에서도 코드 필수(기존 `:395`). **`code_only`에서만** 비노출 순서를 요구한다 | — | `open` + `pin_must_reset` 단원 + 코드 없음 → 기존 `CLAIM_CODE_REQUIRED`(알려진 한계) |
| R2-6 | `fn_bind_existing_member`에 시도 제한: 스위치 거절(`:764-770`) 뒤에 `fn_auth_is_locked('bind:'||memberId, 5)`이면 `{success:false, code:'RATE_LIMITED', message:'시도가 너무 많습니다. 15분 후 다시 시도해 주세요.'}`. **번호 불일치(두 분기 `:781-790`)에서만** `fn_auth_record_failure('bind:'||memberId)`. 성공하면 그 kind의 기록을 지운다. 단원 없음은 기록하지 않는다 | 4회 틀린 뒤 5번째 맞음 → 성공 | 5회 틀린 뒤 맞는 번호 → `RATE_LIMITED`. 기존 두 불일치 메시지 문구는 그대로 |

### C. PIN 규칙 (T4) — 새 PIN을 **만들 때만** 적용. 로그인·현재 PIN 확인에는 적용하지 않는다

`fn_pin_policy_violation(p_pin text, p_last4 text) → text`. 위반이 없으면 `NULL`, 있으면 아래 **우선순위 P1→P2→P3→P4에서 먼저 걸리는 이유 코드 하나**. 서버가 유일한 판정자다.

| # | 이유 코드 | 판정 |
|---|---|---|
| P1 | `ALL_SAME` | 6자리가 전부 같은 숫자 |
| P2 | `SEQUENTIAL` | 6자리가 한 칸씩 계속 +1(오름) 또는 계속 −1(내림). `9→0`, `0→9`로 넘어가는 것은 연속으로 보지 않음 |
| P3 | `REPEATED_BLOCK` | 앞 2자리를 3번 반복(`ababab`) 또는 앞 3자리를 2번 반복(`abcabc`) |
| P4 | `CONTAINS_PHONE_LAST4` | `p_last4`가 정확히 숫자 4자리이고 `0000`이 아니며, PIN 안에 그 4자리가 연속으로 들어 있음. 그 밖(빈 값, 4자리 아님, `0000`, `----`)이면 P4만 건너뜀 |

`p_last4`는 호출 쪽이 정한다(서버 하나로 통일): `fn_member_claim_pin`·`fn_member_signup_with_invite`는 입력 전화 숫자의 끝 4자리, `fn_member_update_profile`은 **전화를 이번에 보냈으면 그 번호의 끝 4자리, 안 보냈으면 `members.phone_last4`**(전화 칸이 빈 옛 단원도 같은 기준).

| PIN | `p_last4` | 결과 |
|---|---|---|
| `135790` | `2222` | 통과 |
| `000000` | `2222` | `ALL_SAME` (P3에도 해당하지만 P1이 먼저) |
| `123456` | `2222` | `SEQUENTIAL` |
| `654321` | `2222` | `SEQUENTIAL` (내림) |
| `012345` | `2222` | `SEQUENTIAL` (0에서 시작하는 오름) |
| `789012` | `2222` | 통과 (`9→0`은 연속 아님) |
| `321098` | `2222` | 통과 (`0→9`는 연속 아님) |
| `121212` | `2222` | `REPEATED_BLOCK` |
| `123123` | `2222` | `REPEATED_BLOCK` |
| `372222` | `2222` | `CONTAINS_PHONE_LAST4` |
| `222219` | `2222` | `CONTAINS_PHONE_LAST4` |
| `135790` | `` / `0000` / `----` / `12` | 통과 (P4 건너뜀) |
| `901234` | `1234` | `CONTAINS_PHONE_LAST4` (`9→0`에서 연속이 끊겨 P2 해당 없음, P4에서 걸림) |

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R3-1 | 위반 시 `{success:false, code:'PIN_TOO_WEAK', message}`. 메시지는 **정확히**: P1~P3 → `너무 쉬운 PIN은 사용할 수 없습니다. 다른 번호를 입력해 주세요.` / P4 → `전화번호 뒷자리가 들어간 PIN은 사용할 수 없습니다.` | — | — |
| R3-2 | `PIN_TOO_WEAK`는 실패 횟수로 기록하지 않는다(잠금에 기여 금지) | 약한 PIN 10번 후 올바른 PIN → 성공 | — |
| R3-3 | **규칙 검사는 "저장·소모 직전"에 한다.** 그 앞의 모든 검사(존재·중복·이미 설정·코드 일치·현재 PIN 일치)가 먼저다. `claim`: §4-B 8번. `signup`: `ALREADY_MEMBER`(`:589-596`) 뒤, `used_count` 증가(`:598`) 앞. `update_profile`: 현재 PIN 일치(`:803-810`) 뒤, 저장(`:812`) 앞 | 현재 PIN을 모르는 사람은 규칙 응답을 받지 못한다 | 약한 PIN + 올바른 초대 코드 → `PIN_TOO_WEAK`, `used_count` 그대로 0 |
| R3-4 | 로그인과 `currentPin` 검증에는 적용하지 않는다 | 예전에 `654321`로 만든 PIN으로 로그인 가능 | — |
| R3-5 | 화면은 서버의 `PIN_TOO_WEAK`를 받으면 R3-1 문장을 그대로 보여 주고 PIN 입력 단계를 처음으로 되돌린다(입력값 비움). 화면은 규칙을 직접 판정하지 않는다 | — | 서버 오류 문구가 비어 오면 R3-1의 P1~P3 문장을 대신 쓰지 말고 서버가 준 `message`만 표시(없으면 `PIN을 다시 입력해 주세요.`) |

## 5. 끝에서 끝까지 손계산

가짜 단원 `김영희`, 전화 `010-2222-2222`, PIN 없음. 운영진 코드 `482916`(24시간 유효). 모드 `code_only`.

1. 일반 단원 폰이 `fn_get_initial_snapshot` 호출 → 김영희 `{phone:'', phoneLast4:'2222', hasPin:false}`. `members`·`members_public` 직접 조회 → 권한 오류(`42501`).
2. 운영진 폰: 로그인 → `GET_ADMIN_MEMBERS_PRIVATE` → 김영희 `phone:'010-2222-2222'`가 메모리 목록에 합쳐져 수정 창에 보임. 파트만 바꿔 저장 → 요청 `phone:'010-2222-2222'` → DB 유지. 저장소(`moonchoir_members_v3`)에는 전화 없음. (비공개 목록을 못 받은 상태로 저장해도 `phone:''`이면 R1-4로 유지.)
3. 아무나 `김영희/010-2222-2222/135790`, 코드 없음 → 단계 5 `CLAIM_CODE_REQUIRED`. 없는 번호 `010-9999-9999`, 코드 없음 → **같은 응답**.
4. 김영희가 PIN `222219` + 코드 `482916` → 단계 8 `PIN_TOO_WEAK`(P4), 코드 `used_at` NULL, 입력 화면이 처음 단계로 돌아감.
5. `135790` + `482916` → 성공. `member_credentials`에 해시 1행, 코드 `used_at` 기록, 세션 토큰.
6. 같은 코드를 다시 사용 → 코드 행 없음 → `CLAIM_CODE_INVALID`. 없는 번호 + `482916` → **글자까지 같은 문구**.
7. 로그인 `김영희/010-2222-2222/135790` → 성공(로그인은 PIN 규칙 없음).
8. 레거시 연동으로 `010-2222-2220`을 5번 틀리면 `fn_bind_existing_member`가 6번째부터 `RATE_LIMITED`.

## 6. 티켓

> 공통: 시작 전 `/spec-check`(착수 확인 표를 PR 맨 앞에). 운영 DB에 SQL을 실행하거나 실행을 요청하지 않는다. SQL 함수는 **가장 최신 정의를 복사**해 필요한 줄만 바꾸고 복사 원본(파일:행)과 diff를 보고한다. `as any`·`eslint-disable`·테스트 skip 금지. 새 파일 400줄 이하. `package.json`·`package-lock.json` 수정 금지.
> 브랜치는 이름대로 만들고 PR은 **초안**으로 연다. 머지·배포 금지. PR 본문의 Base·CI 결과는 `gh pr view --json baseRefName,headRefName,statusCheckRollup`로 확인한 값만 쓴다.

### PR-A `feat/plan-26b-phone-lockdown` (T1 → T2)

**T1. 서버: 전화번호 경로 막기** — 파일: `supabase/migrations/20261215000000_members_phone_lockdown.sql`, `supabase/tests/members_phone_lockdown_check.sql`(새 파일, 롤백 트랜잭션)
- 할 일(한 파일, 멱등):
  1. `drop policy if exists "Allow read members" on members;` `revoke select on table members from public, anon, authenticated;` `revoke all on table members_public from public, anon, authenticated;` (뷰를 삭제하지 않는다.)
  2. `fn_get_initial_snapshot()`을 `20261213010000_member_auth_enforce.sql:946-1156`에서 **그대로 복사**하고 `:971` 한 줄만 `'phone', ''`로(`v_masked`는 `boundDeviceId`가 계속 쓴다). 끝의 `revoke … from public; grant execute … to anon, authenticated;`, `notify pgrst, 'reload schema';` 유지.
  3. `fn_update_member__body`를 `20261128010000_fix_rpc_sync_phase3.sql:290-402`에서 복사하고 `:319-320`만 `phone_last4 = coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), phone_last4)`, `phone = coalesce(nullif(trim(p_payload->>'phone'), ''), phone)`로. `revoke all … from public, anon, authenticated` 유지.
- 하지 말 것: `fn_member_*`·`fn_super_*` 수정, `boundDeviceId` 가림 조건 변경, 뷰 삭제.
- 테스트(`members_phone_lockdown_check.sql`, §4-A 예시): **CI는 운영과 달리 테이블 기본 권한이 없으므로** 테스트가 운영 상태를 직접 만든다. 순서: ① `grant select on members, members_public to anon, authenticated;` + `"Allow read members"` 정책 재생성 → `has_table_privilege` 4곳 **true 확인**(전제) ② `\ir ../migrations/20261215000000_members_phone_lockdown.sql` 실행 ③ 4곳 **false 확인**. R1-1(스위치 꺼짐/켜짐 모두 `phone ''`, 꺼짐일 때 `boundDeviceId` 보임), R1-4(세 경우), 운영진 토큰 시드 후 `fn_admin_get_members_private`가 phone을 돌려줌. 수정 전 상태에서 R1-1·R1-4가 **실패하는 것**도 먼저 확인하고 결과를 적는다.
- 기존 검증 스크립트 정리: **`member_auth_enforce_check.sql:84`(`T6-OFF`, 꺼짐일 때 phone이 보인다는 단언)만** `''`로 바꾼다. **`:373`(`T6-PRIVATE`, 운영진 비공개 목록 단언)은 바꾸지 않는다**(바꾸면 비공개 경로 검증이 깨진다). `:345-349`(켜짐 시 `''`)와 `:389-392`는 그대로 통과해야 한다. 바꾼 줄과 이유를 보고서에 적는다.
- 멈출 조건: 앱이 `members`/`members_public`을 직접 읽는 코드가 나오면(`grep -rn "from('members\|rest/v1/members\|members_public" src scripts`) 시작하지 말고 보고. (리뷰어 확인: 0건.)

**T2. 화면: 운영진 목록 보강과 캐시 정리** — 파일: `src/services/sheets.ts`, `src/services/adminMembersPrivate.ts`, 관련 `*.test.ts`
- 할 일:
  1. `overlayAdminPrivateMembers`의 스위치 검사 제거: 운영진 토큰이 있으면 항상 `getAdminMembersPrivate()`로 보강(`sheets.ts:2106-2113`은 토큰이 없으면 이미 `null`).
  2. 전화만 지우는 함수를 `adminMembersPrivate.ts`에 추가. `persistMembersCache`(`:2124-2131`)는 전화를 **항상**, 기기ID는 스위치 `true`일 때만 지운다. 전화 제거 판정은 이 한 곳(R1-5). `logoutAdminSession`(`:1850`)도 메모리의 전화를 항상 제거.
  3. 생성자(`sheets.ts:232`) 로드 직후 같은 제거를 적용하고 저장소에 다시 쓴다. §3의 **미확인** 저장 위치가 나오면 같은 방식으로 정리하고 보고.
- 영향 확인(기대 동작 한 줄씩 테스트): R1-6(`MemberProfileSheet.tsx:39/329/341` 빈 칸 시작), R1-7(`mergeMembers` `sheets.ts:1546-1548`, 기존 `sheets.test.ts:715-748` 통과 유지), R1-8(`bindExistingMember` 메모리만).
- 하지 말 것: 상태 계산 로직 변경, `resolvePhoneForSubmit` 변경, 새 화면.
- 테스트(§4-A): R1-3, R1-5(캐시에 전화 26개 → 로드 후 메모리·저장소 모두 `''`; 운영진 수정 1회 뒤 저장소에 전화 없음), R1-6, R1-7, R1-8. 실제 저장된 값을 검사한다.
- 화면 확인(`recurring-mistakes` 13번): `node scripts/dev/capture-screens.mjs`로 390×844 운영진 단원 수정 창을 찍고 `scrollWidth`가 390인지, 전화칸에 번호가 보이는지 적는다. 이 스크립트가 해당 창을 못 찍으면 그렇다고 보고하고 직접 띄워 확인한다.
- 멈출 조건: 운영진 토큰이 있는데 비공개 목록 호출이 실패(`null`)하는 경로가 있으면 그 상태에서 저장해도 전화가 안 지워지는지(R1-4) 확인하고 보고.

### PR-B `feat/plan-26b-auth-hardening` (T3 → T4 → T5) — PR-A 머지 뒤 그 위에서 시작

**T3. 서버: 코드 전용 비노출 + 시도 제한(claim · bind)** — 파일: `supabase/migrations/20261215010000_member_auth_hardening.sql`(T4와 같은 파일. 각 함수는 이 파일에서 한 번만 정의), `supabase/tests/member_auth_hardening_check.sql`(새 파일)
- 할 일:
  1. `fn_member_claim_pin`을 `member_auth_p1.sql:313-476`에서 복사해 §4-B 순서대로 **순서만** 바꾼다. 문구는 §4-B의 문장만 사용. `open` 모드는 기존 그대로(R2-4).
  2. `fn_bind_existing_member`를 `20261213010000_member_auth_enforce.sql:745-845`에서 복사해 R2-6 변경만 한다.
- **T3과 T4는 같은 파일·같은 PR에서 이어서 진행한다.** T3의 `claim`(8번)이 T4의 `fn_pin_policy_violation`을 호출하므로, 파일 맨 위에 그 함수를 먼저 정의한다. 테스트는 T3 단계에서는 `PIN_TOO_WEAK` 이전(1~7번)까지, T4 단계에서 8번 이후를 확인한다.
- 하지 말 것: `fn_member_login` 변경(§8의 별도 안건), 전체 합산 잠금 추가.
- 테스트(§4-B 전부): R2-1(없는 번호/있는 번호 + 코드 없음 → 같은 응답, **유효 코드 + PIN 이미 있는 단원 → `PIN_ALREADY_SET`**), R2-2(세 경우의 응답이 글자까지 동일), R2-3(4회 실패 후 성공 / 5회 후 잠금 / 잠금 중 코드 없음 → `RATE_LIMITED`), R2-4, R2-5, R2-6(5회 틀림 후 `RATE_LIMITED`, 성공 시 기록 삭제, 기존 두 문구 유지), 코드 5회 폐기 기존 동작.
- 기존 검증 스크립트: `member_auth_p1_check.sql:256-285`(`PIN_ALREADY_SET`·`CLAIM_CODE_REQUIRED`·`CLAIM_CODE_INVALID`)는 `code`만 단언하므로 **`open` 모드에서는 수정이 필요 없다**. `:260`에서 `code_only`로 바꾼 뒤의 구간(`:263-285`)이 새 순서에서도 같은 `code`로 통과하는지 확인하고, 안 맞는 줄만 고쳐 보고.
- 멈출 조건: `app_config`에 `memberClaimMode`가 `open`/`code_only` 외의 값이거나 이미 있으면 보고.

**T4. PIN 규칙(서버 단일 판정)** — 파일: 같은 `20261215010000_member_auth_hardening.sql`, `MemberClaimPinForm.tsx`, `MemberInviteSignupForm.tsx`, `MemberProfileSheet.tsx`(+ 해당 테스트)
- 할 일:
  1. SQL: `fn_pin_policy_violation(text, text)`를 만들고(`revoke all … from public, anon, authenticated`), `fn_member_signup_with_invite`(`:479-648`), `fn_member_update_profile`(`:651-851`)에 R3-3 위치대로 호출을 추가(`fn_member_claim_pin`은 T3에서 이미 위치가 정해짐). `p_last4`는 §4-C 설명대로. `fn_is_valid_pin_format`과 `fn_member_login`은 그대로.
  2. 화면: 서버 응답 `code === 'PIN_TOO_WEAK'`이면 서버 `message`를 표시하고 PIN 단계를 처음으로 되돌린다(R3-5). 규칙을 화면에서 판정하지 않는다(`pinPolicy.ts` 같은 파일을 만들지 않는다). 로그인 폼은 건드리지 않는다.
- 테스트: §4-C 예시표 **전 행**을 SQL로(`fn_pin_policy_violation` 직접 호출), R3-2(약한 PIN 10번 후 성공), R3-3의 순서 3종(`claim`에서 코드 미소모, `signup`에서 `used_count` 0 유지, `update_profile`에서 현재 PIN이 틀리면 `CURRENT_PIN_MISMATCH`가 `PIN_TOO_WEAK`보다 먼저), 화면 테스트(서버가 `PIN_TOO_WEAK`를 돌려주면 문구 표시 + 입력 단계 초기화).
- 기존 검증 스크립트의 **새 PIN을 만드는 호출** 중 규칙에 걸리는 것만 통과 값으로 바꾸고 바꾼 줄을 보고한다. 지금 확인된 대상은 **`member_auth_p1_check.sql:393`(`update_profile`의 `newPin '654321'`, `SEQUENTIAL`)** 하나다. 아래는 **바꾸지 않는다**: `:157`(`123456`, `ALREADY_MEMBER`가 규칙보다 먼저라 그대로 통과), `:253`(`999999`, `PIN_ALREADY_SET`이 먼저라 그대로), `:314`·`:439`의 `000000`/`654321`(로그인), `member_auth_enforce_check.sql:37`(직접 시드한 해시). `:199`·`:219`(`112233`), `:447`(`778899`), `246810`, `482910`, `135790`, `246802`는 규칙을 통과해야 한다. 이 밖에 걸리는 줄이 나오면 `/spec-check`에서 목록으로 보고.
- 화면 확인: 390×844에서 약한 PIN 안내 문구가 잘리지 않는지, 버튼 높이 ≥44px, `scrollWidth` 390.
- 하지 말 것: 4자리 허용, 로그인에 규칙 적용, 규칙을 SQL 외 곳에 복제.

**T5. 코드 전용 모드 켜기 (파일만 만든다)** — `supabase/migrations/20261215020000_member_claim_code_only.sql`
- 내용은 **한 문장**: `insert into app_config (key, value, description) values ('memberClaimMode','code_only','Plan 26b: 처음 PIN 설정은 운영진 일회용 코드가 있어야 한다') on conflict (key) do update set value = excluded.value;`
- **개발자가 운영에 적용하지 않는다.** 리뷰어가 운영진이 코드를 나눠 줄 준비가 됐는지 확인한 뒤 마지막에 적용한다. 되돌리기: 같은 모양으로 `'open'`을 쓰는 새 마이그레이션.
- 테스트: `member_auth_hardening_check.sql`에서 이 파일을 `\ir`로 실행한 뒤(롤백 트랜잭션) §4-B 순서(3·5번 응답)가 코드 전용으로 동작하는지 확인.

## 7. 리뷰어 적용 순서 (개발자 참고)

1. `20261213020000_members_direct_read_lockdown.sql` → `20261215000000_members_phone_lockdown.sql` (PR-A 머지 뒤). 직후 `anon` 직접 조회 실패, 스냅샷 `phone ''`, 운영진 비공개 목록 정상 확인.
2. `20261215010000_member_auth_hardening.sql` (PR-B 머지 뒤).
3. 운영진 코드 배포 준비 확인 → `20261215020000_member_claim_code_only.sql`.
4. `memberAuthEnforced` 전환은 이 뒤에 별도 결정(PIN을 설정한 단원 수 확인 필요).

## 8. 알려진 한계 (이번에 해결하지 않음)

- `phoneLast4`·이름·파트는 계속 공개(기기 연동 목록에 필요). 전화번호가 완전한 비밀이 되는 것은 아니고, 코드 전용 모드(T3)와 `bind` 시도 제한(R2-6)이 대입 확인을 막는 장치다.
- `fn_member_login`은 단원이 있을 때만 `PIN_LOCKED`(5회 실패 후)·`PIN_RESET_REQUIRED`(운영진 초기화 후 24시간)를 돌려주고, 없는 단원은 `INVALID_CREDENTIALS`다. 이 두 경우에 한해 이름+전화 추측이 맞았는지 알 수 있다. 별도 안건으로 분리(로그인 응답을 통일하면 초기화된 단원이 다음 단계를 모르게 되는 화면 문제가 있어 결정이 필요).
- `open` 모드에서는 `MEMBER_NOT_FOUND` 등으로 존재 여부가 샌다(코드 전용 전환 전까지).
- 일부러 틀려서 남의 계정을 15분씩 잠글 수 있다(로그인 `member:<id>`, `claim_code:<전화>`, `bind:<id>`). 코드가 5회 실패로 폐기될 수도 있다(운영진이 다시 발급).
- 모르는 전화번호로 시도해도 `auth_failures` 행이 생긴다(하루 뒤 정리). 대량 요청으로 이 표가 커질 수 있다.
- 운영진도 단원의 전화번호를 빈 값으로 지울 수 없다(R1-4, 의도). 지워야 할 일이 생기면 별도 안건.
- `boundDeviceId`는 `memberAuthEnforced` 전환 전까지 공개.
- 약한 PIN은 서버 응답을 받은 뒤에야 알 수 있다(화면에서 미리 막지 않음).

## 9. 점검표

- [x] 계약 표의 이름에 파일:행이 있고 이번 세션에서 열었다
- [x] 변환·비교하는 값의 형식 확인(전화 `010-NNNN-NNNN` 26/26, last4 일치 26/26, 코드 응답 문구를 문자열로 비교하는 곳 없음). 저장소의 다른 전화 사본은 **미확인** → T2에서 확인
- [x] 규칙마다 경계 예시가 있고 티켓 테스트에 옮겼다
- [x] 원천 → 화면 경로를 한 건 손으로 계산했다 (§5)
- [x] 같은 판정을 두 군데서 하지 않게 했다: PIN 규칙은 서버 함수 하나, 화면은 판정하지 않는다
- [x] spec-audit 독립 검토를 받았다 (아래)
- [ ] CI 가드 추가: 이번엔 추가하지 않음. 새 정책이라 반복 실수 유형이 아님. `members_public`/직접 읽기 금지를 `scripts/ci/guards.sh`에 넣을지는 리뷰어가 PR-A 검토 때 판단

## 검토 기록 (spec-auditor, 2026-12-15)

| # | 지적 | 처리 |
|---|---|---|
| 1 | `fn_bind_existing_member`에 시도 제한이 없어 가운데 4자리 대입 확인이 남음. §8의 "로그인 응답은 동일"은 틀림 | 반영: bind 제한을 범위에 넣음(R2-6, T3). §8 문장을 사실대로 고침 |
| 2 | 깨질 단언 누락·오지정(`:393` 누락, `:373` 오지정, `:264-285` 막연) | 반영: T1은 `:84`만, `:373`은 바꾸지 않음. T4 대상은 `:393` 하나로 정정. 규칙 위치를 "저장 직전"으로 바꿔 `:157`·`:253`은 수정 불필요 |
| 3 | CI에는 테이블 기본 권한이 없어 "수정 전 실패" 검증이 허위 | 반영: T1 테스트가 운영 상태를 직접 재현 후 `\ir`로 적용 |
| 4 | 코드 전용 응답 순서의 빈 곳(PIN 있는 단원 + 유효 코드), R2-5 불가능, 잠금 순서, 전역 잠금 DoS | 반영: §4-B 순서를 번호로 확정, R2-5 축소, 전역 잠금 삭제, §8 추가 |
| 5 | PIN 규칙 적용 위치·우선순위·P4 전화 출처 모호, `signup`의 `used_count` | 반영: R3-3(저장 직전 위치), 우선순위 P1→P4, `p_last4`로 서버·호출처 통일, `used_count` 테스트 추가, 경계 예시 추가 |
| 6 | PIN 규칙을 SQL과 TS 두 곳에 구현 | 반영: 화면 판정 삭제, 서버 단일 판정(§0, R3-5) |
| 7 | 캐시 규칙이 `persistMembersCache`와 시작 정리에서 어긋남 | 반영: 저장소에는 항상 전화 없음, 판정 한 곳(R1-5) |
| 8 | 소비자 누락(프로필 시트 미리 채움, `mergeMembers`, `bindExistingMember`) | 반영: §2-2, R1-6~R1-8, T2 영향 확인 |
| 9 | R1-4로 전화를 비울 수 없게 됨 | 반영: 의도로 명시(R1-4, §8) |
| 10 | 스냅샷 최신 정의 확인 | 확인됨. 머리말 `:21`의 원본 표기가 직전 정의임을 경고로 추가 |
| 11 | `phone`이 빈 옛 단원의 `0000`/`----` 처리 | 반영: P4 건너뜀 규칙에 포함 |
| 미확인 | 운영 DB 값(감사자는 접근 안 함), 문구 문자열 비교, 프로필 시트 테스트 | 운영 DB 값은 작성자가 읽기 전용 집계로 확인(§3), 문구 비교는 grep 0건 확인. 프로필 시트 테스트·캡처 스크립트 지원 여부는 T2에서 개발자가 확인 |
