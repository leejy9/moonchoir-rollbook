# Moonchoir Rollbook — 데이터 구조 (Supabase 기준)

> **기준일**: 2026-12-19, 운영 DB(`public` 스키마)를 직접 조회해서 작성했다. 마이그레이션 파일(`supabase/migrations/`)과 같이 본다.
> **이전 문서**: 구글 시트 시절(2026-10-20) 구조는 `docs/DATA_SCHEMA_SHEETS_LEGACY.md`로 옮겼다. 출결 모수 계산·자가 치유 같은 *업무 규칙*은 거기에 남아 있고, 테이블 구조는 이 문서가 맞다.
> **갱신 규칙**: 테이블·컬럼·FK를 바꾸는 마이그레이션을 넣을 때 이 문서의 해당 표를 같은 PR에서 고친다. (테이블 26개, DB 함수 114개 — `__impl` 17개 포함)

## 1. 한눈에 보기

테이블 26개를 역할로 묶으면 다음과 같다. 이름 옆 숫자는 조회 시점 대략적인 행 수다.

| 묶음 | 테이블 | 성격 |
|---|---|---|
| 단원 | `members`(26), `member_status_history` | 명부와 상태 이력 |
| 단원 인증 | `member_credentials`, `member_sessions`, `member_claim_codes`, `member_invite_codes`, `member_signup_requests`, `member_pin_reset_requests` | 비밀번호·로그인·가입 신청 |
| 관리자·설정 | `admin_sessions`, `app_config`, `app_secrets`, `auth_failures` | 관리자 토큰, 설정, 비밀 설정, 로그인 실패 기록 |
| 일정 | `schedules`(32), `program_cards`(6), `locations` | 개별 연습/공연 일정, 묶음 카드, 장소 |
| 출결·참석 | `attendance_logs`(244), `rsvp_votes`(133), `rsvp_events`(90) | 출석 원천 로그, 현재 참석 응답, 응답 변경 기록 |
| 댓글·반응 | `schedule_comment_events`(107), `comment_reaction_events`, `member_seen_state`(272) | 일정 댓글, 이모지 반응, "새 소식" 읽음 표시 |
| 공연·연습곡 | `performances`, `practice_pieces`(8), `practice_tracks`, `practice_performance_pieces`(8), `practice_program_pieces`, `practice_listen_sessions`(52) | 공연, 곡, 음원/영상, 곡-공연 연결, 청취 기록 |

모든 테이블은 RLS가 켜져 있다. 앱은 테이블을 직접 읽고 쓰지 않고 `fn_*` 함수(RPC)로만 접근한다(§5).

## 2. 연결 관계 (ERD)

실선은 DB가 강제하는 **FK**, 점선은 **FK는 없지만 코드가 id로 이어 쓰는 연결(논리 연결)** 이다.

```mermaid
erDiagram
    members ||--o{ member_credentials : "FK cascade"
    members ||--o{ member_sessions : "FK cascade"
    members ||--o{ member_claim_codes : "FK cascade"
    members ||--o{ member_pin_reset_requests : "FK set null"
    members ||--o{ practice_listen_sessions : "FK cascade"

    performances ||--o{ program_cards : "FK set null (performance_id)"
    performances ||--o{ practice_performance_pieces : "FK restrict"
    program_cards ||--o{ practice_program_pieces : "FK restrict"
    practice_pieces ||--o{ practice_performance_pieces : "FK restrict"
    practice_pieces ||--o{ practice_program_pieces : "FK restrict"
    practice_pieces ||--o{ practice_tracks : "FK restrict"
    practice_pieces ||--o{ practice_listen_sessions : "FK restrict"
    practice_tracks ||--o{ practice_listen_sessions : "FK restrict"

    program_cards ||..o{ schedules : "program_id (논리)"
    locations ||..o{ schedules : "location_id (논리)"
    schedules ||..o{ attendance_logs : "schedule_id (논리)"
    schedules ||..o{ rsvp_votes : "schedule_id (논리)"
    schedules ||..o{ rsvp_events : "schedule_id (논리)"
    schedules ||..o{ schedule_comment_events : "schedule_id (논리)"
    members ||..o{ attendance_logs : "member_id (논리)"
    members ||..o{ rsvp_votes : "member_id (논리)"
    members ||..o{ member_status_history : "member_id (논리)"
    members ||..o{ member_seen_state : "member_id (논리)"
    members ||..o| members : "merged_into_id (논리)"
```

