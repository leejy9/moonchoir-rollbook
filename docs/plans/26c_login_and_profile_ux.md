# Plan 26c — 로그인·가입·PIN 화면 개편과 개인정보·관리자 단원 창 정리

> 상태: **확정 (2026-12-16 사용자 결정)**. 기준 브랜치: `main` `21f8ba4`.
> 운영 DB 적용은 리뷰어(Claude)가 한다. 개발 에이전트는 `supabase/migrations/*.sql` 파일만 커밋한다(AGENTS.md §2).
> 시작 전 `.agents/rules/recurring-mistakes.md`를 읽고, 티켓마다 `/spec-check`를 먼저 실행한다. 보고 전 `/report-ready`.
> Plan 26(`26_member_pin_auth_and_signup.md`), 26b(`26b_member_auth_hardening.md`)의 후속이다. 26b에서 PR-A·PR-B는 이미 머지·운영 적용됐다.

## 0. 사용자 결정 (확정)

| 항목 | 결정 |
|---|---|
| 로그인 | **이름 + PIN만.** 전화번호는 로그인에 쓰지 않는다. 일반 로그인 화면처럼 단순하게 |
| 화면 구성 | 로그인 한 장 + 링크 2개: **PIN 재설정**(비밀번호 찾기 자리), **회원가입**(초대 코드). PIN 방식이 영구적으로 보이지 않게 일반 로그인 모양으로 만든다 |
| 운영진 코드가 필요한 곳 | **회원가입(초대 코드)** 과 **잊은 PIN 재설정(운영진이 초기화한 뒤 주는 코드)** 두 곳뿐. 처음 PIN 설정, 로그인한 상태의 PIN 변경에는 코드 불필요 |
| 처음 PIN 설정 | 이미 로그인된(기기 연동된) 단원에게 **팝업**으로 안내: 동의 → 본인 확인(이름은 자동, 전화번호 입력) → 새 PIN → PIN 확인 → 완료. 이름·전화번호가 맞는지 서버 확인은 **마지막 저장 때 한 번** |
| 위험 감수 | 처음 PIN 설정은 이름+전화번호만으로 가능하다(남이 먼저 만들 수 있는 위험은 감수). 대신 **이름 하나당 15분에 5번**만 시도 가능, 틀렸을 때 문구는 항상 같다 |
| 성별 | **남자 / 여자 토글만.** 저장값은 `남성` / `여성`(운영에 이미 `남성`/`여성` 형태 1건이 있어 맞춘다). **기존 저장값은 건드리지 않는다.** 서버는 계속 자유 문자열(닫힌 enum 금지) |
| 동명이인 | 이번에 대응하지 않는다(26명 이름이 모두 다름). 뒷 4자리 공개를 없애는 것은 나중에 **닉네임**으로 바꿀 때 한다 |
| 폐기 | 26b의 "처음 PIN 설정도 코드 필수" 전환 파일(`20261215020000_member_claim_code_only.sql`)은 **적용하지 않고 저장소에서 지운다** |

## 1. 바뀌는 것과 경로

**한 줄**: 로그인을 이름+PIN으로 단순화하고, 가입·PIN 재설정·처음 PIN 설정 화면을 정리하며, 개인정보 시트와 관리자 단원 창에 성별을 넣고 배치를 효율화한다.

| 데이터 | 원천 → 저장 → 조회 → 화면 |
|---|---|
| 로그인 | 이름·PIN 입력 → `fn_member_login`(이름으로 단원 1명 찾기) → `member_sessions` 토큰 → `setMemberSessionToken` |
| 본인 연락처 | `members.phone` → `fn_member_session_check`(토큰 소유자 본인 것만) → 개인정보 시트 **화면 메모리**(저장소·공개 단원 목록에는 넣지 않음) |
| 성별 | 입력(토글) → 본인: `fn_member_update_profile` / 관리자: `fn_update_member__body` → `members.gender` → `fn_get_initial_snapshot` → 관리자 단원 창 |
| 처음 PIN 설정 | 팝업 입력 → `fn_member_claim_pin`(열린 모드 분기) → `member_credentials` → 토큰 발급 |

## 2. 기존 코드 계약 표 (이번 세션에서 직접 연 것만)

### 2-1. DB (운영에 적용된 최신 정의)

