# Plan 26b — 단원 인증 보안 보강 (전화번호 공개 차단 · 코드 전용 PIN 설정 · PIN 규칙)

> 상태: **확정 (2026-12-15 사용자 결정)**. 기준 브랜치: `main` `19f3b14`.
> 운영 DB 적용은 리뷰어(Claude)가 한다. 개발 에이전트는 `supabase/migrations/*.sql` 파일만 커밋한다(AGENTS.md §2).
> 시작 전 `.agents/rules/recurring-mistakes.md`를 읽고, 티켓마다 `/spec-check`를 먼저 실행한다. 보고 전 `/report-ready`.

## 0. 사용자 결정

| 항목 | 결정 |
|---|---|
| 인증 방식 | **PIN 유지.** 아이디/비밀번호로 바꾸지 않는다(구멍이 PIN 때문이 아니라서 바꿔도 남는다). |
| PIN 길이 | **6자리 유지.** 4자리 허용 안 함(경우의 수 1만 개). |
| 이번에 막을 것 | ① 전화번호 공개 차단 ② PIN 최초 설정을 운영진 일회용 코드로만 ③ 쉬운 PIN 거절 |
| 운영 반영 | 리뷰어가 3개 마이그레이션을 순서대로 적용하고, `memberAuthEnforced` 전환은 이 작업 뒤에 따로 결정 |

## 1. 바뀌는 것과 경로

**한 줄**: 로그인 없이 누구나 읽던 단원 전화번호를 막고, 처음 PIN을 만드는 길을 "운영진이 준 코드" 하나로 좁히고, 뻔한 PIN을 거절한다.

| 데이터 | 원천 → 저장 → 조회 → 화면 |
|---|---|
| 전화번호 | `members.phone` → (조회 경로 3개: `members` 테이블 직접 읽기 / `members_public` 뷰 / `fn_get_initial_snapshot`) → `sheetsParser` → 단원 목록·운영진 수정 화면. **변경 후**: 앞의 3개 경로 모두 비공개. 운영진은 `fn_admin_get_members_private`로만 받는다. |
| 첫 PIN 설정 | 단원 입력(이름·전화·PIN) → `fn_member_claim_pin` → `member_credentials` → 로그인. **변경 후**: 운영진 코드(`member_claim_codes`)가 반드시 필요. |
| 새 PIN | 입력 → 화면 사전 검사 → 서버 `fn_member_claim_pin` / `fn_member_signup_with_invite` / `fn_member_update_profile` → `member_credentials`. **변경 후**: 서버가 규칙으로 거절. |

## 2. 기존 코드 계약 표 (이번 세션에서 직접 연 것만)

### 2-1. DB

