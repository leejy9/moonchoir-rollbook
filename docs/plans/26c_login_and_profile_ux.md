# Plan 26c — 로그인·가입·PIN 화면 개편과 개인정보·관리자 단원 창 정리

> 상태: **확정 (2026-12-16 사용자 결정), spec-audit 반영본**. 기준 브랜치: `main` `21f8ba4`.
> 운영 DB 적용은 리뷰어(Claude)가 한다. 개발 에이전트는 `supabase/migrations/*.sql` 파일만 커밋한다(AGENTS.md §2).
> 시작 전 `.agents/rules/recurring-mistakes.md`를 읽고, 티켓마다 `/spec-check`를 먼저 실행한다. 보고 전 `/report-ready`.
> Plan 26(`26_member_pin_auth_and_signup.md`), 26b(`26b_member_auth_hardening.md`)의 후속이다. 26b의 PR-A·PR-B는 이미 머지·운영 적용됐다.

## 0. 사용자 결정 (확정)

| 항목 | 결정 |
|---|---|
| 로그인 | **이름 + PIN만.** 전화번호는 로그인에 쓰지 않는다. 일반 로그인 화면처럼 단순하게 |
| 화면 구성 | 로그인 한 장 + 링크 2개: **PIN 재설정**(비밀번호 찾기 자리), **회원가입**(초대 코드). PIN 방식이 영구적으로 보이지 않게 일반 로그인 모양으로 만든다 |
| 운영진 코드가 필요한 곳 | **회원가입(초대 코드)** 과 **잊은 PIN 재설정(운영진이 초기화한 뒤 주는 코드)** 두 곳뿐. 처음 PIN 설정, 로그인한 상태의 PIN 변경에는 코드 불필요 |
| 처음 PIN 설정 | 이미 로그인된(기기 연동된) 단원에게 **팝업**: 동의 → 본인 확인(이름 자동, 전화번호 입력) → 새 PIN → PIN 확인 → 완료. 이름·전화번호 서버 확인은 **마지막 저장 때 한 번** |
| 위험 감수 | 처음 PIN 설정은 이름+전화번호만으로 가능(남이 먼저 만들 수 있는 위험은 감수). 대신 **이름 하나당 15분에 5번**, 틀렸을 때 문구는 항상 같다 |
| 성별 | **남자 / 여자 토글만.** 저장값 `남성` / `여성`(운영에 이미 이 모양 1건). **기존 저장값은 건드리지 않는다.** 서버는 계속 자유 문자열 |
| 동명이인 | 이번에 대응하지 않는다(26명 이름 모두 다름). 뒷 4자리 공개를 없애는 것은 나중에 **닉네임**으로 바꿀 때 한다 |
| 폐기 | 26b의 "처음 PIN 설정도 코드 필수" 파일(`20261215020000_member_claim_code_only.sql`)은 **적용하지 않고 저장소에서 지운다** |

## 1. 바뀌는 것과 경로

**한 줄**: 로그인을 이름+PIN으로 단순화하고, 가입·PIN 재설정·처음 PIN 설정 화면을 정리하며, 개인정보 시트와 관리자 단원 창에 성별을 넣고 배치를 효율화한다.

| 데이터 | 원천 → 저장 → 조회 → 화면 |
|---|---|
| 로그인 | 이름·PIN → `fn_member_login`(이름으로 단원 1명) → `member_sessions` 토큰 → `setMemberSessionToken` |
| 본인 연락처 | `members.phone` → `fn_member_session_check`(토큰 소유자 본인 것만) → 개인정보 시트 **화면 메모리**(저장소·공개 목록에는 넣지 않음) |
| 성별 | 토글 → 본인: `fn_member_update_profile` / 관리자: `UPDATE_MEMBER` → `fn_update_member__body` → `members.gender` → `fn_get_initial_snapshot` → 관리자 단원 창 |
| 처음 PIN 설정 | 팝업 → `fn_member_claim_pin`(열린 모드 분기) → `member_credentials` → 토큰 |

## 2. 기존 코드 계약 표 (이번 세션에서 직접 연 것만)

### 2-1. DB (운영에 적용된 최신 정의)

| 이름 | 정의 위치 | 받는 것 → 돌려주는 것 | 호출부 | 이번 작업 |
|---|---|---|---|---|
| `fn_member_login` | `20261213000000_member_auth_p1.sql:208-310` (입력 검사 `:220-226`, 조회 `:228-244` `limit 1`, 없음 `:246-253`, 잠금 `:255-261`, 초기화 필요 `:263-269`, PIN 없음 `:271-278`, 불일치 `:280-287`). **grant/revoke는 `:982-983`에 따로 있다** | `{name,phone,pin}` | `memberAuth.ts:211` → `sheets.ts:2684` → `MemberPinLoginForm.tsx:67`, 테스트 `memberAuth.test.ts`, `supabase/tests/member_auth_p1_check.sql` 8곳 | 이름으로 찾도록 변경(R4). 메시지가 나오는 4곳(`:224`, `:251`, `:276`, `:285`) 모두 새 문구 |
| `fn_member_claim_pin` | **`20261215010000_member_auth_hardening.sql:86-368`** (최신, grant `:362-363`). 코드 전용 분기는 그 앞, **열린 모드 분기 `:236-320`** | `{name,phone,pin,claimCode?,privacyAgreed}` | `sheets.ts:2688` → `MemberClaimPinForm.tsx:88` | 열린 모드 분기만 잠금·동일 문구(R5). 코드 전용 분기 그대로 |
| `fn_member_signup_with_invite` | 같은 파일 `:370-554` (`ALREADY_MEMBER` `:484`, PIN 규칙 `:490-494`, 초대 소모 `:496`) | `{inviteCode,name,phone,part,gender?,pin,privacyAgreed}` | `MemberInviteSignupForm.tsx`, 테스트 `member_auth_p1_check.sql:151-165` | 같은 이름이면 **응답 통일**(R6-1) |
| `fn_member_update_profile` | 같은 파일 `:556-771` (`DUPLICATE_MEMBER` `:686`, 새 PIN 블록 `:692`, PIN 규칙 `:718`, 저장 `:726`; 성별은 `p_payload ? 'gender'`일 때만 `:629-633`) | `{memberToken,name?,phone?,gender?,joinedAt?,currentPin?,newPin?}` | `MemberProfileSheet.tsx:93-99` | 이름 변경 시 같은 이름 거절(R6-2) |
| `fn_member_session_check` | `20261213000000_member_auth_p1.sql:919-980` (조회 `:938-952`, **grant/revoke는 `:1000-1001`**). 지금 `member`에 전화번호 없음 | `{memberToken}` | **호출부 없음**(`sheets.ts:2708`과 서비스 `memberAuth.ts:281-292`만 있음) | 본인 `phone` 추가(R7) |
| `fn_member_request_pin_reset` | 같은 파일 `:854-899` | `{name,phone}` | `MemberPinLoginForm.tsx:118` | 변경 없음 |
| `fn_super_reset_member_pin` / `fn_super_issue_claim_code` | 같은 파일 `:1188-1247` / `:1250-1291` (초기화는 `member:<id>` 실패 기록도 지움) | 코드 6자리 24시간 | `SuperMemberPinPanel.tsx` | 변경 없음 |
| `fn_update_member__body` (최신) | **`20261215000000_members_phone_lockdown.sql:244-356`**. 수정 `update`에 **`gender` 열이 없다** | 관리자 단원 수정 | `sheets.ts:1389-1401` `UPDATE_MEMBER` | `gender = coalesce(nullif(trim(p_payload->>'gender'),''), gender)` 추가(R8) |
| `fn_get_initial_snapshot` | 같은 파일 `:27-234` | 단원에 `gender`, `hasPin`, `pinMustReset`, `privacyAgreedAt` | 앱 시작 | 변경 없음 |
| `20261215020000_member_claim_code_only.sql` | main에 있음 | `memberClaimMode='code_only'` | `supabase/tests/member_auth_hardening_check.sql:8`, `:102` | **삭제**, 테스트는 롤백 트랜잭션 안에서 같은 값을 직접 설정 |