### 이 구조에서 알아 둘 점
- **출결·일정·참석·댓글은 FK가 없다.** `attendance_logs.schedule_id`·`member_id` 등이 가리키는 행이 사라져도 DB는 막지 않는다. 일정 삭제·단원 병합 때 코드(`fn_delete_schedule`, `fn_merge_members`, `fn_resolve_member_alias_ids`)가 정합성을 맞춘다. 구글 시트에서 옮겨 온 구조와, 출석 로그를 절대 지우지 않는다는 원칙(§3) 때문이다.
- **날짜·시간이 문자열(`text`)인 컬럼이 많다.** `schedules.date/start_time/end_time`, `members.joined_at`, `member_status_history.start_date/end_date`, `attendance_logs.timestamp`, `rsvp_votes.timestamp`, `schedule_comment_events.timestamp`, `performances.performance_date`. 시간대(KST) 처리는 `fn_get_kst_now_string`, `fn_safe_timestamptz`와 프론트 `getKST*` 함수가 맡는다. 정렬·비교 때 문자열 형식이 어긋나면 틀린다.
- **연습곡 쪽(`practice_*`, `performances`)은 FK가 잘 걸려 있고 삭제가 제한(`restrict`)이다.** 곡·음원은 지우지 않고 `archived_at`으로 보관한다. `trg_*_no_delete`가 이를 지킨다.

## 3. 지우거나 고치면 안 되는 테이블 (원천 로그)

| 테이블 | 막는 방법 | 의미 |
|---|---|---|
| `attendance_logs` | `trg_attendance_logs_immutable` | 출석 원천 로그. 추가만 가능. 취소·정정도 새 행(`admin_note`)으로 남긴다 |
| `schedule_comment_events` | `trg_schedule_comment_events_immutable` | 댓글 작성·수정·삭제를 이벤트로 쌓는다 |
| `comment_reaction_events` | `trg_comment_reaction_events_immutable` | 반응 추가·제거 이벤트 |
| `rsvp_events` | `trg_rsvp_events_no_update_delete` | 참석 응답 변경 기록. `rsvp_votes`가 바뀔 때 `trg_rsvp_votes_log`가 자동으로 쌓는다 |
| `practice_listen_sessions` | `trg_practice_listen_sessions_no_update` | 청취 기록 |
| `performances`, `practice_pieces`, `practice_tracks`, `practice_*_pieces` | `trg_*_no_delete` | 삭제 대신 `archived_at` |

> `rsvp_votes`는 "현재 응답" 한 행(`UNIQUE (schedule_id, member_id)`)이고, 변경 이력은 `rsvp_events`에 남는다. 이전 문서의 "RSVP 이력은 남기지 않는다"는 결정은 이력 테이블이 생기면서 달라졌다.

## 4. 테이블별 컬럼

`!`는 NOT NULL. 키와 FK는 §2를 따른다. `text[]`는 문자열 배열이다.

### 4.1 단원
**`members`** — PK `id`
`id!, name!, part, phone_last4, phone, role, status, joined_at, member_status, note, bound_device_id, bound_device_at, merged_into_id, created_at, updated_at, gender, privacy_agreed_at`
- `status`는 계정 상태(ACTIVE 등), `member_status`는 정단원/휴단원 같은 단원 구분이다. 둘은 다르다.
- `merged_into_id`가 채워진 행은 다른 단원으로 병합된 것이다. 표시할 때는 대표 단원으로 합쳐 본다.
- 전화번호 전체(`phone`)는 직접 읽기를 막아 두었다(`members_phone_lockdown` 마이그레이션).

**`member_status_history`** — PK `id`: `id!, member_id!, name, status, part, start_date!, end_date!, reason, created_at, received_at`
단원의 파트·구분이 바뀐 기간 이력. 출결 모수 계산이 이 이력을 쓴다.