| 이름 | 정의 위치 | 받는 것 → 돌려주는 것 | 빠뜨리면 | 이번 작업 |
|---|---|---|---|---|
| `fn_get_initial_snapshot()` (최신) | `20261213010000_member_auth_enforce.sql:946-1156` | `() → jsonb`. 단원 `phone`은 `:971`, `boundDeviceId`는 `:977`, 가림 변수 `v_masked`는 `:962` | 최신 정의가 아닌 옛 정의를 복사하면 `gender/hasPin/pinMustReset/privacyAgreedAt`이 사라진다 | **`phone`만** 항상 `''`. `boundDeviceId`는 스위치 그대로 |
| `fn_member_auth_enforced()` | 같은 파일 `:32-40` | `() → boolean` | — | 그대로 재사용 |
| `fn_admin_get_members_private` | 같은 파일 `:899-941` | `(p_payload{adminToken}) → {success,data:[전체 단원+phone+boundDeviceId]}`. `admin` 토큰 필요 | 토큰 없이 호출하면 `ADMIN_AUTH_REQUIRED` | 그대로. 운영진 전화번호의 **유일한** 경로 |
| `fn_update_member` → `__impl` → `__body` | 래퍼는 `20261121000000_security_hardening.sql:322-335`(admin 토큰 검사 래퍼 생성 루프), `__impl`은 `20261124040000_fix_update_member_history.sql:135-141`, **`__body` 최신은 `20261128010000_fix_rpc_sync_phase3.sql:290-402`** | `phone`은 `:320`, `phone_last4`는 `:319`에서 `coalesce(p_payload->>'…', 기존값)` | 빈 문자열 `''`은 NULL이 아니라서 **저장된 번호를 지운다**(아래 규칙 R1-4) | 두 줄만 `nullif(trim(…),'')`로 |
| `members` 읽기 정책 | `20261119000000_schema_and_tables.sql:236-237` (`"Allow read members"`, `using (true)`) | — | — | 삭제 + `select` 권한 회수 |
| `members_public` 뷰 | 같은 파일 `:202-219` (`phone`, `bound_device_id` 포함) | — | 뷰는 소유자 권한으로 실행돼 `members` 권한을 회수해도 계속 읽힌다 | `anon`/`authenticated`/`public` select 회수 |
| 기존 보류 파일 | `20261213020000_members_direct_read_lockdown.sql` (정책 삭제 + `members` select 회수만, **뷰 없음**) | — | 이것만 적용하면 뷰로 전화번호가 계속 샌다 | 새 파일이 같은 문장을 포함. 리뷰어가 두 파일을 모두 적용(멱등) |
| `fn_member_claim_pin` | `20261213000000_member_auth_p1.sql:313-476` | `{name,phone,pin,claimCode?,privacyAgreed}`. 순서: 동의(`:333`) → PIN 형식(`:341`) → 이름·전화(`:349`) → **단원 조회(`:357-371`, 없으면 `MEMBER_NOT_FOUND`)** → 이미 설정(`:381-387`, `PIN_ALREADY_SET`) → 모드 확인(`:389-393`) → 코드 검사(`:395-436`) | 단원 존재 여부가 응답 코드로 새는 구조 | 코드 전용 모드의 응답 순서 변경(T3) |
| `fn_member_signup_with_invite` | 같은 파일 `:479-648` (PIN 형식 `:518`) | `{inviteCode,name,phone,part,gender?,pin,privacyAgreed}` | — | PIN 규칙 호출 추가(T4) |
| `fn_member_update_profile` | 같은 파일 `:651-851` (새 PIN `:786-823`, 다음 전화 자리수 `v_next_phone_digits` `:722/733`) | `{memberToken,…,currentPin?,newPin?}` | — | `newPin`에 PIN 규칙 추가(T4) |
| `fn_member_login` | 같은 파일 `:208-310` (없는 단원 `:246-253`은 실패를 `member:unknown`으로 기록하지만 잠금은 확인하지 않음) | `{name,phone,pin}` | — | **PIN 규칙을 걸지 않는다**(기존 PIN 로그인 보존). 형식 검사는 그대로 6자리 |
| `fn_is_valid_pin_format` | 같은 파일 `:103-108` (`^[0-9]{6}$`) | `(text) → boolean` | — | 그대로. 규칙은 **새 함수**로 분리 |
| `fn_auth_is_locked(kind,max)` / `fn_auth_record_failure(kind)` | `20261121000000_security_hardening.sql:57-73` | 15분 창 | — | 재사용. 새 kind만 추가 |
| `fn_super_issue_claim_code` / `fn_super_reset_member_pin` | `20261213000000_member_auth_p1.sql:1250-1291` / `:1188-1247` | 6자리 숫자 코드 24시간. 원문은 1회만 반환 | — | 변경 없음(운영진 화면이 이미 사용) |
| `memberClaimMode` | 읽는 곳 `member_auth_p1.sql:389-393`, 화면 `MemberClaimPinForm.tsx:32` | `app_config` 키. 값 `'open'`/`'code_only'`. 운영 DB에는 키가 **없음**(= `open`) | — | 별도 마이그레이션으로 `code_only` 기록 |

### 2-2. 화면·서비스

| 이름 | 정의 위치 | 사실 | 이번 작업 |
|---|---|---|---|
| `overlayAdminPrivateMembers` | `src/services/sheets.ts:2115-2122` (스위치 검사 `:2117`) | 스위치가 `true`일 때만 운영진 비공개 목록을 덮어씌운다 | 스위치와 무관하게 **운영진 토큰이 있으면** 덮어씌우기 |
| `persistMembersCache` | `sheets.ts:2124-2131` | 스위치 `true`일 때만 `stripAdminPrivateFields`로 전화·기기ID를 지우고 저장 | 전화는 **항상** 지움. 기기ID는 스위치 그대로 |
| `logoutAdminSession` | `sheets.ts:1841-1857` (스위치 검사 `:1850`) | 운영진 로그아웃 시 스위치 `true`일 때만 비공개값 제거 | 전화는 항상 제거 |
| 단원 캐시 로드 | `sheets.ts:232` (`loadFromStorage(STORAGE_KEYS.MEMBERS)`), 키 `moonchoir_members_v3` (`sheetsStorage.ts:2`) | 이미 전화번호가 들어 있는 **기존 브라우저 캐시**가 남아 있다 | 시작 시 운영진 토큰이 없으면 캐시의 전화 제거 후 다시 저장 |
| `mergeAdminPrivateFields` / `stripAdminPrivateFields` | `src/services/adminMembersPrivate.ts:9-33` | 병합은 `priv.phone \|\| member.phone`. `strip`은 전화와 기기ID를 **함께** 지운다 | 전화만 지우는 경로가 필요(함수 추가 또는 인자) |
| `updateMember` 동기화 | `sheets.ts:1389-1393` | `UPDATE_MEMBER`에 `...this.members[idx]`를 통째로 보낸다 → 가려진 빈 `phone`도 실려 간다 | 서버 R1-4가 방어. 화면 쪽은 변경 없음 |
| `resolvePhoneForSubmit` | `src/utils/memberPhone.ts:37-63` | 전화를 안 건드렸고 뒷자리가 있으면 `phone:''` + 뒷자리 반환 | 변경 없음. 서버 R1-4와 맞물림 |
| 레거시 기기 연동 | `LegacyPhoneBindingForm.tsx:49-52` | 목록에서 이름 선택 → **`phoneLast4`(공개)로 화면에서 먼저 대조** → 서버가 전체 번호 확인 | 전화번호 가림과 무관(뒷자리 사용). 변경 없음 |
| 실시간 구독 | `src/services/realtime/supabaseRealtime.ts:407-414` | `members`는 구독 대상이 아님 | 잠금이 실시간을 깨지 않는다 |
| PIN 6자리 검사 위치 | `MemberInviteSignupForm.tsx:74`, `MemberClaimPinForm.tsx:72`, `MemberProfileSheet.tsx:77-81`(로그인용 `MemberPinLoginForm.tsx:60`는 제외) | 형식만 검사 | T4에서 규칙 함수 호출 추가 |
| 운영진 코드 발급 화면 | `src/components/admin/SuperMemberPinPanel.tsx:194-262` | 단원별 "일회용 코드 발급", "PIN 초기화 & 코드 발급" 버튼, 코드는 1회 표시 | 변경 없음(코드 전용 전환의 전제) |
| 기존 검증 스크립트 | `supabase/tests/member_auth_enforce_check.sql:84, 345-349, 373, 389-392`, `member_auth_p1_check.sql:256-283` | `:84`와 `:373`은 **스위치 꺼짐일 때 `phone`이 보인다고 단언** / `:345`는 켜짐 시 `''` / `:256-283`은 `PIN_ALREADY_SET`·`CLAIM_CODE_REQUIRED`·`CLAIM_CODE_INVALID` 순서 단언 | 의도된 변경이므로 단언을 새 동작으로 고치고, **고친 줄을 보고서에 목록으로 적는다** |