### 2-2. 화면·서비스·스타일·테스트

| 이름 | 정의 위치 | 사실 | 이번 작업 |
|---|---|---|---|
| `BindingModal` | `src/components/BindingModal.tsx:1-167` (모드 `:19`, 탭 `:60-90`, 임시 링크 조건 `!isAuthEnforced && effectiveMode !== 'LEGACY'` `:143`). 쓰는 곳: `App.tsx:452`(첫 연동), `:681-684`(기기 변경 `onChangeBinding` `:536`) | 탭 3개 + 작은 링크 | 로그인 한 장 + 링크로 개편(T2). **기기 변경 경로도 같은 화면**이 쓰므로 `onClose`가 있을 때 닫기 동작 유지 |
| `MemberPinLoginForm` | `src/components/auth/MemberPinLoginForm.tsx:1-293` (전화 포함 요청 `:67-70`, 재설정 요청 모드 `:33`, `:118-284`, 읽기 전용 이름 `readOnlyIdentity` `:164`, `:241`) | 이름·전화·PIN | 전화칸·`initialPhone` 제거(T2). 재설정 요청은 별도 화면으로 이동 |
| `MemberClaimPinForm` | `src/components/auth/MemberClaimPinForm.tsx:1-267` (성공 후 처리 `bindDeviceProfile`, `setMemberSessionToken`, `refreshRemoteData`, `getMembers(true)` `:110-125` 부근) | 이름·전화·(코드)·PIN·동의 | 재설정 2단계가 이 PIN 입력·성공 처리를 **그대로 쓴다**(R18-1) |
| `MemberInviteSignupForm` | `src/components/auth/MemberInviteSignupForm.tsx:1-355` (성별 `GENDER_PRESETS` `:20` = `선택 안 함/여성/남성/직접입력`, `onSwitchToClaim` `:17`, `:145`) | 초대 코드 가입 | 회원가입 화면으로 정리, 성별은 `GenderToggle`로 교체, `onSwitchToClaim` 제거(T2). 400줄 이하 |
| **`MemberProfileSheet` 안의 폼** | `MemberProfileSheet.tsx:331-341`(`isPinUnset`이면 `MemberClaimPinForm`, `readOnlyName`·`requireClaimCode`), `:343-352`(PIN 있고 토큰 없으면 `MemberPinLoginForm`, `initialPhone`, `readOnlyIdentity`, `onSwitchToClaim`) | 시트가 직접 로그인·PIN 설정 폼을 품고 있다 | R19-1 |
| `LegacyPhoneBindingForm` | `src/components/auth/LegacyPhoneBindingForm.tsx:49-52` | 이름 선택 + 공개 `phoneLast4` 대조 + 서버 전체 번호 확인 | 변경 없음. `전화번호로 들어가기 (임시)`로만 연결 |
| `PinSetupBanner` | `src/components/auth/PinSetupBanner.tsx:1-34`, 조건 `src/App.tsx:430-442`, 사용 `:470-478`, 프로필 탭 배지 `:652` | PIN 없는 단원에게 배너 | **팝업으로 교체**(T3). 조건 변수(`needsPinSetup`, `pinBannerDismissed`)는 재사용. 이 값은 `activityModel.currentMember`(병합 정리된 단원, `useMemberActivityModel.ts:72-76`)로 계산됨 |
| `MemberProfileSheet` 본체 | `MemberProfileSheet.tsx:1-358` (저장 `handleSave` `:53`, PIN 변경 상태 `:44`, 요청 `:93-99`(**`gender: gender.trim()`을 항상 보냄** `:97`), 이름 `:213`, 연락처 `:229`, 성별 자유 입력 `:250`, 입단일자 `:267`, `PIN 변경하기` `:295`, 키패드 3개 `:298-320`) | 세로 4칸 | T4, T5 |
| 시트 스타일 | `src/styles/v3/profile.css:544-575` | 열림·닫힘 효과 없음 | 효과 추가(T3·T4). `slideUp`(`src/index.css:1632`) 참고 |
| `sheetsService.memberSessionCheck` | `sheets.ts:2708`, `memberAuth.ts:281-292`, 타입 `MemberSessionCheckResult`(`:28-34`)·`MemberAuthProfile`(`:5-16`) | 호출부 없음 | 세션 확인 전용 타입 `MemberSessionProfile = MemberAuthProfile & { phone?: string }`를 **따로** 만든다(로그인·claim 응답 타입에는 `phone`을 넣지 않는다) |
| `MemberLoginPayload` | `memberAuth.ts:43-47` (`phone: string` 필수) | 테스트 `memberAuth.test.ts`(`:83`, `:97`, `:261-268`)가 phone 전송을 단언 | `phone`을 **제거**하고 테스트를 고친다 |
| 관리자 단원 수정 창 | `src/components/MemberProfileModal.tsx` (폼 `:447`, 그리드 `:448`: 단원명 `:449`, 파트 `:461`(직접 입력칸 `:480-493`), 연락처 `:505`, 단원 상태 `:530`(반폭 칸, `full-width` 아님), 시스템 역할 `:714-728`, 입단일 `:731`, 메모 `:741`; 저장 객체 `updatedMember = {...formData, …}` `:355-362`; `isDirty` `:190-199`에 **gender 없음**) | 성별 칸 없음 | T6 |
| **관리자 저장 경로** | `sheets.ts:1389-1401` `updateMember`가 `{...this.members[idx], …}` 전체를 `UPDATE_MEMBER`로 보냄 | 성별 키가 **항상** 실린다 → 서버 R8-1이 저장하면 오래된 값이 최신 값을 덮는 새 위험 | R17-3 |
| 관리자 창 CSS | `src/index.css:4346-4372`(`.form-responsive-grid` 2열, 600px 이하 1열, `.full-width` `!important`), `:268-270`(MOBILE 모드 컨테이너 1열 강제, 명시도 0,3,0) | — | 새 파일 `src/styles/v3/…`에 새 클래스(`index.css`에 쌓지 않음, 반복 실수 9번) |
| `Member.gender` | `src/types/rollbook.ts:85` | `gender?: string` | 변경 없음 |
| **깨질 기존 테스트** | `supabase/tests/member_auth_hardening_check.sql:266-273`(열린 모드 없는 사람 → `MEMBER_NOT_FOUND`), `member_auth_p1_check.sql:151-165`(`ALREADY_MEMBER`, 초대 미소모), `:310`(병합 단원 로그인은 **이름이 달라서** 이름 로그인의 MERGED 제외를 검증하지 못함), `member_auth_p1_check.sql:366-373`(`DUPLICATE_MEMBER`는 유지, R6-2 순서), `src/services/memberAuth.test.ts:81-97`, `:261-281`, `src/components/MemberProfileModal.test.tsx:157-180`(연락처 안내문 두 문구), `src/components/auth/MemberInviteSignupForm.test.tsx:133`(`ALREADY_MEMBER` → 전환 버튼), `src/components/profile/MemberProfileSheet.test.tsx`(빈 `initialPhone`을 시험), `src/components/auth/PinTooWeakUi.test.tsx`(PIN 입력 UI) | — | 각 티켓에서 의도된 변경만 고치고 **고친 줄 목록**을 보고 |

