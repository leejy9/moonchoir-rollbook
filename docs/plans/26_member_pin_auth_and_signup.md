# Plan 26 — 단원 PIN 인증 · 신규 가입 승인 · 개인정보 최소 공개

> 상태: **초안 (사용자 확인 대기)**. 이 문서는 코드를 바꾸지 않는다. 확인 후 티켓 단위로 `rollbook-dev`에 맡긴다.
> 운영 DB 적용은 리뷰어(Claude)가 한다. 개발 에이전트는 마이그레이션 파일만 커밋한다.

## 0. 한눈에 보기

- **무엇을 하나**: 이름+전화번호만으로 들어오던 방식에, 단원마다 **6자리 PIN**을 더한다. 신규 가입은 **가입 코드 + 운영진 승인**으로 바꾼다. 전화번호 전체는 운영진만 읽게 한다.
- **왜 지금**: 아래 §1의 보안 문제가 실제로 열려 있다. 개인정보 수집 동의 안내(원래 다음 작업)는 가입 화면이 바뀐 뒤 그 화면에 함께 넣는다(T9).
- **단계**: P1(추가만, 동작 불변) → P2(가입·운영진 화면) → P3(강제 전환). P3은 스위치(`app_config.memberAuthEnforced`)로 켠다. 예전 버전 앱이 화면에 남아 있어도 스위치를 켜기 전까지는 깨지지 않는다.

## 1. 지금 확인된 보안 문제 (코드로 확인함)

| # | 문제 | 근거 (`파일:행`) | 위험도 |
|---|---|---|---|
| S1 | **누구나 전체 단원의 전화번호 전체를 읽는다.** 테이블 읽기가 모두에게 열려 있고, 시작 화면 데이터에도 `phone`이 들어 있다. | `20261119000000_schema_and_tables.sql:237` (`using (true)`), `20261128010000_fix_rpc_sync_phase3.sql:740-776` 부근 (`'phone', m.phone`) | **높음** |
| S2 | **다른 단원인 척할 수 있다.** 투표·댓글·출석·반응 RPC가 클라이언트가 보낸 `memberId`를 그대로 믿는다. 본인 확인 수단이 없다. | `fn_submit_rsvp`, `fn_add_comment`, `fn_record_attendance` 등 (`20261128000000...:187`, `20261128010000...:116`) | **높음** |
| S3 | **기기 연동은 보안 장치가 아니다.** `boundDeviceId`가 모두에게 공개되고, 코드 주석도 "접근 제한에 쓰지 않음"이라 되어 있다. 기기 ID는 브라우저 저장값이라 누구든 같은 값으로 흉내 낼 수 있다. | `src/types/rollbook.ts:83`, `20261128010000...:16-100` | **높음** |
| S4 | **연동 시도에 횟수 제한이 없다.** `fn_bind_existing_member`가 전화번호만 맞으면 통과하고, 실패 횟수를 세지 않는다. S1 때문에 번호는 이미 공개돼 있다. | `20261128010000_fix_rpc_sync_phase3.sql:16-100` | **높음** |
| S5 | 신규 가입이 이름+전화만으로 즉시 단원이 된다(승인·코드 없음). | `20261128000000_fix_rpc_contracts_phase1.sql:14-105` | 중간 |
| S6 | 관리자 PIN·세션 토큰은 이미 안전한 구조다(해시 저장, 실패 제한). **이 구조를 단원 PIN에 그대로 재사용한다.** | `20261121000000_security_hardening.sql:27-117` | 참고 |

> **사용자 결정(2026-12-13)과의 충돌 1건**: "이미 등록된 기기면 바로 PIN 설정"은 S3 때문에 **성립하지 않는다.** 대체안은 §5-A. 사용자 확인 필요.

## 2. 사용자 확정 사항