## 3. 데이터 형식 확인 (운영 DB 읽기 전용 집계, 2026-12-15)

| 확인 | 결과 |
|---|---|
| `members.phone` 형식 | 26/26 `010-NNNN-NNNN` (대시 있음). 빈 값 0, 다른 형식 0 |
| `phone_last4` | 26/26 숫자 4자리, 26/26 전화번호 끝 4자리와 일치, `0000`/`----`/빈 값 0 |
| 단원 상태 | 26/26 `ACTIVE` |
| PIN·세션·초대 코드 | `member_credentials` 0행, `member_sessions` 0행, `member_invite_codes` 0행 |
| `memberClaimMode` 키 | 없음(→ `open`) |
| 지금 전화번호를 돌려주는 공개 RPC | 카탈로그 검색 결과 `anon`이 실행 가능한 함수 중 전화번호를 **돌려주는** 것은 `fn_get_initial_snapshot`과 `fn_admin_get_members_private`뿐(나머지는 입력 대조용). 개발자는 `grep -n "'phone'" supabase/migrations` 로 다시 확인 |
| 브라우저에 이미 저장된 전화번호 | `moonchoir_members_v3`(확인됨). 그 밖의 저장 위치는 **미확인** → 개발자가 `grep -rn "saveToStorage\|localStorage" src`로 찾아 보고. 더 있으면 같은 방식으로 정리 |
| 운영 `members_public` select 권한 | `anon`에 있음(`has_table_privilege` true) |

## 4. 규칙과 경계 예시

### A. 전화번호 비공개 (T1 서버, T2 화면)

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R1-1 | `fn_get_initial_snapshot()`의 `phone`은 스위치와 무관하게 항상 `''` | 스위치 `false`: 단원 `010-5555-1111` → `phone: ''`, `phoneLast4: '1111'` | 스위치 `false`인데도 `boundDeviceId`는 **그대로 보임**(`dev-secret-1`). 스위치 `true`면 `''` |
| R1-2 | `members`·`members_public`을 `anon`/`authenticated`가 `select` 못 한다 | `has_table_privilege('anon','members','select')` = false, `('anon','members_public','select')` = false | RPC(`fn_get_initial_snapshot`)는 `security definer`라 계속 동작 |
| R1-3 | 운영진 토큰이 있으면 화면이 `fn_admin_get_members_private`로 전화를 채운다(스위치 무관) | 운영진 로그인 → 단원 수정 창에 `010-5555-1111` 표시 | 운영진 로그아웃 → 메모리·`moonchoir_members_v3`에서 전화 제거 |
| R1-4 | `fn_update_member__body`는 빈 `phone`/`phoneLast4`로 기존 값을 덮지 않는다 | `{id, phone:'010-9999-0000', phoneLast4:'0000'}` → 저장 | `{id, phone:'', phoneLast4:''}` → **저장된 번호 유지**. `{id, phone:'  '}` → 유지 |
| R1-5 | 일반 단원(운영진 토큰 없음)의 기기에서 캐시된 전화는 제거 | 캐시에 `phone:'010-…'` 26개 → 시작 후 전부 `''`으로 다시 저장 | 운영진 토큰이 있으면 제거하지 않는다 |
| R1-6 | 기존 PIN 로그인·레거시 기기 연동은 전화번호 가림과 무관하게 동작 | 이름 선택 → 뒷자리(공개) 대조 → 서버가 전체 번호 확인 | 단원 본인 프로필 시트의 전화 칸은 빈 칸으로 시작(본인이 입력). 전화를 안 쓰면 `memberUpdateProfile`에 `phone` 키를 **보내지 않는다**(`MemberProfileSheet.tsx:96`) |