## 3. 데이터 형식 확인 (운영 DB 읽기 전용 집계, 2026-12-16)

| 확인 | 결과 |
|---|---|
| 단원 이름 중복(`ACTIVE`/`INACTIVE`, `trim(name)`) | 26명 중 고유 26개. 중복 0 |
| 성별 | 25명 빈 값, 1명이 `남성` 또는 `여성`(`남성`/`여성` 집합에 1건). `남자/여자/기타`와 그 밖의 모양 0 |
| PIN | `member_credentials` 2행, 초기화 필요 0, 유효 코드 0 |
| 설정 | `memberAuthEnforced='false'`, `memberClaimMode` 키 없음(열린 모드) |
| 전화번호 | 26/26 `010-NNNN-NNNN`, `phone_last4` 일치 26/26 |
| 동의 시각 | `fn_get_kst_now_string()`(`20261119000001_rpc_functions.sql:8-13`) = `YYYY-MM-DD HH24:MI:SS`(시간대 없는 KST). 화면은 앞 10글자만 쓴다 |

## 4. 규칙과 경계 예시

### A. 서버 (T1)

내부 도우미 `fn_member_name_count(p_name text, p_exclude_id text default null) → integer`를 새로 만들고(`revoke all … from public, anon, authenticated`) **로그인·가입·개명이 모두 이것을 쓴다**(같은 판정을 세 곳에 쓰지 않는다). 기준: `trim(name) = trim(p_name)` 이고 `status in ('ACTIVE','INACTIVE')` 이고 `id <> p_exclude_id`.

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R4-1 | `fn_member_login`: `fn_member_name_count`가 **1**이고 PIN이 맞으면 성공. 보낸 `phone`은 **무시**(옛 앱 호환) | `{name:'홍길동', pin:'135790'}` → 성공 | `{name:' 홍길동 ', phone:'010-9999-9999', pin:'135790'}` → 앞뒤 공백 무시, 전화 무시, 성공 |
| R4-2 | 입력 검사(이름 비어 있음, PIN 형식 위반)·이름 없음·PIN 틀림·PIN 미설정 → **모두** `INVALID_CREDENTIALS`, 메시지 `이름 또는 PIN이 일치하지 않습니다.` | 없는 이름 → 위 응답 | PIN 미설정 단원 → 위 응답(`member:<id>` 실패 기록은 기존대로) |
| R4-3 | 같은 이름이 **2명 이상**이면 **잠금 확인·`PIN_RESET_REQUIRED` 판정보다 먼저** R4-2 응답 | 이름이 같은 `ACTIVE` 2행 시드 → 둘 다 실패 | `ACTIVE` + `INACTIVE` 같은 이름 → 둘 다 실패. `ACTIVE` + `MERGED` 같은 이름 → 개수 1이라 `ACTIVE` 쪽 성공. 한 명이 5회 틀려 잠긴 상태로 같은 이름 2명이어도 `PIN_LOCKED`가 새지 않는다 |
| R4-4 | 잠금(5회/15분), `PIN_RESET_REQUIRED`(기존)는 개수가 1일 때만 | 5회 틀림 → 6번째 `PIN_LOCKED` | 운영진 초기화된 단원 → `PIN_RESET_REQUIRED`(PIN 맞고 틀림과 무관) |
| R5-1 | `fn_member_claim_pin` **열린 모드**: 조회 **앞**에서 `claim_name:<trim(이름)>` 실패가 15분 5회 이상이면 `RATE_LIMITED`, 메시지 `시도가 너무 많습니다. 15분 후 다시 시도해 주세요.` | 4회 실패 후 5번째 성공 → 성공 | 5회 실패 뒤 올바른 번호 → `RATE_LIMITED` |
| R5-2 | 이름·전화 조합이 없으면(없는 이름, 맞는 이름+틀린 번호) 실패 기록 후 **같은 응답** `{code:'IDENTITY_MISMATCH', message:'이름 또는 전화번호가 맞지 않습니다.'}`. 열린 모드에서 `MEMBER_NOT_FOUND`는 더 이상 쓰지 않는다 | 없는 이름 → 위 응답 | 맞는 이름 + 틀린 번호 → **글자까지 같은** 응답 |
| R5-3 | 성공하면 그 이름의 `claim_name:` 기록을 지운다. 이후 순서(`PIN_ALREADY_SET`, 초기화 필요 시 코드, PIN 규칙, 저장)는 기존 그대로 | — | `PIN_TOO_WEAK`는 실패로 기록하지 않는다(26b R3-2) |
| R5-4 | 코드 전용 분기와 `pin_must_reset` 코드 흐름은 건드리지 않는다 | 초기화된 단원 + 올바른 코드 → 성공 | — |
| R6-1 | `fn_member_signup_with_invite`: `fn_member_name_count(이름)`이 1 이상이면 **번호가 같든 다르든** `{code:'NAME_TAKEN', message:'같은 이름의 단원이 이미 있습니다. 운영진에게 문의해 주세요.'}`. **`ALREADY_MEMBER` 코드와 `existingMemberId`는 더 이상 돌려주지 않는다**(번호가 맞았는지 알려 주는 단서가 되어, 초대 코드만 있으면 R5 시도 제한을 우회하기 때문). 순서: 잠금·동의·형식·코드 검증(기존) → `NAME_TAKEN` → PIN 규칙 → 초대 소모. `used_count`는 줄지 않는다 | 새 이름 → 가입 | 같은 이름+같은 번호 → `NAME_TAKEN`(위와 글자까지 같음). `INACTIVE` 이름도 `NAME_TAKEN`(의도: 퇴단자 재가입은 운영진이 처리) |
| R6-2 | `fn_member_update_profile`: 이름을 **바꿀 때** 기존 `DUPLICATE_MEMBER`(이름+전화 같음) 검사 **다음에** `fn_member_name_count(새 이름, 내 id)`가 1 이상이면 `NAME_TAKEN`. 이름을 안 바꾸면 이 검사를 건너뛴다 | 이름 그대로 저장 → 성공 | 같은 이름+같은 번호로 변경 → `DUPLICATE_MEMBER`(기존 테스트 `:366-373` 유지). 같은 이름+다른 번호 → `NAME_TAKEN` |
| R7-1 | `fn_member_session_check` 성공 응답의 `member`에 `phone`(본인 번호)을 넣는다. **로그인·가입·claim·`update_profile` 응답과 스냅샷에는 넣지 않는다**(응답 키 목록으로 검사) | 내 토큰 → 내 번호 | 만료·잘못된 토큰 → `MEMBER_AUTH_REQUIRED`, 번호 없음 |
| R8-1 | `fn_update_member__body`의 성별: `gender = coalesce(nullif(trim(p_payload->>'gender'),''), gender)` | `{gender:'여성'}` → 저장 | `{gender:''}`·`{gender:'  '}`·키 없음 → 기존 값 유지 |