- 아이디/비밀번호 새 계정은 만들지 않는다. **기존 단원 번호에 PIN을 붙인다.**
- PIN은 숫자 6자리, 시도 횟수 제한으로 보완.
- PIN 분실은 운영진이 초기화한다.
- 신규 가입은 가입 코드 + 운영진 승인 경로로 받는다.
- 보안상 위험이 보이면 즉시 사용자에게 보고한다(S1~S5가 그 보고 항목).

## 3. 기존 코드 계약 표 (이번 세션에 직접 열어 확인)

| 이름 | 위치 | 하는 일 | 이번 작업과의 관계 |
|---|---|---|---|
| `members` 테이블 | `20261119000000_schema_and_tables.sql:10-25` | `phone`, `phone_last4`, `bound_device_id`, `status` 등 | 열 **추가만**(`pin_hash` 등). 기존 열 삭제 금지 |
| 이름+전화 중복 방지 인덱스 | 같은 파일 `:28-30` | `status in ('ACTIVE','INACTIVE')`에서 이름+정규화 전화 유일 | 로그인 식별자 = 이름+전화 |
| `admin_sessions` / `fn_admin_token_hash` / `fn_check_admin_token` | `20261121000000_security_hardening.sql:27, 49, 93` | 토큰 해시 저장, 30분 슬라이딩 | 단원 세션이 같은 방식을 따라 한다(`member_sessions`). 운영진 RPC는 이 함수로 검사 |
| `auth_failures` / `fn_auth_is_locked` / `fn_auth_record_failure` | 같은 파일 `:37, 57, 67` | 종류(kind)별 15분 내 실패 횟수 | `member:<id>` 종류로 재사용 |
| `fn_bind_existing_member` | `20261128010000_fix_rpc_sync_phase3.sql:16` | 전화 일치 시 기기 정보 저장 | P3에서 PIN 없는 경로 차단 |
| `fn_register_and_bind_member` (+`__impl`) | `20261128000000_fix_rpc_contracts_phase1.sql:14, 107` | 즉시 가입 | P3에서 `memberAuthEnforced=true`면 거절하고 신청 경로로 안내 |
| `fn_get_initial_snapshot` | `20261128010000_fix_rpc_sync_phase3.sql:740` | 시작 데이터(단원 포함) | P3에서 `phone`·`boundDeviceId` 제거(운영진 토큰이 있으면 포함) |
| 단원 읽기 정책 | `20261119000000_schema_and_tables.sql:237` | 모두 읽기 허용 | P3에서 `members` 직접 읽기 차단(스냅샷 RPC로만) |
| 실시간 구독 | `src/services/realtime/supabaseRealtime.ts:393` 주석 | `members`는 실시간 대상이 아님 | 실시간 경로의 전화번호 유출은 없음(확인함) |
| `BindingModal` | `src/components/BindingModal.tsx:71-95, 140-170` | 단원 목록에서 이름 선택 + 전화 입력 + 가입 | 전면 개편(§6). 현재는 **모든 단원 이름 목록을 보여 준다** |
| `bindDeviceProfile` / `getBoundDeviceProfile` | `src/services/auth.ts:76, 61` | 기기 저장소에 프로필 보관 | 프로필에 `sessionToken` 추가(하위 호환: 없으면 "로그인 필요" 상태) |
| `SuperAdminDashboard` 기기 목록 | `src/components/admin/SuperAdminDashboard.tsx:388, 778` | 기기 바인딩 현황 | 유지. PIN 설정 현황 탭을 추가 |
| 단원 RPC 호출 어댑터 | `src/services/sheets.ts` | 모든 RPC 호출 | 새 RPC도 이 어댑터를 통해서만. **로직을 쌓지 말고** 새 `src/services/memberAuth.ts`로 분리하고 sheets.ts에서는 얇게 위임 |

## 4. 데이터 설계 (마이그레이션은 파일만 작성, 하위 호환·추가 전용)