### 4.2 단원 인증
- **`member_credentials`** — PK `member_id`(→members): `pin_hash!, pin_set_at!, pin_must_reset!, updated_at!`. 비밀번호(6자리)는 해시로만 저장한다.
- **`member_sessions`** — PK `token_hash`: `member_id!(→members), created_at!, last_used_at!, expires_at!`
- **`member_claim_codes`** — PK `id`: `member_id!(→members), code_hash!, expires_at!, used_at, failed_attempts!, created_at!`
- **`member_invite_codes`** — PK `id`, UNIQUE `code_hash`: `code_hint!, max_uses!, used_count!, default_member_status!, note!, expires_at, revoked_at, created_at!`
- **`member_signup_requests`** — PK `id`: `name!, phone!, phone_last4!, part!, gender!, pin_hash!, privacy_agreed_at!, status!, member_status!, member_id, created_at!, resolved_at, resolved_note!` (가입 신청 → 최고 관리자 승인 시 `member_id`가 채워진다)
- **`member_pin_reset_requests`** — PK `id`: `member_id(→members, set null), input_name!, input_phone_last4!, status!, created_at!, resolved_at, resolved_note`

### 4.3 관리자·설정
- **`admin_sessions`** — PK `token_hash`: `tier!, created_at!, last_used_at!, expires_at!` (서버가 발급한 관리자 토큰의 해시만 저장)
- **`app_config`** — PK `key`: `value, description, updated_at` (공개 설정. 비밀 키가 들어오면 `trg_app_config_no_secrets`가 거부)
- **`app_secrets`** — PK `key`: `value!, updated_at` (관리자 PIN 등 비밀 설정)
- **`auth_failures`** — PK `id`: `kind!, failed_at!` (PIN 실패 횟수 제한용)

### 4.4 일정
**`schedules`** — PK `id`
`id!, title!, date!, start_time!, end_time!, location_name, location_id, latitude, longitude, radius_meters, category, check_in_pin, description, program_id, series_id, series_index, series_total, is_archived, is_cancelled, target_audience_type, target_parts[], target_member_ids[], visibility, created_at, updated_at`
- `program_id`(→program_cards)와 `location_id`(→locations)는 논리 연결이다.
- `target_*`와 `visibility`로 대상자 한정 일정(`TARGETS_ONLY`)을 표현한다.
- `series_*`는 반복 일정 묶음이다.

**`program_cards`** — PK `id`: `title!, description, category, default_location_id, default_start_time, default_end_time, is_archived, created_at, target_audience_type, target_parts[], target_member_ids[], received_at, performance_id`
`performance_id`는 2026-12-18에 추가된 공연 연결(FK, 공연이 사라지면 비움).

**`locations`** — PK `id`: `name!, address, detail_address, entrance_note, latitude, longitude, radius_meters, is_default, created_at`

### 4.5 출결·참석
- **`attendance_logs`** — PK `seq`, UNIQUE `id`: `timestamp!(text), schedule_id!, member_id!, member_name, part, auth_method!, is_verified_location, admin_note, distance_meters, device_id, received_at`
  `id`가 재시도 중복 방지 키다(같은 체크인을 다시 보내도 한 번만 저장).
- **`rsvp_votes`** — PK `id`, UNIQUE (`schedule_id`,`member_id`): `member_name, part, status!, reason, timestamp!, received_at`
- **`rsvp_events`** — PK `seq`: `schedule_id!, member_id!, action!, status!, prev_status, occurred_at!`

### 4.6 댓글·반응
- **`schedule_comment_events`** — PK `seq`, UNIQUE `id`: `schedule_id!, member_id!, member_name, part, action!, target_id, text, timestamp!, device_id, received_at, mention_member_ids[]!`
- **`comment_reaction_events`** — PK `seq`, UNIQUE `id`: `comment_id!, schedule_id!, member_id!, emoji!, action!, device_id!, received_at!`
- **`member_seen_state`** — PK (`member_id`,`kind`,`scope`): `seen_at!, updated_at!` ("새 소식" 점 표시를 위한 마지막으로 본 시각)

### 4.7 공연·연습곡
- **`performances`** — PK `id`: `title!, performance_date!(text), venue!, archived_at, created_at!, updated_at!`
- **`practice_pieces`** — PK `id`: `title!, composer!, arranger!, score_url!, notes!, archived_at, created_at!, updated_at!, score_storage_key!, score_size_bytes`
- **`practice_tracks`** — PK `id`: `piece_id!(→pieces), label!, kind!, source_type!, url!, storage_key!, mime_type!, duration_seconds, order_index!, archived_at, created_at!, updated_at!, size_bytes` (유튜브 영상 트랙도 여기)
- **`practice_performance_pieces`** — PK (`performance_id`,`piece_id`): `order_index!, archived_at, created_at!` — 공연에 들어가는 곡과 순서
- **`practice_program_pieces`** — PK (`program_id`,`piece_id`): `order_index!, archived_at, created_at!` — 일정 카드에 연결된 곡(옛 방식, 공연 연결 이전부터 있음)
- **`practice_listen_sessions`** — PK `chunk_id`: `member_id!, piece_id!, track_id!, started_at!, listened_seconds!, received_at!`