### B. 코드 전용 PIN 설정 (T3)

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R2-1 | `memberClaimMode='code_only'`이면 `fn_member_claim_pin`은 **존재 여부를 알려 주지 않는다**. 순서: 동의 → PIN 형식 → 이름·전화 입력 여부 → **`claimCode` 없으면 `CLAIM_CODE_REQUIRED`(단원이 있든 없든 동일)** → 그다음에야 조회 | 없는 번호 + 코드 없음 → `CLAIM_CODE_REQUIRED` | 없는 번호 + 코드 `123456` → `CLAIM_CODE_INVALID`(`MEMBER_NOT_FOUND`·`PIN_ALREADY_SET` 금지) |
| R2-2 | 코드가 있는 요청에서 단원이 없거나, 유효 코드 행이 없거나, 코드가 틀리면 모두 **같은 응답** `CLAIM_CODE_INVALID`, 메시지 `인증 코드가 일치하지 않거나 만료되었습니다. 운영진에게 새 코드를 요청해 주세요.` | 유효 코드 + 일치 → 성공 | 이미 PIN이 있는 단원에게 코드 없이 → `CLAIM_CODE_REQUIRED`(존재 여부 비노출) |
| R2-3 | 코드 입력 실패는 `fn_auth_record_failure`로 두 종류를 기록: `claim_code_global`(전체 30회/15분 초과 시 잠금), `claim_code:<전화 숫자>`(5회/15분). 잠기면 `code:'RATE_LIMITED'`, 메시지 `시도가 너무 많습니다. 15분 후 다시 시도해 주세요.` | 4회 실패 후 5번째 성공 → 성공 | 5회 실패 후 올바른 코드 → `RATE_LIMITED`(잠금 중). 잠금 확인은 단원 조회 **앞**에서 |
| R2-4 | `open` 모드의 기존 응답은 바꾸지 않는다(롤백 가능) | `open` + 없는 번호 → `MEMBER_NOT_FOUND`(기존) | — |
| R2-5 | `pin_must_reset = true`인 단원은 모드와 무관하게 코드 필수(기존 `:395`)이고 같은 비노출 순서를 따른다 | — | — |

### C. PIN 규칙 (T4) — 새 PIN을 **만들 때만** 적용. 로그인에는 적용하지 않는다

규칙은 DB 함수 하나 `fn_pin_policy_violation(p_pin text, p_phone_digits text) → text`가 정한다(통과면 `NULL`, 위반이면 이유 코드). 서버가 기준이다. 화면은 같은 규칙을 `src/utils/pinPolicy.ts` **한 파일**로 거울처럼 구현해 입력 직후 안내만 한다. 같은 예시표(§4-C)를 SQL 검증과 TS 테스트 양쪽에 그대로 넣는다.

| # | 위반 이유 코드 | 판정 |
|---|---|---|
| P1 | `ALL_SAME` | 6자리가 전부 같은 숫자 |
| P2 | `SEQUENTIAL` | 6자리가 한 칸씩 계속 +1(오름) 또는 −1(내림). 끝 `9→0`/`0→9` 넘어가기는 **연속으로 보지 않음** |
| P3 | `REPEATED_BLOCK` | 앞 2자리가 3번 반복(`ababab`) 또는 앞 3자리가 2번 반복(`abcabc`) |
| P4 | `CONTAINS_PHONE_LAST4` | `p_phone_digits`의 마지막 4자리가 PIN 안에 연속으로 들어 있음 (`p_phone_digits`가 4자리 미만이면 이 검사만 건너뜀) |