새 마이그레이션 2개: `2026121x000000_member_auth_p1.sql`(P1), `2026121x010000_member_auth_enforce.sql`(P3). 파일명 시각은 기존 최신(`20261128010000`)보다 뒤여야 한다. 작성 전 `grep`으로 이름 충돌 확인.

**members 열 추가**: `pin_hash text default ''`, `pin_set_at text default ''`(KST 문자열), `pin_must_reset boolean default false`. 기존 행은 빈 값 = "PIN 미설정".

**새 테이블** (모두 RLS 켜고 `revoke all from public, anon, authenticated`; RPC로만 접근):
- `member_sessions(token_hash pk, member_id, created_at, last_used_at, expires_at)` — 만료 60일 슬라이딩, 절대 180일.
- `member_claim_codes(member_id, code_hash, expires_at, used_at, issued_by_tier)` — 운영진이 발급하는 일회용 6자리 코드, 24시간, 5회 실패 시 폐기.
- `member_signup_requests(id, name, phone, part, pin_hash, device_hint, status, created_at, resolved_at, resolved_note)` — `status`는 문자열 열린 값(`PENDING`/`APPROVED`/`REJECTED`, 닫힌 enum 금지). 승인 시 `members`에 행을 만든다. 따라서 **`members` 목록·통계 쿼리는 수정할 필요가 없다.**
- 가입 코드: `app_secrets`의 새 키 `memberJoinCode`(기존 시크릿 저장소 재사용, 클라이언트에 노출 금지). 설정 변경은 기존 `fn_save_config` 경유 규칙을 따른다(`20261122020000_fix_save_config_secret_routing.sql` 참고).

**PIN 저장**: `crypt(pin, gen_salt('bf'))`(pgcrypto, 이미 확장 사용 중). 평문 저장·로그 금지.

**신규 RPC** (모두 `security definer`, `set search_path = public, extensions`, 실패 시 `auth_failures` 기록):
| RPC | 호출자 | 요약 |
|---|---|---|
| `fn_member_login(name, phone, pin)` | 단원 | 이름+전화 일치 단원 확인 → 잠김(15분 내 5회 실패) 검사 → PIN 검증 → 세션 토큰 발급. 실패 문구는 "이름·전화번호·PIN을 확인해 주세요" 하나로 통일(어느 것이 틀렸는지 알려 주지 않음) |
| `fn_member_claim_pin(name, phone, pin, claimCode?)` | 기존 단원 | `memberClaimMode='open'`이면 이름+전화 전체 일치로, `'code_only'`면 `claimCode` 필수. 이미 PIN이 있으면 거절("운영진에게 초기화 요청") |
| `fn_member_signup_request(joinCode, name, phone, part, pin)` | 신규 | 가입 코드 검증(잠금 적용) → 이미 등록된 이름+전화면 "이미 단원입니다. PIN 만들기로 가세요" → 신청 행 생성 |
| `fn_member_signup_status(requestId, requestSecret)` | 신규 | 승인 대기/승인/거절 조회. `requestSecret`은 신청 시 서버가 준 무작위 값(해시 저장) |
| `fn_member_logout(token)` / `fn_member_session_check(token)` | 단원 | 세션 종료/유효 확인 |
| `fn_admin_list_signup_requests`, `fn_admin_resolve_signup(id, approve, note)` | 운영진(토큰) | 승인 시 `members` 생성(기존 `fn_register_member__impl` 재사용, 복사 원본 명시) |
| `fn_admin_issue_claim_code(memberId)`, `fn_admin_reset_pin(memberId)` | 운영진(토큰) | 코드 발급 / PIN 비우고 `pin_must_reset=true` |
| `fn_admin_get_members_private()` | 운영진(토큰) | 전화 전체 포함 단원 목록(P3 이후 운영 화면용) |