| 이름 | 정의 위치 | 받는 것 → 돌려주는 것 | 이번 작업 |
|---|---|---|---|
| `fn_member_login` | `20261213000000_member_auth_p1.sql:208-310` (단원 조회 `:228-244` `limit 1`, 없으면 `member:unknown` 기록 `:246-253`, 잠금 `:255-261`, 초기화 필요 `:263-269`, PIN 없음 `:271-278`, 불일치 `:280-287`) | `{name,phone,pin}` → 성공 시 `{token,expiresAt,member}` | 전화번호 없이 **이름으로** 찾도록 변경(R4) |
| `fn_member_claim_pin` | **`20261215010000_member_auth_hardening.sql:86-368`** (최신). 코드 전용 분기는 그 앞, **열린 모드 분기는 `:236-320`**(`:236` `else`, `:237` 주석) | `{name,phone,pin,claimCode?,privacyAgreed}` | **열린 모드 분기만** 잠금·동일 문구 추가(R5). 코드 전용 분기는 그대로 |
| `fn_member_signup_with_invite` | 같은 파일 `:370-554` (`ALREADY_MEMBER` `:484`, PIN 규칙 `:490-494`, 초대 소모 `update member_invite_codes` `:496`) | `{inviteCode,name,phone,part,gender?,pin,privacyAgreed}` | 같은 이름 가입 거절 추가(R6) |
| `fn_member_update_profile` | 같은 파일 `:556-771` (이름·전화 중복 검사 `DUPLICATE_MEMBER` `:686`, 새 PIN 블록 `:692`, PIN 규칙 `:718`, 저장 `:726`) | `{memberToken,name?,phone?,gender?,joinedAt?,currentPin?,newPin?}`. 성별은 `p_payload ? 'gender'`일 때만 바꿈 | 이름 변경 시 같은 이름 거절 추가(R6). 성별은 변경 없음 |
| `fn_member_session_check` | `20261213000000_member_auth_p1.sql:919-980` (조회 `:938-952`) | `{memberToken}` → `{valid,member{…}}`. 지금 `member`에 **전화번호 없음** | **본인 `phone`을 `member`에 추가**(R7) |
| `fn_member_request_pin_reset` | 같은 파일 `:854-899` | `{name,phone}` → 요청 접수 | 변경 없음(재설정 화면 1단계가 사용) |
| `fn_super_reset_member_pin` / `fn_super_issue_claim_code` | 같은 파일 `:1188-1247` / `:1250-1291` | 운영진이 초기화하면 `pin_must_reset=true` + 6자리 코드 24시간 | 변경 없음(재설정 화면 2단계가 코드를 받음) |
| `fn_update_member__body` (최신) | **`20261215000000_members_phone_lockdown.sql:244-356`** (전화 두 줄은 `nullif(trim…)`) | 관리자 단원 수정. **지금 `gender`를 저장하지 않는다**(수정 `update` 문에 열이 없음) | `gender = coalesce(nullif(trim(p_payload->>'gender'),''), gender)` 한 줄 추가(R8) |
| `fn_get_initial_snapshot` | `20261215000000_members_phone_lockdown.sql:27-234` | 단원에 `gender`, `hasPin`, `pinMustReset`, `privacyAgreedAt` 포함 | 변경 없음 |
| `20261215020000_member_claim_code_only.sql` | main에 있음 | `memberClaimMode='code_only'` 기록 | **파일 삭제**. 이 파일을 쓰는 테스트(`member_auth_hardening_check.sql`)는 같은 효과를 롤백 트랜잭션 안에서 직접 설정하도록 고친다 |

### 2-2. 화면·서비스·스타일

| 이름 | 정의 위치 | 사실 | 이번 작업 |
|---|---|---|---|
| `BindingModal` | `src/components/BindingModal.tsx:1-167` (모드 `LOGIN/INVITE/CLAIM/LEGACY` `:19`, 탭 `:60-90`, 임시 링크 `:140-148`) | 탭 3개 + 맨 아래 작은 링크 | 탭을 없애고 로그인 한 장 + 링크로 개편(T2) |
| `MemberPinLoginForm` | `src/components/auth/MemberPinLoginForm.tsx:1-293` (이름·전화·PIN `:60-70`, 재설정 요청 모드 `:33`, `:134-284`) | 전화번호 칸 포함 | 전화칸 제거, 재설정은 별도 화면으로 |
| `MemberClaimPinForm` | `src/components/auth/MemberClaimPinForm.tsx:1-267` (코드 링크·칸 `:173-199`) | 이름·전화·(코드)·PIN·동의 한 화면 | 재설정 2단계 화면과 팝업이 이 로직을 재사용 |
| `MemberInviteSignupForm` | `src/components/auth/MemberInviteSignupForm.tsx:1-355` | 초대 코드 가입 | 회원가입 화면으로 정리, 성별 토글 사용(T2). 400줄 이하 유지 |
| `LegacyPhoneBindingForm` | `src/components/auth/LegacyPhoneBindingForm.tsx:49-52` | 이름 선택 + 공개 `phoneLast4` 대조 + 서버 전체 번호 확인 | 변경 없음. 로그인 화면 맨 아래 **"전화번호로 들어가기 (임시)"** 로만 연결 |
| `PinSetupBanner` | `src/components/auth/PinSetupBanner.tsx:1-34`, 표시 조건 `src/App.tsx:430-442`, 사용 `:470-478` | PIN 없는 단원에게 배너 | **팝업으로 교체**(T3). 표시 조건(`needsPinSetup`, `pinBannerDismissed`)은 그대로 재사용 |
| `MemberProfileSheet` | `src/components/profile/MemberProfileSheet.tsx:1-358` (저장 `handleSave` `:53`, PIN 변경 상태 `:44`, 요청 `memberUpdateProfile` `:93-99`, 이름 `:213`, 연락처 `:229`, 성별 자유 입력 `:250`, 입단일자 `:267`, `PIN 변경하기` 버튼 `:295`, 키패드 3개 `:298-320`) | 세로 4칸, 성별 자유 입력, PIN 키패드 3개 한 번에 | T4, T5 |
| 시트 스타일 | `src/styles/v3/profile.css:544-575` (`.profile-sheet-overlay`, `.profile-sheet-content`) | 열림·닫힘 효과 없음 | 효과 추가(T4). 기존 키프레임 `slideUp`(`src/index.css:1632`) 참고 |
| `sheetsService.memberSessionCheck` | `src/services/sheets.ts:2708`, 서비스 `src/services/memberAuth.ts:281-292` | 정의만 있고 **쓰는 곳이 없음**. 반환 `member`는 `MemberAuthProfile`(`:5-16`, 전화 없음) | `phone?: string` 추가 후 개인정보 시트가 사용(T4) |
| `PinKeypad` | `src/components/auth/PinKeypad.tsx` (props `value,onChange,onComplete,length,disabled,label,error,inputId`) | 6칸 점 + 숫자 키패드 | 로그인·재설정·팝업·PIN 변경 모두 재사용 |
| 관리자 단원 수정 창 | `src/components/MemberProfileModal.tsx:446-745` (`form-responsive-grid`: 단원명 `:449`, 파트 `:461`, 연락처 `:505`, 단원 상태 `:530`, 시스템 역할 `:714`, 입단일 `:731`, 메모 `:741`) | 성별 칸 없음. 모바일에서 한 줄 1칸(`src/index.css:268-270`, `:4353-4357`) | T6 |
| 관리자 창 CSS | `src/index.css:4346-4372` (`.form-responsive-grid`, 600px 이하 1열, MOBILE 모드 1열 강제) | — | 새 클래스를 **새 파일** `src/styles/v3/…`에 만든다(`index.css`에 쌓지 않음, 반복 실수 9번) |
| `Member.gender` | `src/types/rollbook.ts:85` | `gender?: string` | 변경 없음 |
| 기존 테스트 | `supabase/tests/member_auth_p1_check.sql`(로그인 호출 8곳, `:301`, `:307`, `:314`, `:319`, `:341`, `:439` 등), `member_auth_hardening_check.sql`, `member_auth_enforce_check.sql`, `src/components/auth/MemberInviteSignupForm.test.tsx`, `PinTooWeakUi.test.tsx`, `src/components/profile/MemberProfileSheet.test.tsx` | 전화번호를 보내는 로그인 호출, 코드 링크를 누르는 화면 시험이 있다 | 의도된 변경만 고치고 **고친 줄 목록**을 보고 |