### B. 화면

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R9-1 | **로그인(첫 화면)**: 제목 `로그인`, 입력 `이름` 1칸 + `PIN`(점 6칸 + 숫자 키패드), 버튼 `로그인`. 전화번호 칸 없음. 아래 `PIN을 잊으셨나요?` + 버튼 `PIN 재설정`, 구분선 뒤 `처음 오셨나요?` + 버튼 `회원가입`, 맨 아래 작은 글씨 버튼 `전화번호로 들어가기 (임시)` | 이름 + PIN 6자리 → 로그인 | `memberAuthEnforced==='true'`이면 `전화번호로 들어가기 (임시)`를 표시하지 않는다(`BindingModal.tsx:143` 조건과 같음). `onClose`가 있는 호출(`App.tsx:681-684`)에서는 기존처럼 닫기 수단이 있다 |
| R9-2 | 로그인 실패 시 서버 `message` 그대로 표시, PIN만 비운다(이름 유지). `PIN_RESET_REQUIRED`면 `PIN 재설정` 2단계(코드 입력)로 이름을 넣어 보낸다 | 틀린 PIN → 메시지 + PIN 비움 | — |
| R10-1 | **PIN 재설정**: 2단계 표시 `① 재설정 요청` `② 코드 입력`. ①: `이름`, `전화번호`, 버튼 `재설정 요청`(`fn_member_request_pin_reset`), 성공 시 서버 문구 `초기화 요청이 접수되었습니다. 운영진 확인 후 안내해 드립니다.`. 링크 `운영진에게 코드를 받았어요` → ②. ②: `이름`, `전화번호`, `인증 코드`(6자리 숫자), `새 PIN`, `새 PIN 확인`, 개인정보 동의, 버튼 `PIN 설정 완료`(`fn_member_claim_pin`) | ① 요청 → 안내 문구 | `PIN 설정 완료`의 성공 처리는 R18-1 공용 함수 |
| R11-1 | **회원가입**: 초대 코드 → 이름·전화번호·파트·성별(`GenderToggle`) → 새 PIN·확인 → 동의 → `회원가입`. 서버 `NAME_TAKEN` 문구를 그대로 표시. `ALREADY_MEMBER` 처리(전환 버튼)는 없앤다 | — | 성별을 안 골라도 가입 가능(빈 값). 가입 폼의 `직접입력`·`선택 안 함` 선택지는 없어진다 |
| R12-1 | **PIN 설정 팝업**: 제목 `PIN 로그인으로 바뀝니다`, 본문 `보안을 위해 앞으로는 이름과 PIN으로 로그인합니다. 지금 PIN을 만들어 두세요.`, 버튼 `PIN 만들기`(주), `나중에`(보조). 단계: ① `개인정보 수집·이용 동의`(`동의하고 계속`) → ② `본인 확인`(이름은 `activityModel.currentMember.name`으로 **채워 두되 고칠 수 있음**, `전화번호` 입력, `확인`) → ③ `새 PIN` → ④ `새 PIN 확인` → 완료 `PIN 설정이 완료되었습니다.`(`확인`) | 전화번호가 맞으면 ④에서 서버 저장 후 완료 | ②에서 서버 확인은 **하지 않는다**(R5 오라클 방지) |
| R12-2 | **서버 응답별 이동**: `IDENTITY_MISMATCH` → ②로(서버 문구 + `계속 안 되면 운영진에게 문의해 주세요.`) / `PIN_TOO_WEAK` → ③으로(서버 문구, 입력 비움) / `RATE_LIMITED` → 문구만 / `CLAIM_CODE_REQUIRED`·`CLAIM_CODE_INVALID`(초기화된 단원, ②의 코드 칸) → ②로 / `INVALID_PIN` → ③으로 / `INVALID_INPUT`·`PRIVACY_REQUIRED` → 해당 단계로(`PRIVACY_REQUIRED`는 ①) / 네트워크·서버 오류(`NETWORK_ERROR`, `HTTP_*`, `BACKEND_UNAVAILABLE`, `memberAuth.ts:163-193`) → ④에 머물며 `서버와 통신하지 못했습니다. 잠시 후 다시 시도해 주세요.`와 다시 시도 버튼 / `PIN_ALREADY_SET` → `이미 PIN이 설정되어 있습니다.` 표시 후 닫기 + `refreshRemoteData`로 `hasPin`을 갱신하고 `pinBannerDismissed`를 true로 / 성공 → R18-1 | — | — |
| R12-3 | 표시 조건은 기존 배너와 같다(`App.tsx:430-442`, 오버레이·뉴스가 열려 있지 않을 때). `pinMustReset`인 단원은 ②에 `인증 코드`(6자리) 칸이 추가되고 본문이 `운영진이 PIN을 초기화했습니다. 받은 코드를 입력해 새 PIN을 만들어 주세요.`로 바뀐다. `memberAuthEnforced==='true'`이면 `나중에`를 표시하지 않는다 | 이미 PIN 있는 단원 → 팝업 안 뜸 | 홈 배너는 없앤다. 프로필 탭 배지(`App.tsx:652`)는 그대로 |
| R13-1 | **성별 토글**(`GenderToggle`, 한 곳에 만들어 가입·개인정보 시트·관리자 창이 재사용): `남자` / `여자`, 저장값 `남성` / `여성`. 현재 값이 `남성`/`여성`이면 해당 칸 선택 표시. 이미 선택된 칸을 다시 눌러도 해제되지 않는다 | 빈 값 → `여자` → `여성` | 현재 값이 그 밖의 문자열(`기타` 등)이면 두 칸 모두 비선택 + 작은 글씨 `기존 입력값: 기타`. 토글을 누르기 전에는 **저장 요청에 `gender` 키를 넣지 않는다** |
| R14-1 | **개인정보 시트**: 이름·성별 한 줄 50:50, 아래 `연락처`(본인 번호), `입단일자`, `저장`. 토큰이 있으면 열릴 때 `memberSessionCheck`로 본인 `phone`을 받아 채운다 | `010-5555-1111` 표시 | 받은 번호를 `localStorage`·`sheetsService.members`에 넣지 않는다 |
| R14-2 | 번호를 불러오는 중·실패면 칸에 `불러오는 중…` / `연락처를 불러오지 못했습니다.`를 보이고, **번호를 비워 저장 요청을 만들지 않는다** | — | — |
| R14-3 | 저장 요청은 **바뀐 칸만** 보낸다(이름·번호·성별·입단일자). 지금 `gender: gender.trim()`을 항상 보내는 `MemberProfileSheet.tsx:97`을 고친다. PIN 변경은 이 저장에 섞지 않는다 | 이름만 바꾸면 `{memberToken,name}`만 | 성별을 안 건드렸으면 `gender` 키 없음 |
| R15-1 | **PIN 변경**: `PIN 변경` 버튼 → 한 번에 키패드 하나씩 3단계, 진행 `1/3`, 제목 `현재 PIN` → `새 PIN` → `새 PIN 확인`, 6자리를 채우면 자동으로 다음 단계, 위쪽 `뒤로`. 마지막에 `memberUpdateProfile({memberToken,currentPin,newPin})`만 보낸다. 완료 `PIN이 변경되었습니다.`(`확인`) | 세 단계 통과 → 완료 | `새 PIN` ≠ `확인` → `두 번 입력한 PIN이 일치하지 않습니다. 다시 확인해 주세요.` 후 2단계로. `CURRENT_PIN_MISMATCH` → 1단계 + 서버 문구. `PIN_TOO_WEAK` → 2단계 + 서버 문구. `PIN_LOCKED` → 서버 문구 표시 후 시트로 |
| R16-1 | **시트 움직임**(`MemberProfileSheet`, PIN 팝업): 열릴 때 배경 페이드인(약 200ms) + 본문 아래에서 올라옴(약 280ms), 닫을 때 반대로 사라진 뒤(약 220ms) 제거. `prefers-reduced-motion: reduce`이면 즉시 | 부드럽게 열기/닫기 | 닫는 동안 다시 눌러도 `onClose`는 한 번만. 애니메이션 이벤트가 안 와도 `setTimeout` 대체로 닫힌다 |
| R17-1 | **관리자 창 배치**: `단원명 \| 파트`(50:50), `연락처 \| 성별`(50:50), `단원 상태 구분`(전체 폭, 기존 `div.modern-field-group`에 `full-width` 클래스 추가), `시스템 역할 \| 입단일`(50:50), `메모`(전체 폭). **구현 구조**: 각 짝을 `.form-responsive-grid`의 자식인 **감싸는 div**(`grid-column: 1 / -1`)로 만들고 그 안에서 `display:grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap:10px`. (`.form-responsive-grid` 자체에 클래스를 붙이면 MOBILE 규칙과 600px 규칙이 이겨 1열이 된다.) 파트의 `기타(직접 입력)` 칸(`:480-493`)은 파트 칸 **밖, 그 짝 행 바로 아래 전체 폭**으로 옮긴다. `시스템 역할` 셀렉트의 표시 글자는 `일반 단원` / `관리자·선생님` / `객원`으로 줄인다(값 `MEMBER`/`ADMIN`/`GUEST`는 그대로, 관련 테스트가 있으면 같이 고침). 연락처 칸 아래 안내는 레거시 단원(`isLegacyPhoneOnly`)일 때만 한 줄로, 일반 단원에서는 없앤다(`MemberProfileModal.test.tsx:157-180` 수정) | 390px에서 `scrollWidth` 390 | 연락처 `010-5555-1111`, 시스템 역할 선택값, `RoundDatePicker`의 날짜가 반폭에서 잘리지 않는다. 터치 높이 44px 이상 |
| R17-2 | 관리자 창 맨 위 정보 줄에 읽기 전용 `PIN 설정됨 · 동의일 2026-12-15` / `PIN 미설정`(`hasPin`, `privacyAgreedAt` 앞 10글자). 관리자가 고칠 수 없다 | 설정된 단원 → 위 형식 | `privacyAgreedAt`이 비어 있으면 동의일 부분을 숨긴다 |
| R17-3 | **관리자 저장의 성별**: 토글을 건드렸을 때만 `gender`를 보낸다. 이를 위해 (a) `isDirty`(`MemberProfileModal.tsx:190-199`)에 성별 비교 추가, (b) `sheets.ts:1389-1401`의 `UPDATE_MEMBER` 요청 조립에서 `gender` 키는 `updates`에 있을 때만 포함(`this.members[idx]` 통째 전개에서 빼고 `updates`로만). 서버의 빈 값 방어(R8-1)만으로는 **오래된 비어 있지 않은 값**이 방금 바뀐 값을 덮는 것을 못 막는다 | 파트만 바꿔 저장 → 요청에 `gender` 없음 | 본인이 방금 `여성`으로 바꾼 뒤, 오래 열려 있던 관리자 화면(`남성`)에서 파트만 저장 → 서버 성별은 `여성` 유지 |
| R18-1 | **인증 성공 후 처리는 한 함수로**: `completeMemberAuth(res)`를 새 파일(예: `src/services/memberAuthSession.ts`)에 만들어 로그인·재설정(claim)·회원가입·PIN 설정 팝업이 모두 쓴다. 하는 일: `bindDeviceProfile(member.id, name, part, phoneLast4, deviceId)`(응답의 `member.id`가 병합 대표 id여도 그 값 사용), `setMemberSessionToken`, `sheetsService.refreshRemoteData({force:true})`, `sheetsService.getMembers(true)`. 기존 `MemberClaimPinForm.tsx`·`MemberPinLoginForm.tsx`의 같은 코드를 이 함수 호출로 바꾼다 | 성공 후 `needsPinSetup`이 꺼져 팝업이 다시 뜨지 않음 | — |
| R19-1 | **개인정보 시트 안의 폼 정리**: `MemberProfileSheet.tsx:331-341`(`isPinUnset`이면 내장 `MemberClaimPinForm`)은 **지우고** `PIN 만들기` 버튼으로 바꿔 R12 팝업을 연다(`pinMustReset`이면 같은 팝업의 코드 변형). `:343-352`(PIN 있고 토큰 없음)의 내장 `MemberPinLoginForm`은 **이름을 고정(`readOnlyIdentity`)한 PIN만 입력하는 로그인**으로 남긴다(전화칸 없음). 그 폼의 `onSwitchToClaim` 대신 `PIN_RESET_REQUIRED`면 안내 문구 `운영진이 PIN을 초기화했습니다. 홈의 PIN 만들기 팝업에서 코드를 입력해 주세요.`를 보인다 | 토큰 없는 단원이 시트에서 PIN만 입력해 로그인 | — |