> 곡을 "어느 공연의 곡인가"는 두 경로가 공존한다. 공연 → `practice_performance_pieces`(현재 주 경로), 일정 카드 → `practice_program_pieces`(이전 경로). 두 값이 어긋나면 화면마다 다르게 보일 수 있다.

## 5. 접근 방식 (DB 함수 114개)

- 앱은 `supabase.rpc('fn_…')`로만 읽고 쓴다. 전체 데이터는 `fn_get_initial_snapshot()` 하나로 받아 온다.
- **`__impl` 17개**는 토큰 검사를 감싼 뒤 호출되는 실제 처리 함수라 클라이언트가 직접 실행할 수 없다. 관리자용 쓰기 함수는 `fn_*`(검사) → `fn_*__impl`(처리) 순서로 이어진다.
- 하위 묶음별 대표 함수:
  - 일정: `fn_create_schedule`, `fn_update_schedule`, `fn_delete_schedule`, `fn_batch_update_schedules`, `fn_batch_delete_schedules`
  - 출결·참석: `fn_record_attendance`, `fn_clear_attendance`, `fn_submit_rsvp`, `fn_cancel_rsvp`, `fn_verify_on_site_pin`
  - 단원: `fn_register_member`, `fn_update_member`, `fn_merge_members`, `fn_delete_member`, `fn_unbind_member_device`, `fn_add_member_history`
  - 단원 인증: `fn_member_login`, `fn_member_logout`, `fn_member_claim_pin`, `fn_member_request_signup`, `fn_member_signup_with_invite`, `fn_super_approve_signup_request`, `fn_super_create_invite_code`, `fn_super_reset_member_pin`
  - 관리자: `fn_verify_admin_pin`, `fn_verify_super_admin_pin`, `fn_issue_admin_session`, `fn_admin_logout`, `fn_save_config`, `fn_get_admin_secrets`
  - 댓글·반응·읽음: `fn_add_comment`, `fn_edit_comment`, `fn_delete_comment`, `fn_add_reaction`, `fn_mark_seen`, `fn_get_seen_state`, `fn_get_member_activity`
  - 공연·연습곡: `fn_save_performance`, `fn_delete_performance`, `fn_set_performance_pieces`, `fn_save_practice_piece`, `fn_save_practice_track`, `fn_reorder_practice_tracks`, `fn_set_program_pieces`, `fn_save_program_card`, `fn_log_listen_session`, `fn_get_practice_catalog`, `fn_get_media_usage`
- 조회 시점에 익명(anon) 키로 실행 가능한 함수는 114개 중 70개다. 쓰기 계열은 함수 안에서 단원/관리자 토큰을 검사한다. 새 함수를 만들 때는 `revoke … from anon`과 토큰 검사가 빠지지 않았는지 확인한다(`supabase/tests/*_check.sql` 참고).
- 단원 직접 조회는 막혀 있어(`members_direct_read_lockdown`) 단원 목록은 스냅샷 함수나 관리자 함수로만 받는다.

## 6. 구글 시트와의 관계
시트 탭 구조와 GAS 동기화는 더 이상 쓰지 않는다. 백엔드는 Supabase 단일이다. 시트는 이전 데이터 가져오기용 `fn_import_sheets_snapshot`(관리자 토큰 필요)만 남아 있다.

## 7. 이 문서를 믿어도 되는 범위와 확인 방법
- 컬럼·FK·트리거·RLS·함수 목록은 운영 DB를 조회한 값이다.
- **뜻 설명(상태값 종류, 업무 의미)** 은 마이그레이션 파일과 코드를 읽고 쓴 것이라 컬럼 목록만큼 확실하지 않다.
- 다시 확인하려면 Supabase 연결로 `information_schema.columns`, `pg_constraint`, `pg_trigger`, `pg_proc`를 조회한다. 같은 결과가 나와야 한다.