## 3. 데이터 형식 확인 (운영 DB 읽기 전용 집계, 2026-12-16)

| 확인 | 결과 |
|---|---|
| 단원 이름 중복(`ACTIVE`/`INACTIVE`, `trim(name)` 기준) | 26명 중 고유 이름 26개. 중복 0 |
| 성별 | 25명 빈 값, 1명 `남성`/`여성` 형태(2글자). `남자/여자/기타` 0, 그 밖의 모양 0 |
| PIN | `member_credentials` 2행(해시 있음), 초기화 필요 0, 유효 코드 0 |
| 설정 | `memberAuthEnforced='false'`, `memberClaimMode` 키 없음(열린 모드) |
| 전화번호 | 26/26 `010-NNNN-NNNN`, `phone_last4` 일치 26/26 |
| 개인정보 동의 시각 | `fn_get_kst_now_string()`(`20261119000001_rpc_functions.sql:8-13`)이 `to_char(now() at time zone 'Asia/Seoul','YYYY-MM-DD HH24:MI:SS')`를 돌려준다 = 시간대 없는 KST 문자열. 화면은 앞 10글자(`YYYY-MM-DD`)만 쓴다 |

## 4. 규칙과 경계 예시

### A. 서버 (T1)

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R4-1 | `fn_member_login`: 이름으로 `ACTIVE`/`INACTIVE` 단원을 찾는다. **정확히 1명**이고 PIN이 맞으면 성공. 보낸 `phone`은 **무시**한다(옛 앱 호환) | `{name:'홍길동', pin:'135790'}` → 성공 | `{name:'홍길동', phone:'010-9999-9999', pin:'135790'}` → 역시 성공(전화 무시) |
| R4-2 | 이름 없음 / PIN 틀림 / PIN 미설정 → **모두 같은 응답** `INVALID_CREDENTIALS`, 메시지 `이름 또는 PIN이 일치하지 않습니다.` | 없는 이름 → 위 응답 | PIN 미설정 단원 → 위 응답(`member:<id>` 실패 기록은 기존대로) |
| R4-3 | 같은 이름의 `ACTIVE`/`INACTIVE`가 **2명 이상**이면 아무도 로그인시키지 않고 R4-2 응답 | 이름이 같은 두 행 시드 → 둘 다 실패 | 한 명이 `MERGED`면 대상 아님 → 남은 1명은 성공 |
| R4-4 | 잠금(5회/15분, 기존)과 `PIN_RESET_REQUIRED`(기존)는 그대로. 이름 없음은 잠금과 무관 | 5회 틀림 → 6번째 `PIN_LOCKED` | — |
| R5-1 | `fn_member_claim_pin` **열린 모드**: 조회 **앞**에서 `claim_name:<trim(이름)>`이 15분 5회 이상 실패면 `RATE_LIMITED`, 메시지 `시도가 너무 많습니다. 15분 후 다시 시도해 주세요.` | 4회 실패 후 5번째 성공 → 성공 | 5회 실패 뒤 올바른 번호 → `RATE_LIMITED` |
| R5-2 | 이름·전화 조합이 없으면(없는 이름, 맞는 이름+틀린 번호 모두) `claim_name:<이름>` 실패 기록 후 **같은 응답** `{code:'IDENTITY_MISMATCH', message:'이름 또는 전화번호가 맞지 않습니다.'}`. 기존 `MEMBER_NOT_FOUND`는 열린 모드에서 더 이상 쓰지 않는다 | 없는 이름 → 위 응답 | 맞는 이름 + 틀린 번호 → **글자까지 같은** 응답 |
| R5-3 | 성공하면 그 이름의 `claim_name:` 실패 기록을 지운다. 이후 순서(`PIN_ALREADY_SET`, 초기화 필요 시 코드, PIN 규칙, 저장)는 기존 그대로 | — | 약한 PIN(`PIN_TOO_WEAK`)은 실패로 기록하지 않는다(26b R3-2) |
| R5-4 | **코드 전용 분기와 `pin_must_reset` 코드 흐름은 건드리지 않는다** | 초기화된 단원 + 올바른 코드 → 성공 | — |
| R6-1 | `fn_member_signup_with_invite`: 같은 `trim(이름)`의 `ACTIVE`/`INACTIVE`가 이미 있으면 `{code:'NAME_TAKEN', message:'같은 이름의 단원이 이미 있습니다. 운영진에게 문의해 주세요.'}`. **순서**: `ALREADY_MEMBER`(이름+전화 같음) → `NAME_TAKEN` → PIN 규칙 → 초대 소모. 초대 `used_count`는 줄지 않는다 | 새 이름 → 가입 | 이름 같고 번호 다름 → `NAME_TAKEN`, `used_count` 그대로 |
| R6-2 | `fn_member_update_profile`: 이름을 **바꿀 때** 다른 단원이 같은 이름이면 `NAME_TAKEN`(위 문구). 이름을 안 바꾸면 검사하지 않는다 | 이름 그대로 저장 → 성공 | 이미 쓰는 이름으로 변경 → `NAME_TAKEN` |
| R7-1 | `fn_member_session_check` 성공 응답의 `member`에 `phone`(본인 번호)를 넣는다. **로그인·가입·claim·`update_profile` 응답과 공개 스냅샷에는 넣지 않는다** | 내 토큰 → 내 번호 | 만료·잘못된 토큰 → `MEMBER_AUTH_REQUIRED`, 번호 없음 |
| R8-1 | `fn_update_member__body`의 성별: `gender = coalesce(nullif(trim(p_payload->>'gender'),''), gender)` | `{gender:'여성'}` → 저장 | `{gender:''}`·`{gender:'  '}`·키 없음 → 기존 값 유지 |