| PIN | 전화 끝 4자리 | 결과 |
|---|---|---|
| `135790` | `2222` | 통과(P1~P4 해당 없음) |
| `000000` | `2222` | `ALL_SAME` |
| `123456` | `2222` | `SEQUENTIAL` |
| `654321` | `2222` | `SEQUENTIAL` (내림) |
| `789012` | `2222` | **통과** (9→0은 연속 아님) |
| `121212` | `2222` | `REPEATED_BLOCK` |
| `123123` | `2222` | `REPEATED_BLOCK` |
| `372222` | `2222` | `CONTAINS_PHONE_LAST4` |
| `222219` | `2222` | `CONTAINS_PHONE_LAST4` |
| `135790` | `` (빈 값) | 통과(P4 건너뜀) |
| `12345` | `2222` | 이 함수 대상 아님(형식 위반은 `fn_is_valid_pin_format`이 먼저 `INVALID_PIN`) |

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R3-1 | 위반 시 `{success:false, code:'PIN_TOO_WEAK', message}` 반환. 메시지는 **정확히** 이 문장: P1~P3 → `너무 쉬운 PIN은 사용할 수 없습니다. 다른 번호를 입력해 주세요.` / P4 → `전화번호 뒷자리가 들어간 PIN은 사용할 수 없습니다.` | — | — |
| R3-2 | `PIN_TOO_WEAK`는 **실패 횟수로 기록하지 않는다**(잠금에 기여 금지) | 약한 PIN 10번 → 이후 올바른 PIN 설정 성공 | — |
| R3-3 | 적용 위치: `fn_member_claim_pin`(전화 = 입력 `v_phone_digits`), `fn_member_signup_with_invite`(입력 `v_phone_digits`), `fn_member_update_profile`의 `newPin`(전화 = `v_next_phone_digits`, **변경된 새 번호 기준**). `fn_member_login`·`currentPin` 검증에는 적용 안 함 | 기존에 `654321`로 만든 PIN이 있어도 로그인 가능 | 프로필에서 전화를 `…9999`로 바꾸며 PIN을 `…9999 포함`으로 바꾸면 거절 |
| R3-4 | 순서: 형식(`INVALID_PIN`) → 규칙(`PIN_TOO_WEAK`) → 코드·중복 등 나머지. **코드 전용 모드에서 규칙은 코드 검증 뒤**에 적용(코드를 소진하지 않도록, 아래 R3-5) | — | — |
| R3-5 | 코드는 PIN이 규칙을 통과한 뒤에만 사용 처리(`used_at`). 약한 PIN으로 거절될 때 코드가 소진되면 안 된다 | 약한 PIN 거절 → 같은 코드로 다시 시도 가능 | 코드 전용 + 약한 PIN + 올바른 코드 → `PIN_TOO_WEAK`, 코드 `used_at` 그대로 NULL |

> R3-4와 R2-1의 충돌 처리: 코드 전용 모드에서 응답 순서는 `CLAIM_CODE_REQUIRED` → (조회·코드 일치 확인, **아직 사용 처리하지 않음**) → `PIN_TOO_WEAK` → 사용 처리·저장. 코드가 틀린 경우 `PIN_TOO_WEAK`보다 `CLAIM_CODE_INVALID`가 먼저다.

## 5. 끝에서 끝까지 손계산

가짜 단원 `김영희`, 전화 `010-2222-2222`, PIN 없음. 운영진 코드 `482916`(24시간 유효).

1. 일반 단원 폰이 `fn_get_initial_snapshot` 호출 → 김영희 `{phone:'', phoneLast4:'2222', hasPin:false}`. `members`·`members_public` 직접 조회 → 권한 오류(`42501`).
2. 운영진 폰: 로그인 → `GET_ADMIN_MEMBERS_PRIVATE` → 김영희 `phone:'010-2222-2222'`가 목록에 합쳐져 수정 창에 보임. 파트만 바꿔 저장 → 요청 `phone:'010-2222-2222'` 그대로 → DB 유지. (비공개 목록을 못 받은 상태로 저장해도 `phone:''`이면 R1-4 때문에 유지.)
3. 김영희가 PIN 설정 화면(코드 전용 모드, 코드 칸이 처음부터 보임): `222219` 입력 → 화면 사전 검사에서 `CONTAINS_PHONE_LAST4` 안내(전송 안 함).
4. 화면 검사를 우회해 서버로 `222219` + 코드 `482916` 전송 → `PIN_TOO_WEAK`, 코드 `used_at` NULL.
5. `135790` + 코드 `482916` → 성공, `member_credentials`에 해시 1행, 코드 `used_at` 기록, 세션 토큰 발급.
6. 같은 코드 `482916`으로 다시 시도 → `CLAIM_CODE_INVALID`(유효 코드 행 없음). 없는 번호로 `482916` → **같은 문구** `CLAIM_CODE_INVALID`.
7. 로그인 `김영희/010-2222-2222/135790` → 성공(로그인에는 PIN 규칙 없음).

## 6. 티켓

> 공통: 시작 전 `/spec-check`(착수 확인 표를 PR 맨 앞에). 운영 DB에 SQL을 실행하거나 실행을 요청하지 않는다. SQL 함수는 **가장 최신 정의를 복사**해 필요한 줄만 바꾸고 복사 원본(파일:행)과 diff를 보고한다. `as any`·`eslint-disable`·테스트 skip 금지. 새 파일 400줄 이하. `package.json`·`package-lock.json` 수정 금지.
> 브랜치는 이름대로 만들고 PR은 **초안**으로 연다. 머지·배포 금지. PR 본문의 Base·CI 결과는 `gh pr view --json baseRefName,headRefName,statusCheckRollup`로 확인한 값만 쓴다.