**P3 강제 전환 (스위치 `app_config.memberAuthEnforced`)**:
- 단원 쓰기 RPC(`fn_submit_rsvp`, `fn_cancel_rsvp`, `fn_add_comment`/`edit`/`delete`, `fn_add_reaction`, `fn_mark_seen`, `fn_record_attendance`, `fn_get_seen_state` 등)가 `p_payload.memberToken`을 받아 **토큰의 단원 = 요청의 `memberId`**(또는 그 병합 별칭)인지 검사. 운영진 토큰이 있으면 기존대로 대리 허용.
- `memberAuthEnforced='false'`일 때는 토큰이 없어도 통과(지금과 같음).
- 스냅샷에서 `phone`·`boundDeviceId` 제거, `members` 직접 읽기 정책 삭제.
- **스위치는 사용자가 "대부분 PIN 설정 완료"를 확인한 뒤 리뷰어가 켠다.**

## 5. 결정이 필요한 정책 (사용자 확인)

### A. 기존 단원의 첫 PIN 설정 — 본인 확인을 무엇으로?
"등록된 기기 인정"은 S3로 불가. 대안:
- **A1 (추천) 2단계**: 배포 후 **14일 동안 `open`**(이름+전화 전체 일치로 PIN 설정, 빠름) → 14일 뒤 **`code_only`**(남은 미설정 단원은 운영진이 준 코드 필요). 위험: 전화번호가 이미 공개돼 있었으므로 `open` 기간에 번호를 아는 남이 먼저 설정하면 계정을 선점한다. 완화: 운영진 화면에 "설정 시각·기기 힌트" 표시, 선점 의심 시 PIN 초기화, 14일 이내 단축 가능.
- A2 처음부터 `code_only`: 가장 안전, 운영진이 전 단원에게 코드를 전달해야 함(카카오톡 개인 메시지).
- A3 `open`만 유지: 비추천(S1 그대로).

### B. 신규 가입
- **B1 (추천) 가입 코드 + 운영진 승인**: 코드는 오프라인(연습 현장·공지)으로만 공유. 승인 대기 상태.
- B2 가입 코드만으로 자동 승인: 운영진 부담 없음, 코드가 새면 누구나 가입.

### C. 가입 코드 보관·변경
운영진 화면에서 확인·재발급(`memberJoinCode`). 재발급해도 이미 신청한 건에는 영향 없음.

## 6. 신규 가입·로그인 화면 설계 (모바일 390px, 터치 44px 이상)

공통: 숫자 PIN 입력은 **직접 만든 숫자 키패드**(6칸 점 표시, 키 높이 ≥56px)로 하고, 앱 키보드 호환을 위해 `inputmode="numeric"` 입력도 허용. 오류는 `role="alert"`. 비밀번호 관리자 자동완성에 맡기지 않도록 `autocomplete="one-time-code"`(PIN) 사용.

**S0. 첫 화면** (프로필이 없거나 세션 만료)
```
[문 합창단 로고]
 이미 단원이에요     → S1
 처음 오셨어요       → S3
 (작은 글씨) PIN을 처음 만드는 기존 단원 → S2
```

**S1. PIN 로그인**: 이름, 전화번호, PIN 6칸 → 로그인. 하단 "PIN을 잊었어요" → 안내 화면("운영진에게 초기화를 요청하세요" + 운영진 연락 문구는 설정값). 5회 실패 시 "15분 후 다시 시도" 표시.

**S2. 기존 단원 PIN 만들기**: 1) 이름·전화 → 2) `open`이면 바로 PIN 2회 입력, `code_only`이면 일회용 코드 입력 → 3) 성공 시 자동 로그인 + 안내("이 PIN은 운영진도 볼 수 없습니다. 잊으면 초기화를 요청하세요.").