### B. 화면

| # | 규칙 | 정상 | 틀리기 쉬운 경우 |
|---|---|---|---|
| R9-1 | **로그인(첫 화면)**: 제목 `로그인`, 입력 `이름` 1칸 + `PIN`(점 6칸 + 숫자 키패드), 버튼 `로그인`. 전화번호 칸 없음. 아래에 `PIN을 잊으셨나요?` + 버튼 `PIN 재설정`, 구분선 뒤 `처음 오셨나요?` + 버튼 `회원가입`, 맨 아래 작은 글씨 버튼 `전화번호로 들어가기 (임시)` | 이름 입력 + PIN 6자리 → 로그인 | `memberAuthEnforced==='true'`이면 `전화번호로 들어가기 (임시)` 버튼을 **표시하지 않는다**(기존 `BindingModal.tsx:140` 조건과 같음) |
| R9-2 | 로그인 실패 시 서버 `message`를 그대로 보이고 PIN만 비운다. `PIN_RESET_REQUIRED`면 `PIN 재설정` 화면 **2단계(코드 입력)** 로 이름을 넣어 보낸다 | 틀린 PIN → 메시지 + PIN 칸 비움 | 이름을 지우지 않는다 |
| R10-1 | **PIN 재설정 화면**: 상단 2단계 표시 `① 재설정 요청` `② 코드 입력`. ①: `이름`, `전화번호`, 버튼 `재설정 요청`(서버 `fn_member_request_pin_reset`), 성공 시 서버 문구 `초기화 요청이 접수되었습니다. 운영진 확인 후 안내해 드립니다.` 표시. 링크 `운영진에게 코드를 받았어요` → ② | ① 요청 → 안내 문구 | ② 이름·전화번호·`인증 코드`(6자리 숫자)·`새 PIN`·`새 PIN 확인`·개인정보 동의(이미 동의한 단원도 서버가 요구하므로 체크) → 버튼 `PIN 설정 완료` |
| R11-1 | **회원가입 화면**: 초대 코드 → 이름·전화번호·파트·성별(토글) → 새 PIN·확인 → 동의 → `회원가입`. 서버 `NAME_TAKEN` 문구를 그대로 표시 | — | 성별을 안 골라도 가입 가능(빈 값) |
| R12-1 | **PIN 설정 팝업**: 제목 `PIN 로그인으로 바뀝니다`, 본문 `보안을 위해 앞으로는 이름과 PIN으로 로그인합니다. 지금 PIN을 만들어 두세요.`, 버튼 `PIN 만들기`(주), `나중에`(보조). 단계: ① `개인정보 수집·이용 동의`(버튼 `동의하고 계속`) → ② `본인 확인`(이름은 자동 표시·고정, `전화번호` 입력, 버튼 `확인`) → ③ `새 PIN` → ④ `새 PIN 확인` → 완료 `PIN 설정이 완료되었습니다.`(버튼 `확인`) | 전화번호가 맞으면 ④에서 서버 저장 후 완료 | ②에서 서버 확인은 **하지 않는다**(R5 오라클 방지). 마지막 저장에서 `IDENTITY_MISMATCH`면 ②로 돌아가 서버 문구 + `계속 안 되면 운영진에게 문의해 주세요.` 표시 |
| R12-2 | 서버 응답별 이동: `PIN_TOO_WEAK` → ③으로(문구 표시, 입력 비움), `RATE_LIMITED` → 문구만, `PIN_ALREADY_SET` → `이미 PIN이 설정되어 있습니다. 로그인 화면에서 PIN으로 로그인해 주세요.` 표시 후 닫기, 성공 → 토큰 저장 | — | — |
| R12-3 | 표시 조건은 기존 배너와 같다(`src/App.tsx:430-442`의 `needsPinSetup`, `pinBannerDismissed`, 오버레이·뉴스가 열려 있지 않을 때). `pinMustReset`인 단원은 ②에 `인증 코드`(6자리) 칸이 추가되고 본문이 `운영진이 PIN을 초기화했습니다. 받은 코드를 입력해 새 PIN을 만들어 주세요.`로 바뀐다. `memberAuthEnforced==='true'`이면 `나중에` 버튼을 표시하지 않는다 | 이미 PIN 있는 단원 → 팝업 안 뜸 | 홈 배너(`PinSetupBanner`)는 없앤다. 프로필 탭 배지(`profileBadge={needsPinSetup}`, `App.tsx:652`)는 그대로 |
| R13-1 | **성별 토글**(`GenderToggle`, 한 곳에 만들어 가입·개인정보 시트·관리자 창이 재사용): 두 칸 `남자` / `여자`, 저장값 `남성` / `여성`. 현재 값이 `남성`/`여성`이면 해당 칸이 선택돼 보인다. 이미 선택된 칸을 다시 눌러도 해제되지 않는다 | 빈 값 → `여자` 누름 → `여성` | **현재 값이 그 밖의 문자열**(예: `기타`)이면 두 칸 모두 비선택으로 보이고 옆에 작은 글씨 `기존 입력값: 기타`를 표시한다. 토글을 누르기 전에는 **저장 요청에 `gender` 키를 넣지 않는다** |
| R14-1 | **개인정보 관리하기 시트**: 이름·성별을 한 줄에 반반(50:50), 그 아래 `연락처`(읽기 쉬운 본인 번호), `입단일자`, `저장`. 토큰이 있으면 시트가 열릴 때 `memberSessionCheck`로 본인 `phone`을 받아 칸을 채운다 | 번호 `010-5555-1111` 표시 | 번호를 **바꾸지 않았으면** 저장 요청에 `phone` 키를 보내지 않는다(R14-3). 받아온 번호는 `localStorage`·`sheetsService.members`에 넣지 않는다 |
| R14-2 | 번호를 못 받았거나(만료·오류) 불러오는 중이면 칸은 빈칸에 안내 `불러오는 중…` 또는 `연락처를 불러오지 못했습니다.`를 보이고, **번호를 비워서 저장 요청을 만들지 않는다** | — | — |
| R14-3 | 저장 요청은 **바뀐 칸만** 보낸다(이름·번호·성별·입단일자). PIN 변경은 이 저장에 섞지 않는다 | 이름만 바꾸면 `{name}`만 | — |
| R15-1 | **PIN 변경**: 시트의 `PIN 변경` 버튼을 누르면 **한 번에 키패드 하나**씩 3단계. 진행 표시 `1/3`, 제목 `현재 PIN` → `새 PIN` → `새 PIN 확인`. 6자리를 채우면 자동으로 다음 단계, 위쪽 `뒤로`. 마지막에 `memberUpdateProfile({memberToken,currentPin,newPin})`만 보낸다. 완료 `PIN이 변경되었습니다.`(버튼 `확인`) | 세 단계 통과 → 완료 | `새 PIN` ≠ `확인` → 3단계에서 `두 번 입력한 PIN이 일치하지 않습니다. 다시 확인해 주세요.` 후 2단계로. `CURRENT_PIN_MISMATCH` → 1단계로 + 서버 문구. `PIN_TOO_WEAK` → 2단계로 + 서버 문구. `PIN_LOCKED` → 서버 문구 표시 후 시트로 |
| R16-1 | **시트 움직임**: `MemberProfileSheet`와 PIN 팝업은 열릴 때 배경이 페이드인(약 200ms)하고 본문이 아래에서 올라온다(약 280ms). 닫을 때는 반대로 사라진 뒤(약 220ms) 사라진다. **`prefers-reduced-motion: reduce`이면 움직임 없이 즉시** | 열기/닫기 부드럽게 | 닫는 동안 다시 눌러도 `onClose`가 두 번 불리지 않는다. 애니메이션 이벤트가 안 와도 `setTimeout` 대체로 반드시 닫힌다 |
| R17-1 | **관리자 단원 수정 창** 배치(`MemberProfileModal.tsx`): `단원명 \| 파트`(50:50), `연락처 \| 성별`(50:50), `단원 상태 구분`(전체 폭, 기존 구성 유지), `시스템 역할 \| 입단일`(50:50), `특이사항 / 메모`(전체 폭). 파트에서 `기타(직접 입력)`을 고르면 직접 입력칸은 그 행 **아래 전체 폭**. **모바일(390px)에서도 2열을 유지**한다(기존 MOBILE 1열 강제 `index.css:268-270`를 이 행에는 적용하지 않는다). 성별은 `GenderToggle`. 연락처 칸의 긴 안내 문장은 레거시 단원(`isLegacyPhoneOnly`)일 때만 한 줄로 줄여 보인다 | 390px에서 `scrollWidth` 390 | 연락처 `010-5555-1111`(13글자)가 반폭에서 잘리지 않는다. 터치 높이 44px 이상 |
| R17-2 | 관리자 창 맨 위 정보 줄에 읽기 전용 `PIN 설정됨 · 동의일 2026-12-15` / `PIN 미설정`을 보인다(`hasPin`, `privacyAgreedAt` 사용). 관리자가 고칠 수 없다 | 설정된 단원 → `PIN 설정됨 · 동의일 …` | `privacyAgreedAt`이 빈 값이면 동의일 부분을 숨긴다 |
| R17-3 | 관리자 창 저장은 성별을 토글을 건드린 경우에만 바꾼 값으로 보낸다(서버 R8-1이 빈 값 덮어쓰기를 막지만 화면도 `gender` 키를 조건부로 보낸다) | — | 다른 사람이 방금 바꾼 성별을 오래된 화면이 빈 값으로 덮지 않는다 |