### PR-A `feat/plan-26b-phone-lockdown` (T1 → T2)

**T1. 서버: 전화번호 경로 막기** — 파일: `supabase/migrations/20261215000000_members_phone_lockdown.sql`, `supabase/tests/members_phone_lockdown_check.sql`(새 파일, 롤백 트랜잭션)
- 목적·근거: §2-1 `members` 정책(`schema_and_tables.sql:236-237`), `members_public`(`:202-219`), 스냅샷 `enforce.sql:971`. 운영 DB에서 `anon` select가 열려 있음(§3).
- 할 일 (모두 한 파일, 멱등):
  1. `drop policy if exists "Allow read members" on members;` `revoke select on table members from public, anon, authenticated;` `revoke all on table members_public from public, anon, authenticated;` (뷰를 `drop`하지 않는다 — AGENTS.md: 기존 구조 임의 삭제 금지.)
  2. `fn_get_initial_snapshot()`을 `20261213010000_member_auth_enforce.sql:946-1156`에서 **그대로 복사**하고 `:971`의 `'phone', case when v_masked then '' else m.phone end` 한 줄만 `'phone', ''`로. `v_masked`는 `boundDeviceId`가 계속 쓴다. 끝에 `revoke all … from public; grant execute … to anon, authenticated;` 와 `notify pgrst, 'reload schema';` 유지.
  3. `fn_update_member__body`를 `20261128010000_fix_rpc_sync_phase3.sql:290-402`에서 복사하고 `:319-320` 두 줄만 `phone_last4 = coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), phone_last4)`, `phone = coalesce(nullif(trim(p_payload->>'phone'), ''), phone)`로. `revoke all … from public, anon, authenticated` 유지.
- 하지 말 것: `fn_member_*`·`fn_super_*` 수정, `boundDeviceId` 가림 조건 변경, 뷰 삭제.
- 테스트(`members_phone_lockdown_check.sql`, §4-A 예시 그대로): R1-1(스위치 꺼짐/켜짐 두 경우 phone `''`, 꺼짐일 때 `boundDeviceId` 보임), R1-2(`has_table_privilege` 4곳), R1-4(세 경우), 운영진 토큰 시드 후 `fn_admin_get_members_private`가 phone을 돌려줌. 수정 전 상태(정책 있음·phone 보임)에서 **실패하는 것을 먼저 확인**하고 결과를 적는다.
- 기존 검증 스크립트 정리: `member_auth_enforce_check.sql:84, 373`(꺼짐일 때 phone 보임 → `''`)을 고친다. 고친 줄과 이유를 보고서에 적는다. `:389-392`(정책이 삭제된 뒤 권한도 없어야 함)는 그대로 통과해야 한다.
- 테스트로 못 잡는 것: 운영 반영 뒤 실제 `anon` REST 호출은 리뷰어가 한다. 개발자는 `scripts/ci/db-check.sh`가 빈 PostgreSQL에서 통과하는지(1회·재실행 모두)만 보고한다.
- 멈출 조건: 앱이 `members`/`members_public`을 직접 읽는 코드가 하나라도 나오면(`grep -rn "from('members\|rest/v1/members\|members_public" src scripts`) 시작하지 말고 보고.

**T2. 화면: 운영진 목록 보강과 캐시 정리** — 파일: `src/services/sheets.ts`, `src/services/adminMembersPrivate.ts`, 관련 `*.test.ts`
- 목적·근거: §2-2. 지금은 스위치 `true`일 때만 운영진 목록을 보강하므로(`sheets.ts:2117`), 전화번호를 항상 가리면 운영진 화면이 빈 번호로 저장 요청을 만든다.
- 할 일:
  1. `overlayAdminPrivateMembers`의 스위치 검사 제거: 운영진 토큰이 있으면 항상 `getAdminMembersPrivate()`로 보강(`getAdminMembersPrivate`는 이미 토큰 없으면 `null`, `sheets.ts:2106-2113`).
  2. 전화만 지우는 함수를 `adminMembersPrivate.ts`에 추가(기존 `stripAdminPrivateFields`는 전화·기기ID를 같이 지우므로 그대로 두고 **재사용 가능한 형태**로). `persistMembersCache`와 `logoutAdminSession`: 전화는 항상, 기기ID는 스위치가 `true`일 때만 제거.
  3. 앱 시작(`sheets.ts:232` 로드 직후) 운영진 토큰이 없으면 캐시의 전화를 제거하고 저장소에 다시 쓴다(R1-5). §3에서 **미확인**으로 적은 다른 저장 위치가 나오면 같은 방식으로 정리하고 보고.