## 5. 끝에서 끝까지 손계산

가짜 단원 `김영희`(번호 `010-2222-2222`, PIN 없음, 기기 연동됨), `이철수`(PIN `135790`), `박민수`(PIN 없음, `ACTIVE`).

1. 김영희가 앱을 열면 R12-3에 따라 팝업이 뜬다. `PIN 만들기` → ① 동의 → ② 이름 `김영희`(채워짐), 전화번호 `010-2222-2222` → ③ `246810` → ④ 같은 값 → `fn_member_claim_pin`(열린 모드): 잠금 확인 → 이름+번호 일치 → PIN 규칙 통과 → 저장 → 토큰 → `completeMemberAuth`가 기기 정보·토큰·명단을 갱신해서 팝업이 다시 뜨지 않는다. 완료 화면.
2. 번호를 틀리면(`010-2222-2220`): `IDENTITY_MISMATCH`, `claim_name:김영희` 실패 1건 → ②로 돌아가 `이름 또는 전화번호가 맞지 않습니다.` + `계속 안 되면 운영진에게 문의해 주세요.`. 5건이면 15분간 올바른 번호도 `RATE_LIMITED`.
3. 새 폰 로그인: 이름 `이철수`, PIN `135790` → 같은 이름 1명 → PIN 일치 → 토큰(전화번호 전송 없음).
4. 이철수가 시트를 연다 → `memberSessionCheck` → `phone` 표시. 이름만 `이철수2`로 → 요청 `{memberToken,name:'이철수2'}`만 → 같은 이름 없음 → 성공. `여자` 누름 → `{gender:'여성'}`.
5. 관리자가 이철수 창을 연다(성별 `여성`). 오래된 관리자 화면(성별 `남성`)에서 파트만 바꿔 저장 → 요청에 `gender` 없음 → 서버 `여성` 유지.
6. 박민수 이름으로 누가 회원가입을 시도 → `NAME_TAKEN`(번호가 같든 다르든 같은 문구), 초대 코드 소모 없음.