## 5. 끝에서 끝까지 손계산

가짜 단원 `김영희`(번호 `010-2222-2222`, PIN 없음, 기기 연동됨), 단원 `이철수`(이미 PIN `135790`).

1. 김영희가 앱을 열면 R12-3에 따라 팝업이 뜬다(`나중에` 가능). `PIN 만들기` → ① 동의 → ② 이름 `김영희`(고정), 전화번호 `010-2222-2222` 입력 → ③ `246810`(규칙 통과) → ④ 같은 값 → 서버 `fn_member_claim_pin`(열린 모드): 잠금 확인 → 이름+번호 일치 → 규칙 통과 → 저장 → 토큰. 완료 화면 `PIN 설정이 완료되었습니다.`
2. 가운데 번호를 틀리면(`010-2222-2220`): 서버 응답 `IDENTITY_MISMATCH`, 실패 기록 `claim_name:김영희` 1건 → 화면은 ②로 돌아가 `이름 또는 전화번호가 맞지 않습니다.` + `계속 안 되면 운영진에게 문의해 주세요.`. 5건이 쌓이면 이후 15분은 올바른 번호도 `RATE_LIMITED`.
3. 새 폰에서 로그인 화면: 이름 `이철수`, PIN `135790` → 서버가 이름 1명 확인 + PIN 일치 → 토큰. (`phone`은 보내지 않는다.)
4. 이철수가 개인정보 시트를 연다 → 토큰으로 `memberSessionCheck` → `member.phone='010-…'`가 연락처 칸에 보인다. 이름 칸만 `이철수2`로 바꿔 저장 → 요청은 `{name:'이철수2'}`만, 같은 이름의 다른 단원이 없으니 성공. 성별 `여자` 누름 → `{gender:'여성'}`.
5. 관리자가 이철수 창을 연다: `단원명 이철수2 | 파트`, `연락처 | 성별 여성`, 정보 줄 `PIN 설정됨 · 동의일 …`. 파트만 바꿔 저장하면 요청의 `gender`는 보내지 않거나 `여성` 그대로이고, 서버는 빈 값으로 덮지 않는다.
6. 이름 `이철수2`를 이미 쓰는 사람이 새로 회원가입을 하면 `NAME_TAKEN`(초대 코드 소모 없음).