- 하지 말 것: 상태 계산 로직 변경, `resolvePhoneForSubmit` 변경, 새 화면.
- 테스트(§4-A): R1-3(운영진 토큰 있음 → 병합됨, 로그아웃 → 전화 제거·기기ID는 스위치 꺼짐이면 유지), R1-5(캐시에 전화 26개 + 토큰 없음 → 시작 후 전부 `''`, 저장소도 `''`; 토큰 있음 → 유지), R1-6(`MemberProfileSheet` 전화 칸 비움 → `memberUpdateProfile`에 `phone` 키 없음). 실제 결과(저장된 값)를 검사한다.
- 화면 확인(`recurring-mistakes` 13번): `node scripts/dev/capture-screens.mjs`로 390×844에서 운영진 단원 수정 창을 찍고 `scrollWidth`가 390인지 적는다. 전화 칸에 번호가 보이는지 확인.
- 멈출 조건: 운영진 토큰이 있는데도 비공개 목록 호출이 실패(`null`)하는 경로가 있으면, 그 상태에서 저장해도 전화가 안 지워지는지(R1-4) 확인하고 보고.

### PR-B `feat/plan-26b-auth-hardening` (T3 → T4 → T5) — PR-A 머지 뒤 그 위에서 시작

**T3. 서버: 코드 전용 모드의 비노출 + 시도 제한** — 파일: `supabase/migrations/20261215010000_member_auth_hardening.sql`(T4와 같은 파일에 함수를 합친다: 세 함수를 한 파일에서 한 번씩만 정의), `supabase/tests/member_auth_hardening_check.sql`(새 파일)
- 목적·근거: §2-1 `fn_member_claim_pin`(`:357-371`에서 없는 단원 → `MEMBER_NOT_FOUND`). 단원 이름은 공개이고 전화 끝 4자리도 공개라서 `010` 뒤 가운데 4자리 1만 개만 맞히면 번호가 확인된다. 응답 코드가 달라지면 그 확인 도구가 된다.
- 할 일: `fn_member_claim_pin`을 `20261213000000_member_auth_p1.sql:313-476`에서 복사해 §4-B 규칙대로 **순서만** 바꾼다. `open` 모드 동작(R2-4)은 그대로.
- 하지 말 것: `fn_member_login` 변경(없는 단원 처리 포함 — 별도 안건), 응답 문구 임의 변경(§4-B 문장만 사용).
- 테스트(§4-B 전부): R2-1(없는 번호+코드 없음 → `CLAIM_CODE_REQUIRED`, 있는 번호+코드 없음 → 같은 응답), R2-2(없는 번호+코드, 있는 번호+틀린 코드, 있는 번호+PIN 이미 있음+코드 없음), R2-3(4회 실패 후 성공, 5회 실패 후 잠금, 전체 30회), R2-4(`open` 모드 기존 응답), 코드 `failed_attempts` 5회 폐기 기존 동작 유지. 기존 `member_auth_p1_check.sql:256-283` 단언 중 코드 전용 모드가 바뀌는 곳만 고치고 목록을 보고.
- 멈출 조건: `app_config`에 `memberClaimMode`가 이미 `code_only`가 아닌 다른 값으로 들어 있는 흔적이 있으면 보고.

**T4. PIN 규칙** — 파일: 같은 `20261215010000_member_auth_hardening.sql`, `src/utils/pinPolicy.ts`(+`pinPolicy.test.ts`), `MemberClaimPinForm.tsx`, `MemberInviteSignupForm.tsx`, `MemberProfileSheet.tsx`
- 할 일:
  1. SQL: `fn_pin_policy_violation(text, text)`을 만들고(`revoke all … from public, anon, authenticated`), `fn_member_claim_pin`·`fn_member_signup_with_invite`·`fn_member_update_profile`(`20261213000000_member_auth_p1.sql:479-648`, `:651-851`에서 복사)에 R3-3~R3-5대로 호출 추가. `fn_is_valid_pin_format`은 그대로.
  2. 화면: `pinPolicy.ts` 한 파일에 같은 판정을 구현하고 세 화면의 6자리 검사(`MemberClaimPinForm.tsx:72`, `MemberInviteSignupForm.tsx:74`, `MemberProfileSheet.tsx:77-81`) 뒤에서 호출. 위반 시 R3-1의 **문장 그대로** 안내하고 서버 전송을 막는다. 서버가 `PIN_TOO_WEAK`를 돌려주면 같은 문장을 표시. 전화 끝 4자리는 화면에 이미 있는 입력값에서 구한다(프로필 시트는 바뀐 번호가 있으면 그 번호, 없으면 자기 `phoneLast4`).
  3. `MemberPinLoginForm.tsx`는 건드리지 않는다(R3-3).