## 6. 티켓

> 공통: 시작 전 `/spec-check`(착수 확인 표를 PR 맨 앞에). 운영 DB에 SQL을 실행하거나 실행을 요청하지 않는다. SQL 함수는 **가장 최신 정의를 복사**해 필요한 줄만 바꾸고 복사 원본(파일:행)과 diff를 보고한다. `as any`·`eslint-disable`·테스트 skip 금지. 새 파일 400줄 이하. 새 스타일은 `src/styles/v3/*.css` 새 파일에, 변수는 `src/index.css`에 정의된 것만. `package.json`·`package-lock.json` 수정 금지. 머지·배포 금지.
> 화면 티켓은 390×844에서 `document.documentElement.scrollWidth`가 390인지 적고 터치 영역 44px 이상을 확인한다. `scripts/dev/capture-screens.mjs`가 해당 화면을 못 찍으면 Playwright로 직접 확인하고 방법을 보고(스크린샷은 커밋하지 않고 경로만 적는다).
> PR 본문의 Base·CI 결과는 `gh pr view --json baseRefName,headRefName,statusCheckRollup` 값만. 반드시 **초안 PR**.

### PR-C1 `feat/plan-26c-server` (T1) — 운영 반영이 가장 먼저

**T1. 서버** — 파일: `supabase/migrations/20261216000000_member_login_by_name.sql`, `supabase/tests/member_login_by_name_check.sql`(새 파일, 롤백 트랜잭션), 삭제 `supabase/migrations/20261215020000_member_claim_code_only.sql`
- 한 파일에서 함수마다 한 번씩만 정의: `fn_member_name_count`(새, 내부 전용), `fn_member_login`(원본 `member_auth_p1.sql:208-310`, R4), `fn_member_claim_pin`(원본 `member_auth_hardening.sql:86-368`, **열린 모드 분기만** R5), `fn_member_signup_with_invite`(원본 같은 파일 `:370-554`, R6-1), `fn_member_update_profile`(원본 `:556-771`, R6-2), `fn_member_session_check`(원본 `member_auth_p1.sql:919-980`, R7-1), `fn_update_member__body`(원본 `20261215000000_members_phone_lockdown.sql:244-356`, R8-1).
- **권한 문장은 함수마다 직접 쓴다.** `fn_member_login`·`fn_member_session_check`의 `revoke all … from public; grant execute … to anon, authenticated;`는 원본에서 `:982-983`/`:1000-1001`에 따로 떨어져 있어 복사 범위에 안 들어온다. `fn_member_claim_pin`·`signup`·`update_profile`은 hardening 파일 안(`:362-363` 등)에 있다. `fn_update_member__body`는 `revoke all … from public, anon, authenticated`, `fn_member_name_count`도 같다. 파일 끝에 `notify pgrst, 'reload schema';`.
- 하지 말 것: 코드 전용 분기·`fn_bind_existing_member`·스냅샷 변경, 관리자 이름 변경(`fn_update_member`) 쪽 중복 검사 추가(§8).
- 테스트(§4-A 예시표 그대로): R4-1~R4-4(`ACTIVE`+`INACTIVE`, `ACTIVE`+`MERGED`, 공백 이름, 잠금·초기화 필요 순서), R5-1~R5-4(문구가 두 경우에서 글자까지 같음, 5회 잠금, 성공 시 삭제), R6-1(번호 같음/다름 모두 같은 응답, `used_count` 0 유지), R6-2(순서), R7-1(본인만, 다른 RPC 응답 키에 `phone` 없음), R8-1. **수정 전에 실패하는 것을 먼저 확인**하고 결과를 적는다.
- 기존 검증 스크립트 정리(§2-2 마지막 행): `member_auth_hardening_check.sql:266-273`(→ `IDENTITY_MISMATCH`), `:102`·`:8`·`:267`(삭제한 파일 `\ir` → 직접 설정), `member_auth_p1_check.sql:151-165`(→ `NAME_TAKEN`), 로그인 호출 8곳이 새 규칙에서도 통과하는지 확인. **고친 줄과 이유를 목록으로 보고.** `:366-373`(`DUPLICATE_MEMBER`)은 그대로 통과해야 한다.
- 멈출 조건: 원본 함수 본문이 이 명세의 줄 번호·내용과 다르면 시작하지 말고 보고.