## 6. 티켓

> 공통: 시작 전 `/spec-check`(착수 확인 표를 PR 맨 앞에). 운영 DB에 SQL을 실행하거나 실행을 요청하지 않는다. SQL 함수는 **가장 최신 정의를 복사**해 필요한 줄만 바꾸고 복사 원본(파일:행)과 diff를 보고한다. `as any`·`eslint-disable`·테스트 skip 금지. 새 파일 400줄 이하. 새 스타일은 `src/styles/v3/*.css` 새 파일에, 변수는 `src/index.css`에 정의된 것만. `package.json`·`package-lock.json` 수정 금지. 운영 배포·머지 금지.
> 모든 화면 티켓은 390×844에서 `document.documentElement.scrollWidth`가 390인지 적고, 터치 영역 44px 이상을 확인한다. `scripts/dev/capture-screens.mjs`가 해당 화면을 못 찍으면 PR #79처럼 Playwright로 직접 확인하고 방법을 보고한다(스크린샷은 저장소에 커밋하지 않고 파일 경로만 적는다).
> PR 본문의 Base·CI 결과는 `gh pr view --json baseRefName,headRefName,statusCheckRollup` 값만 쓴다. 반드시 **초안 PR**.

### PR-C1 `feat/plan-26c-server` (T1) — 운영 반영이 가장 먼저