- 테스트: §4-C 표 **11행 전부**를 SQL 검증과 `pinPolicy.test.ts` 양쪽에 그대로 넣는다. R3-2(약한 PIN 10번 후 성공), R3-5(코드 전용 + 약한 PIN → 코드 `used_at` NULL), R3-3 두 번째 예시(프로필에서 전화·PIN 동시 변경). 기존 검증 스크립트에서 새 규칙에 걸리는, **새 PIN을 만드는 호출**의 고정값만 규칙 통과 값으로 바꾸고 바꾼 줄 목록과 이유를 보고. 지금 확인된 대상은 `member_auth_p1_check.sql:157`(`123456`, `ALL_SAME`이 아니라 `SEQUENTIAL`)과 `:253`(`999999`, `ALL_SAME`; 이 줄은 원래 `PIN_ALREADY_SET`을 기대하므로 값을 바꾸면 기대 결과가 그대로 유지된다). 로그인 호출(`:314`의 `000000`, `:439`의 `654321`)과 직접 시드한 해시(`member_auth_enforce_check.sql:37`)는 규칙 대상이 아니므로 **바꾸지 않는다.** 이 밖에 걸리는 줄이 나오면 `/spec-check` 단계에서 목록으로 보고한다(`:199`·`:219`의 `112233`, `:447`의 `778899`는 규칙을 통과해야 한다).
- 화면 확인: 390×844로 PIN 설정 화면에서 약한 PIN 안내 문구가 잘리지 않는지, 버튼 높이 ≥44px, `scrollWidth` 390 확인.
- 하지 말 것: 4자리 허용, 로그인에 규칙 적용, 규칙 목록을 SQL·TS 외에 세 번째 곳에 복제.

**T5. 코드 전용 모드 켜기 (파일만 만든다)** — `supabase/migrations/20261215020000_member_claim_code_only.sql`
- 내용은 **한 문장**: `insert into app_config (key, value, description) values ('memberClaimMode','code_only','Plan 26b: 처음 PIN 설정은 운영진 일회용 코드가 있어야 한다') on conflict (key) do update set value = excluded.value;`
- 이 파일은 **개발자가 운영에 적용하지 않는다.** 리뷰어가 운영진이 코드를 나눠 줄 준비가 됐는지 확인한 뒤 마지막에 적용한다. 되돌리기: 같은 모양의 문장으로 `'open'`을 쓰는 새 마이그레이션.
- 테스트: `member_auth_hardening_check.sql`에 이 파일을 적용한 뒤 R2-1의 `app_config` 값이 `code_only`임을 확인하는 줄 하나(롤백 트랜잭션 안에서 해당 문장을 실행해 검증).

## 7. 리뷰어 적용 순서 (개발자 참고)

1. `20261213020000_members_direct_read_lockdown.sql` → `20261215000000_members_phone_lockdown.sql` (PR-A 머지 뒤). 직후 `anon` 직접 조회 실패, 스냅샷 `phone ''`, 운영진 비공개 목록 정상 확인.
2. `20261215010000_member_auth_hardening.sql` (PR-B 머지 뒤).
3. 운영진 코드 배포 준비 확인 → `20261215020000_member_claim_code_only.sql`.
4. `memberAuthEnforced` 전환은 이 뒤에 별도 결정(PIN을 설정한 단원 수 확인 필요).

## 8. 알려진 한계 (이번에 해결하지 않음)

- `phoneLast4`·이름·파트는 계속 공개(기기 연동 목록에 필요). 그래서 전화번호가 완전히 비밀이 되는 것은 아니고, **코드 전용 모드와 시도 제한(T3)이 이 한계를 막는 장치**다.
- 일부러 5번 틀려 남의 계정을 15분씩 잠글 수 있고, 일부러 틀린 코드로 남의 코드를 폐기할 수 있다(코드 5회 실패 시 폐기). 계정 단위 잠금의 본질적 한계로, 운영진이 코드를 다시 발급한다.
- `boundDeviceId`는 `memberAuthEnforced` 전환 전까지 공개.
- `fn_member_login`은 없는 단원 시도를 기록만 하고 잠그지 않는다(응답은 동일). 별도 안건.

## 9. 점검표

- [x] 계약 표의 이름에 파일:행이 있고 이번 세션에서 열었다 (`fn_member_claim_pin`·`fn_member_login` 등은 `20261213000000_member_auth_p1.sql`을 전체 읽음)
- [x] 변환·비교하는 값의 형식 확인: 전화 `010-NNNN-NNNN` 26/26, last4 일치 26/26 (§3). 저장소의 다른 전화 사본은 **미확인** → T2에서 확인
- [x] 규칙마다 경계 예시가 있고 티켓 테스트에 옮겼다
- [x] 원천 → 화면 경로를 한 건 손으로 계산했다 (§5)
- [x] 같은 판정을 두 군데서 하지 않게 했다: PIN 규칙은 서버 함수 하나가 기준, 화면은 `pinPolicy.ts` 한 파일(같은 예시표로 양쪽 검증)
- [ ] spec-audit 독립 검토 — 이 문서 아래 "검토 기록"에 결과를 붙인다
- [ ] CI 가드 추가: 이번엔 추가하지 않음. 이유: 새로 막을 반복 실수 유형이 아니라 신규 정책이라서. 단, `members_public`/`from('members` 직접 읽기 금지를 `scripts/ci/guards.sh`에 넣을지는 리뷰어가 PR-A 검토 때 판단

## 검토 기록

(spec-audit 결과를 여기에 붙인다)