### PR-C2 `feat/plan-26c-auth-screens` (T2 → T3) — PR-C1 머지 뒤 그 위에서

**T2. 로그인·재설정·회원가입 화면** — 파일: `BindingModal.tsx`, `MemberPinLoginForm.tsx`, 새 `PinResetForm.tsx`, `MemberInviteSignupForm.tsx`, `MemberClaimPinForm.tsx`(성공 처리를 R18-1 함수로), 새 `src/services/memberAuthSession.ts`, 새 `src/components/common/GenderToggle.tsx`, `src/services/memberAuth.ts`(`MemberLoginPayload.phone` 제거, `MemberSessionProfile` 타입), 새 `src/styles/v3/…`, 테스트
- R9, R10, R11, R13, R18-1 구현. `BindingModal`은 `LOGIN`(기본)/`RESET`/`SIGNUP`/`LEGACY` 전환으로 바꾸되 `onClose`(기기 변경, `App.tsx:681-684`)와 `useBlockingOverlay` 동작을 유지한다. `LegacyPhoneBindingForm`은 변경 없음.
- 테스트: R9-1(전화칸 없음, 링크 3개, enforced면 임시 버튼 없음, `onClose` 있을 때 닫기), R9-2, R10-1(두 단계, `PIN_RESET_REQUIRED` → ②), R11-1(`NAME_TAKEN` 문구, 전환 버튼 없음), R13-1(`남성` 선택 표시, `기타` 보존 + 키 미전송, 재클릭 해제 안 됨), R18-1(성공 후 `bindDeviceProfile`·토큰·갱신 호출). §2-2 마지막 행의 테스트 중 이 티켓 대상(`memberAuth.test.ts`, `MemberInviteSignupForm.test.tsx:133`, `PinTooWeakUi.test.tsx`)의 고친 줄 목록 보고.
- 멈출 조건: `MemberClaimPinForm`을 쓰는 다른 곳이 깨지면 보고.

**T3. 처음 PIN 설정 팝업(홈 배너 교체)과 시트 움직임 공용 부품** — 파일: 새 `PinSetupSheet.tsx`, `src/App.tsx`, `PinSetupBanner.tsx`(삭제), `MemberProfileSheet.tsx`(R19-1), 새 공용 훅 `useSheetTransition`(또는 CSS 클래스), 새 CSS, 테스트
- R12, R16-1(공용 부품), R19-1을 구현. 서버 응답 처리는 R12-2 표를 그대로, 성공 처리는 R18-1 함수.
- 테스트: R12-1(단계 이동, 이름 고칠 수 있음), R12-2(**모든 행**: 코드·입력·네트워크 오류 포함), R12-3(표시 조건, `나중에`, enforced일 때 버튼 없음, `pinMustReset` 변형), R16-1, R19-1(시트에서 PIN 만들기 버튼이 팝업을 연다, 토큰 없는 단원이 PIN만으로 로그인).
- 멈출 조건: `App.tsx:430-442` 표시 조건이 이 명세와 다르면 보고.

### PR-C3 `feat/plan-26c-profile-screens` (T4 → T5 → T6) — PR-C2 머지 뒤 그 위에서

**T4. 개인정보 관리하기 시트 정리** — 파일: `MemberProfileSheet.tsx`, `src/services/memberAuth.ts`, `src/styles/v3/profile.css` 또는 새 CSS, 테스트
- R14(`GenderToggle` 재사용, 번호는 `sheetsService.memberSessionCheck(token)`), R16-1 적용(T3의 공용 부품). 번호 칸에 `MemberSessionProfile.phone`을 쓴다.
- 테스트: R14-1(채움·저장소 비저장), R14-2, R14-3(바꾼 칸만, 성별 키 미전송), R16-1. `MemberProfileSheet.test.tsx`의 고친 줄 목록 보고.

**T5. PIN 변경 3단계** — 파일: 새 `PinChangeWizard.tsx` 또는 시트 안
- R15-1 구현. 개인정보 저장 요청에서 `currentPin`/`newPin`을 **제거**(저장과 분리). 테스트: 모든 이동(자동 다음 단계, 뒤로, 불일치, `CURRENT_PIN_MISMATCH`, `PIN_TOO_WEAK`, `PIN_LOCKED`, 성공).

**T6. 관리자 단원 수정 창과 저장 경로** — 파일: `MemberProfileModal.tsx`, `src/services/sheets.ts`(`updateMember` 요청 조립), 새 `src/styles/v3/…`, 테스트
- R17-1~R17-3 구현. 단원 상태 구분의 내부와 이력 영역은 건드리지 않는다.
- 테스트: 성별 토글 표시·저장 키(R17-3의 두 경우, `sheets.ts` 요청 조립 단위 시험), 정보 줄(R17-2), 칸 순서·`scrollWidth` 390(R17-1: 연락처·시스템 역할·날짜 선택기 잘림 없음), `MemberProfileModal.test.tsx:157-180` 고친 줄 보고.
- 멈출 조건: 단원 상태 구분이 전체 폭으로 바뀌어 기존 시험(`MemberProfileModal.test.tsx`)이 크게 깨지면 보고.

## 7. 리뷰어 적용 순서와 확인 (개발자 참고)