**T1. 서버: 이름 로그인 · 처음 설정 보호 · 이름 중복 막기 · 본인 연락처 · 관리자 성별** — 파일: `supabase/migrations/20261216000000_member_login_by_name.sql`, `supabase/tests/member_login_by_name_check.sql`(새 파일, 롤백 트랜잭션), 삭제 `supabase/migrations/20261215020000_member_claim_code_only.sql`
- 한 파일에서 함수마다 한 번씩만 정의: `fn_member_login`(원본 `member_auth_p1.sql:208-310`), `fn_member_claim_pin`(원본 `member_auth_hardening.sql:86-368`, **열린 모드 분기만** R5), `fn_member_signup_with_invite`(원본 같은 파일 `:370-554`, R6-1), `fn_member_update_profile`(원본 `:556-771`, R6-2), `fn_member_session_check`(원본 `member_auth_p1.sql:919-980`, R7-1), `fn_update_member__body`(원본 `20261215000000_members_phone_lockdown.sql:244-356`, R8-1). 각 함수의 끝 `revoke`/`grant`와 `notify pgrst, 'reload schema';`를 원본 그대로 유지.
- 하지 말 것: 코드 전용 분기·`fn_bind_existing_member`·스냅샷 변경, 관리자 이름 변경(`fn_update_member`) 쪽 중복 검사 추가(§8).
- 테스트(§4-A 예시표 그대로): R4-1~R4-4(이름 같은 두 행 시드, `MERGED` 제외 포함), R5-1~R5-4(`IDENTITY_MISMATCH` 문구가 두 경우에서 글자까지 같음, 5회 잠금, 성공 시 기록 삭제), R6-1·R6-2(`used_count` 0 유지), R7-1(본인만, 응답 키 목록 검사로 다른 RPC 응답에 `phone`이 없음 확인), R8-1(세 경우). 수정 전에 실패하는 것을 먼저 확인하고 결과를 적는다.
- 기존 검증 스크립트: `member_auth_p1_check.sql`의 로그인 호출들이 새 규칙에서도 통과하는지 확인하고, 안 맞는 줄만 고쳐 목록 보고. `member_auth_hardening_check.sql`은 삭제한 파일을 `\ir`하는 `:102`(머리말 설명 `:8`, 정리 `:101`·`:267` 포함)을 **같은 효과의 직접 설정**(롤백 트랜잭션 안 `insert … on conflict`)으로 바꾼다.
- 멈출 조건: 원본 함수 본문이 이 명세의 줄 번호·내용과 다르면 시작하지 말고 보고.

### PR-C2 `feat/plan-26c-auth-screens` (T2 → T3) — PR-C1 머지 뒤 그 위에서

**T2. 로그인·재설정·회원가입 화면** — 파일: `BindingModal.tsx`, `MemberPinLoginForm.tsx`, 새 `PinResetForm.tsx`, `MemberInviteSignupForm.tsx`, 새 `src/components/common/GenderToggle.tsx`, 새 `src/styles/v3/…`, 관련 테스트
- R9, R10, R11, R13를 구현. `BindingModal`의 탭과 모드 구조를 `LOGIN`(기본) / `RESET` / `SIGNUP` / `LEGACY` 화면 전환으로 바꾼다. `MemberClaimPinForm`의 PIN 입력 로직은 `PinResetForm` 2단계에서 재사용(중복 구현 금지, 같은 판정을 두 군데 만들지 않는다). 기존 `LegacyPhoneBindingForm`은 변경하지 않는다.
- 테스트: R9-1(전화칸 없음, 링크 3개 문구, enforced면 임시 버튼 없음), R9-2, R10-1(두 단계, `PIN_RESET_REQUIRED` → ② 이동), R11-1(`NAME_TAKEN` 문구), R13-1(`남성` 선택 표시, `기타` 보존 + 키 미전송, 재클릭 해제 안 됨). 기존 `MemberInviteSignupForm.test.tsx`, `PinTooWeakUi.test.tsx`는 새 화면 구조에 맞게 고치고 고친 줄을 보고.
- 멈출 조건: PIN 입력 로직을 한 곳으로 합치다가 `MemberClaimPinForm`을 쓰는 다른 곳(`MemberProfileSheet.tsx:327`, `BindingModal.tsx`)이 깨지면 보고.

**T3. 처음 PIN 설정 팝업(홈 배너 교체)** — 파일: 새 `PinSetupSheet.tsx`, `src/App.tsx`, `PinSetupBanner.tsx`(삭제 또는 미사용 정리), 새 CSS, 테스트
- R12를 구현. 이름은 `getBoundDeviceProfile()`의 이름을 쓴다. 시트 움직임(R16-1)은 T4와 **같은 구현**을 쓰므로 먼저 `useSheetTransition` 같은 공용 훅 또는 CSS 클래스를 만들어 T3에서 쓰고 T4가 재사용한다.
- 테스트: R12-1(단계 이동, 완료), R12-2(응답별 이동 4종), R12-3(표시 조건·`나중에`·enforced일 때 버튼 없음·`pinMustReset` 변형), R16-1.
- 멈출 조건: `App.tsx:430-442` 표시 조건이 이 명세와 다르면 보고.