**S3. 신규 가입 신청** (3단계 스텝, 뒤로 가기 가능)
1. 가입 코드 입력(운영진이 알려 준 코드).
2. 이름·전화번호·파트(기존 파트 목록, "기타 직접입력" 허용 — 닫힌 enum 금지)·PIN 2회.
3. **개인정보 안내·동의**(T9): 수집 항목(이름, 전화번호, 파트), 목적(출석 확인·운영진 연락), 위치정보는 출석 체크 순간에만 사용, 보관·삭제 문의처. 체크해야 "가입 신청" 활성화.
→ 신청 완료 화면 "운영진 승인을 기다리고 있어요". 승인 확인은 `fn_member_signup_status` 조회(앱을 열 때마다·"새로고침" 버튼). 승인되면 같은 화면에서 PIN 입력 없이 바로 로그인(신청 때 만든 PIN으로 세션 발급). 거절 시 사유 메모 표시.

**S4. 운영진 화면**: (a) 가입 신청 목록(승인/거절/메모), (b) 단원 상세에 "PIN 상태(미설정/설정/초기화 필요)", "일회용 코드 발급", "PIN 초기화", (c) PIN 미설정 단원 수 카운터와 `open→code_only` 전환 버튼(스위치 변경은 리뷰어가 운영 반영), (d) 가입 코드 확인·재발급.

**세션 만료**: 세션이 끝나면 S1로 이동하되 저장된 이름만 미리 채움(전화번호·PIN은 저장하지 않음). 읽기 전용 화면(홈 일정 보기 등)은 로그인 전에도 보여 줄지 여부는 열린 질문 Q3.

## 7. 티켓 (순서 고정)

| 티켓 | 내용 | 단계 |
|---|---|---|
| T1 | `member_auth_p1` 마이그레이션(열·테이블·RPC) + 빈 PostgreSQL CI 검증 스크립트(`scripts/db/` 기존 형식 확인 후 추가) | P1 |
| T2 | `src/services/memberAuth.ts`(RPC 호출, 세션 저장) + 프로필에 `sessionToken` 하위 호환 추가 + 단위 테스트 | P1 |
| T3 | S1·S2 화면(PIN 키패드 컴포넌트 포함), 기존 `BindingModal`은 `memberAuthEnforced=false`이고 PIN 기능이 꺼져 있으면 지금처럼 동작 | P1~P2 |
| T4 | S3 신청 화면 + 대기 화면 (개인정보 안내 포함, T9 병합) | P2 |
| T5 | S4 운영진 화면 (신청 승인, 코드 발급, 초기화, 현황) | P2 |
| T6 | 단원 쓰기 RPC들이 토큰 검사(스위치 off면 통과) — 마이그레이션 + 클라이언트가 `memberToken` 전송 | P3 준비 |
| T7 | 스냅샷 `phone`·`boundDeviceId` 제거(운영진 토큰이면 포함) + `members` 직접 읽기 차단 + 운영진 화면은 `fn_admin_get_members_private` 사용 | P3 |
| T8 | 개인정보 직접 수정은 **이 계획 밖**(PIN 완료 후 별도 계획) | — |
| T9 | 개인정보 수집·이용 동의 문구 화면(S3 3단계) + 기존 단원은 PIN 만들기(S2) 때 1회 동의 | P2 |

T1 마이그레이션과 T6·T7 마이그레이션은 **서로 다른 파일**이어야 하고, 개발 에이전트는 운영 적용을 하지 않는다. 적용 순서: T1 → (앱 배포) → T6 → 단원 PIN 설정 진행 → 스위치 on → T7.

## 8. 경계 예시 (입력 → 기대 결과)