1. **PR-C1 머지 → 리뷰어가 `20261216000000_member_login_by_name.sql`을 운영에 적용하고 확인한 뒤 → 앱을 배포한다.** 새 화면은 이름+PIN만 보내므로 서버가 먼저여야 한다. 옛 앱은 `phone`을 같이 보내도 서버가 무시해서 계속 동작한다.
2. **서버 적용 확인(리뷰어)**: 이름만으로 `fn_member_login`을 호출해 `INVALID_CREDENTIALS`의 새 문구(`이름 또는 PIN이 일치하지 않습니다.`)가 오는지, `pg_get_functiondef`에 `fn_member_name_count`가 보이는지, 공개 RPC의 응답 키에 `phone`이 없는지 읽기 전용으로 확인한다. 새 앱 + **옛 서버**에서는 전원이 로그인하지 못하므로(옛 서버는 전화번호가 비면 거절 `p1.sql:220-226`) 앱 배포 전에 이 확인이 끝나야 한다.
3. **롤백**: 서버를 되돌릴 때는 직전 함수 정의(파일 원본)를 다시 적용하고 **앱도 이전 버전으로 되돌린다.** 서버만 되돌리면 새 앱 로그인이 막힌다.
4. PR-C2, PR-C3은 앱 배포만(DB 변경 없음).
5. `memberAuthEnforced` 전환 전 조건: 26명 모두 PIN을 만들었는지, **PIN이 없고 기기에 연동되지 않은 단원이 0명인지**(그런 단원은 임시 전화번호 연동이 사라지면 로그인 수단이 없어 운영진 초기화 + 코드 흐름으로만 들어온다) 리뷰어가 읽기 전용 집계로 확인한다.

## 8. 알려진 한계 (이번에 해결하지 않음)

- **이름만으로 남의 로그인을 막을 수 있다 (이번 변경으로 문턱이 낮아짐).** 지금은 이름+전화번호를 알아야 단원이 특정돼 5회 잠금이 걸리지만, 이제는 공개된 이름만 알면 15분마다 5번 틀려 그 단원을 계속 못 들어오게 할 수 있다(`fn_member_update_profile`의 PIN 변경 시도도 같은 `member:<id>` 칸을 센다). 사용자가 감수하기로 했다. 대응: 15분 뒤 자동 해제. 급하면 운영진의 PIN 초기화가 `member:<id>` 기록을 지우지만 PIN도 같이 지워지므로 마지막 수단.
- **동명이인**: 이름이 같은 단원이 2명 이상이면 이름 로그인이 둘 다 실패한다. 새 가입·본인 개명은 `NAME_TAKEN`으로 막지만, **관리자의 단원 등록·이름 수정(`fn_update_member`, `fn_register_member`)과 옛 자가 등록(`fn_register_and_bind_member`)은 막지 않는다.** `INACTIVE` 단원의 이름으로는 가입도 막힌다(의도: 퇴단자 재가입은 운영진이 처리). 닉네임 도입 때 정리한다.
- **이름·전화 뒷 4자리 공개**: 닉네임으로 바꿀 때 없앤다(사용자 결정).
- 처음 PIN 설정은 **이름+전화번호만으로 가능**하다(사용자 위험 감수). 단원이 PIN을 만들면 그 단원은 보호된다. 시도 제한은 이름 단위라 일부러 틀려 남의 PIN 설정을 15분 막을 수 있다.
- `fn_member_login`은 `PIN_LOCKED`·`PIN_RESET_REQUIRED`를 단원이 있을 때만 돌려준다(이름이 공개라 영향 작음). 같은 이름 2명일 때는 새지 않는다(R4-3).
- 관리자 창에서 성별을 빈 값으로 지울 수 없다(R8-1).
- 개인정보 동의 문구(수집 항목·목적·보관 기간)는 사용자가 최종 확인한다. 개발자는 `PrivacyConsentBox` 문구를 바꾸지 않는다.

## 9. 점검표

- [x] 계약 표의 이름에 파일:행과 호출부가 있고 이번 세션에서 열었다
- [x] 형식 확인: 이름 26/26 고유, 성별 25 빈 값 + 1건 `남성`/`여성`, 전화 26/26, 동의 시각 `YYYY-MM-DD HH24:MI:SS`
- [x] 규칙마다 경계 예시가 있고 티켓 테스트에 옮겼다
- [x] 원천 → 화면 경로를 한 건 손으로 계산했다(§5)
- [x] 같은 판정을 두 군데서 하지 않게 했다: 이름 개수는 `fn_member_name_count` 하나, PIN 규칙은 서버 하나, 인증 성공 처리는 `completeMemberAuth` 하나, 성별 토글은 `GenderToggle` 하나
- [x] spec-audit 독립 검토를 받았다(아래)
- [ ] CI 가드: 이번엔 추가하지 않음(새 정책이 아니라 화면 개편)

## 검토 기록 (spec-auditor, 2026-12-16)

| # | 지적 | 처리 |
|---|---|---|
| 1 | 관리자 저장이 성별을 항상 보내 오래된 값이 덮어씀 | 확인(`sheets.ts:1389-1401`, `MemberProfileModal.tsx:355-362`). 반영: R17-3, T6에 `sheets.ts`·`isDirty` 추가 |
| 2 | 이름만으로 잠금 장난의 문턱이 낮아짐 | 반영: §8에 명시(사용자는 이미 감수 결정), 운영 대응 기술 |
| 3 | 가입 응답 차이(`ALREADY_MEMBER`/`NAME_TAKEN`)가 전화번호 확인 단서 | 반영: R6-1 통일, `existingMemberId` 제거 |
| 4 | 깨질 기존 테스트 누락 | 확인(`hardening_check:266-273`, `p1_check:151-165`, `:366-373`, `:310` 등). 반영: §2-2 목록, T1·T2·T6 |
| 5 | 시트 안 내장 로그인·PIN 설정 폼 처리 없음 | 반영: R19-1, T3 |
| 6 | 팝업: 이름 출처, 응답 코드 누락, 성공 처리, 중복 구현 | 반영: R12-1(이름 `currentMember.name`), R12-2 전 행, R18-1 공용 함수 |
| 7 | 가입의 `ALREADY_MEMBER`가 갈 곳 없음, 전환 전 조건 | 반영: R11-1, §7-5 |
| 8 | 적용 순서 호환성, 롤백 | 반영: §7-2, §7-3 |
| 9 | 관리자 창 CSS 구조 불명확 | 반영: R17-1에 감싸는 div·`minmax(0,1fr)`·`full-width`·직접 입력칸 이동·역할 표시 글자 |
| 10 | grant 복사 범위, 로그인 메시지 4곳, 이름 판정 세 곳 중복, 경계 예시 누락 | 반영: T1 권한 문장, 계약 표, `fn_member_name_count`, R4-3 예시 |
| 11 | `phone` 타입이 로그인 응답까지 퍼짐 | 반영: `MemberSessionProfile` 별도 타입 |
| 12 | 줄 번호 오류(`:327`→`:333`, `BindingModal :143` 등) | 반영 |
| 미확인 | SQL 실행, 화면 동작, `fn_update_member` 래퍼 본문 | 리뷰어가 운영 반영 전 확인. 개발자는 `/spec-check`에서 확인 |