### PR-C3 `feat/plan-26c-profile-screens` (T4 → T5 → T6) — PR-C2 머지 뒤 그 위에서

**T4. 개인정보 관리하기 시트 정리** — 파일: `MemberProfileSheet.tsx`, `src/services/memberAuth.ts`(`MemberAuthProfile.phone?`), `src/styles/v3/profile.css` 또는 새 CSS, 테스트
- R14, R13(`GenderToggle` 재사용), R16-1(시트 움직임) 구현. 번호는 `sheetsService.memberSessionCheck(token)`으로 받는다.
- 테스트: R14-1(채움·저장소 비저장), R14-2, R14-3(바꾼 칸만 전송), R16-1(닫는 동안 재클릭, 타이머 대체). 기존 `MemberProfileSheet.test.tsx` 고친 줄 목록 보고.

**T5. PIN 변경 3단계** — 파일: `MemberProfileSheet.tsx` 안 또는 새 `PinChangeWizard.tsx`
- R15-1 구현. 개인정보 저장 요청에서 `currentPin`/`newPin`을 **제거**한다(저장과 분리).
- 테스트: R15-1의 모든 이동(자동 다음 단계, 뒤로, 불일치, `CURRENT_PIN_MISMATCH`, `PIN_TOO_WEAK`, `PIN_LOCKED`, 성공).

**T6. 관리자 단원 수정 창** — 파일: `MemberProfileModal.tsx`, 새 `src/styles/v3/…`, 테스트
- R17-1~R17-3 구현. `form-responsive-grid` 전체는 그대로 두고, 새 두 칸 행 클래스를 새 CSS 파일에 만들어 쓴다. 단원 상태 구분·이력 영역은 건드리지 않는다.
- 테스트: 성별 토글 표시·저장 키(R17-3), 정보 줄(R17-2), 칸 순서와 `scrollWidth` 390 확인(R17-1).
- 멈출 조건: 단원 상태 구분 컴포넌트가 반폭 배치를 요구하는 코드(`:530-700`)와 얽혀 있어 전체 폭 유지가 불가능하면 보고.

## 7. 리뷰어 적용 순서 (개발자 참고)

1. **PR-C1 머지 → 리뷰어가 `20261216000000_member_login_by_name.sql`을 운영에 적용·검증한다. 그 뒤에 앱을 배포한다.** 새 화면이 이름+PIN만 보내므로 서버가 먼저 바뀌어야 하고, 옛 앱은 `phone`을 같이 보내도 서버가 무시해서 계속 동작한다.
2. PR-C2, PR-C3은 앱 배포만 한다(DB 변경 없음).
3. 모든 단원이 PIN을 만든 것을 확인한 뒤 `memberAuthEnforced` 전환을 별도로 결정한다. 그때 `전화번호로 들어가기 (임시)`도 같이 사라진다.

## 8. 알려진 한계 (이번에 해결하지 않음)

- **동명이인**: 이름이 같은 단원이 2명 이상이면 이름 로그인이 둘 다 실패한다. 새 가입·본인 이름 변경은 `NAME_TAKEN`으로 막지만, **관리자의 단원 등록·이름 수정(`fn_update_member`, `fn_register_member`)과 옛 자가 등록(`fn_register_and_bind_member`)은 막지 않는다.** 닉네임 도입 때 정리한다.
- **이름·전화 뒷 4자리 공개**: 닉네임으로 바꿀 때 없앤다(사용자 결정).
- 일부러 틀려서 남을 15분씩 막을 수 있다: 로그인(`member:<id>`), 처음 설정(`claim_name:<이름>`), 연동(`bind:<id>`). 15분 뒤 자동 해제.
- 처음 PIN 설정은 **이름+전화번호만으로 가능**하다(사용자 위험 감수). 단원이 본인 PIN을 만들고 나면 그 단원은 보호된다.
- `fn_member_login`은 `PIN_LOCKED`·`PIN_RESET_REQUIRED`를 단원이 있을 때만 돌려준다(이름이 공개라서 영향 작음).
- 관리자 창에서 성별을 빈 값으로 지울 수 없다(R8-1).
- 개인정보 동의 문구(수집 항목·목적·보관 기간)는 사용자가 최종 확인한다. 개발자는 기존 `PrivacyConsentBox` 문구를 바꾸지 않는다.

## 9. 점검표

- [x] 계약 표의 이름에 파일:행이 있고 이번 세션에서 열었다
- [x] 형식 확인: 이름 26/26 고유, 성별 25 빈 값 + 1 `남성`/`여성` 형태, 전화 26/26, 동의 시각은 `YYYY-MM-DD HH24:MI:SS`(시간대 없는 KST)
- [x] 규칙마다 경계 예시가 있고 티켓 테스트에 옮겼다
- [x] 원천 → 화면 경로를 한 건 손으로 계산했다(§5)
- [x] 같은 판정을 두 군데서 하지 않게 했다: PIN 규칙은 서버 하나, PIN 입력 로직은 한 컴포넌트 재사용, 성별 토글은 `GenderToggle` 하나
- [ ] spec-audit 독립 검토 — 아래 "검토 기록"
- [ ] CI 가드: 이번엔 추가하지 않음(새 정책이 아니라 화면 개편)

## 검토 기록

(spec-audit 결과를 여기에 붙인다)