1. 로그인: 이름 "김하나", 전화 "010-1234-5678", PIN 맞음 → 세션 토큰 발급, 프로필에 저장. PIN 틀림 5회 → 6번째는 PIN이 맞아도 "15분 후" 거절(`auth_failures` kind `member:<id>`).
2. 같은 전화번호를 가족 2명이 쓰는 경우: 이름이 다르므로 서로 다른 단원으로 로그인(이름+전화가 식별자). 이름까지 같으면 기존 유일 인덱스가 막는다.
3. 병합된 단원(`status='MERGED'`): 로그인 대상에서 제외. 대표 단원으로 로그인하면 별칭 ID 투표도 본인 것으로 인정(`resolveMergedMemberIds` 규칙과 일치).
4. PIN 이미 있는 단원이 S2 시도 → 거절 + "운영진에게 초기화를 요청".
5. 신청한 이름+전화가 이미 `ACTIVE` 단원과 동일 → 신청 행 만들지 않고 "이미 단원입니다" 안내.
6. 가입 코드 5회 틀림 → 15분 잠금(kind `join_code`).
7. `memberAuthEnforced=false`에서 토큰 없는 투표 → 지금처럼 성공. `true`에서 토큰 없음/다른 단원 토큰 → `MEMBER_AUTH_REQUIRED` 코드로 거절, 화면은 S1로 이동.

## 9. 끝에서 끝까지 손계산 (P3 켠 뒤 투표 1건)

단원 A(id `m1`, PIN 설정됨)가 로그인 → `member_sessions`에 해시 1행, 만료 = 지금+60일. 투표 호출: `{scheduleId:'s1', memberId:'m1', memberToken:<원문>}` → 서버가 `token_hash = sha256(원문)` 조회 → 행의 `member_id='m1'` = 요청 `memberId='m1'` → 통과, `last_used_at`·`expires_at` 갱신 → 투표 1행 저장. 같은 호출에서 `memberId:'m2'`로 바꾸면 `m1≠m2`이고 운영진 토큰도 없으므로 거절.

## 10. 중단 조건 (하나라도 해당되면 시작하지 말고 보고)

- `members`·`rsvp_votes` 등 기존 테이블의 기존 열을 지우거나 바꿔야 하는 구현이 필요해질 때.
- 운영진 RPC가 쓰는 `fn_check_admin_token` 시그니처가 문서와 다를 때.
- 기존 RPC 최신 정의가 계약 표의 위치에 없을 때(복사 원본을 못 찾을 때).
- CI의 빈 PostgreSQL에서 마이그레이션이 두 번 실행해도(멱등) 실패할 때.
- 보안상 새로운 위험을 발견했을 때 → **구현 전에 사용자에게 보고**.

## 11. 알려진 한계 (솔직히)

- 6자리 PIN은 해시가 유출되면 오프라인 대입에 약하다. 현재 위협 모델(합창단 규모, 온라인 공격 위주)에서는 허용하되, 해시는 반드시 DB 밖으로 나가지 않게(RPC 반환에 포함 금지) 한다.
- 계정별 잠금은 남이 일부러 틀려서 **다른 단원을 15분간 잠그는** 방해가 가능하다. 허용(운영 영향 작음), 로그에서 확인 가능.
- 세션 토큰은 브라우저 저장소에 있으므로 기기 분실·악성 스크립트에 취약하다. 만료 60일 + 로그아웃·운영진 초기화 시 해당 단원 세션 전체 삭제.
- 이미 공개됐던 전화번호는 되돌릴 수 없다(P3 이후 신규 노출만 차단).
- P3 전까지는 S2(남의 이름으로 행동)가 **열려 있다**. P1~P2 배포는 위험을 줄이지 않고 준비만 한다. 이 기간을 짧게 가져가는 것이 목적이다.

## 12. 열린 질문 (사용자)

- Q1 (§5-A) 첫 PIN 설정: A1 2단계(추천) / A2 코드만 / A3 개방?
- Q2 (§5-B) 신규 가입: B1 승인(추천) / B2 코드만으로 자동?
- Q3 로그인 전에도 홈 일정·공지는 읽기 전용으로 보여 줄까, 아니면 로그인해야 앱 내용이 보일까? (보여 주는 쪽이 이탈이 적고, 보안상 일정 자체는 민감하지 않다. 단 투표 집계에 이름이 나오므로 이름 노출 범위 확인 필요.)
- Q4 운영진 연락 안내 문구(PIN 분실 시 연락처/카카오 채널)는 무엇으로?
