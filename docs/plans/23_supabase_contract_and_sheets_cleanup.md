# 23. Supabase RPC 계약 결함 수정 · GAS 레거시 제거 · 동기화 무결성 보완 단계적 개발계획서

> 작성: dev-lead, 2026-12-11. 기준 브랜치/커밋: `fix/supabase-contract-and-sheets-cleanup` @ `ad8613a` (`origin/main` 최신 PR #69 기준).
> 독립 검토: `spec-auditor` 1차 검토 완료 — 치명 3 · 높음 5 · 중간 2 · 낮음 1(총 11건) 전부 반영.
> 근거 절차: `AGENTS.md`, `.agents/rules/recurring-mistakes.md`, `docs/agent/SPEC_WRITING.md`, `.claude/skills/spec-writer/SKILL.md`.
> **운영 DB 변경 규칙:** 개발 에이전트는 `supabase/migrations/*.sql` 및 `supabase/tests/*.sql` 파일을 작성·커밋만 하며, **운영 DB에 직접 SQL을 실행하거나 실행을 요청하지 않는다.** 기존 마이그레이션 파일(`supabase/migrations/20261119000000_*.sql` ~ `20261127000000_*.sql`)은 절대 수정·삭제하지 않는다.

---

## 1. 무엇을 바꾸는지 한 줄 + 데이터 경로

신규 가입(`REGISTER_AND_BIND_MEMBER`) HTTP 400 장애를 계기로 전수 조사한 **Supabase 프론트↔DB RPC 계약 불일치 6건(Phase 1)**, **구글 스프레드시트(GAS) 레거시 코드·UI·테스트(Phase 2)**, **잔여 동기화·데이터 무결성 버그 7건(Phase 3)**을 도메인 불변식(Append-Only 원천 로그 보존·스키마 하위 호환성·동적 메타데이터 보존)을 지키며 단계적으로 정리한다.

### 1-1. 바뀌는 데이터의 원천 → 화면 경로

| 항목 | 원천(쓰기/입력) | 저장(DB/RPC) | 조회(스냅샷/실시간) | 계산(단일 함수) | 화면 |
|---|---|---|---|---|---|
| P1-1 신규 가입 | `BindingModal.tsx:161` → `sheets.ts:1218` | `SupabaseBackend.formatRpcBody` → `fn_register_and_bind_member` → `fn_register_and_bind_member__impl` → `members` | `fn_get_initial_snapshot` → `parseRemoteMembers` | `resolveMemberIdentity` | `BindingModal` 완료 후 단원 홈 |
| P1-2 출결 초기화 | `AdminMatrixGrid.tsx:336` → `sheets.ts:1135` | `fn_clear_attendance` → `fn_clear_attendance__impl` → `attendance_logs`(Append-Only) | `fn_get_initial_snapshot` → `parseRemoteAttendanceLogs` | `buildMemberScheduleRecords` (내부 `reconcileSingleMemberAttendance`) | `AdminMatrixGrid`, 단원 출결 기록 |
| P1-3 관리자 사유결석 | `AdminMatrixGrid.tsx:311` (`{ isAdmin: true }`) vs `RSVPModal.tsx:64` (단원) → `sheets.ts:1096` | `fn_submit_rsvp` → `rsvp_votes` | `fn_get_initial_snapshot` → `parseRemoteRSVPVotes` | `buildMemberScheduleRecords` | `AdminMatrixGrid`, `ScheduleDetailSheet` |
| P1-4·P1-5 일정 수정/비우기 | `AdminScheduleForm`, `BatchScheduleEditModal`, `CardGroupDeleteModal`, `AdminSchedulesTab` → `sheets.ts:1559,1630` | `SupabaseBackend.formatRpcBody` → `fn_update_schedule` / `fn_batch_update_schedules` → `fn_update_schedule__body` → `schedules` | `fn_get_initial_snapshot` → `parseRemoteSchedules` | `isScheduleVisibleToMember`, `isMemberRequiredForSchedule` | 운영진 일정 목록/카드, 단원 홈 |
| P1-6 일정 좌표 복원/복제 | `schedules.latitude`, `schedules.longitude` | `fn_create_schedule` / `fn_update_schedule__body` | `fn_get_initial_snapshot` (`targetLat`/`targetLon` + `latitude`/`longitude`) → `parseRemoteSchedules` | `resolveScheduleLocationFromPresets`, `duplicateScheduleSeries` | GPS 체크인 반경 계산, 시리즈 복제 |
| P2 GAS 제거 | 앱 내 모든 원격 통신 | `SupabaseBackend` 단일 백엔드 | `fn_get_initial_snapshot` + `SupabaseRealtimeClient` | 기존 `sheetsParser.ts` 폴백 유지 | `StudioTab`, `AdminDashboard`, `SuperAdminDashboard`, 알림 문구 |
| P3-1 기존 회원 연동 | `BindingModal.tsx:97,205` → `sheets.ts:1243` | `fn_bind_existing_member` → `members` (`phone`, `phone_last4`, `bound_device_id`, `bound_device_at`) | `fn_get_initial_snapshot` → `parseRemoteMembers` | `parseRemoteMembers` | `BindingModal` |
| P3-2 댓글 이벤트 멱등 | `ScheduleComments.tsx` → `sheets.ts` | `fn_add_comment` / `fn_edit_comment` / `fn_delete_comment` (`ON CONFLICT (id) DO NOTHING`) → `schedule_comment_events` | `fn_get_initial_snapshot` → `parseRemoteCommentEvents` | `buildScheduleComments` | `ScheduleComments` |
| P3-3 관리자 단원 등록 | `MemberProfileModal` → `useAttendanceAdmin.ts:101` → `sheets.ts:1199` | `fn_register_member` → `fn_register_member__impl` → `members` | `fn_get_initial_snapshot` → `parseRemoteMembers` | `parseRemoteMembers` | 운영진 단원 명부 |
| P3-4 기간제 상태/자동복귀 | `MemberProfileModal.tsx:293-360` → `useAttendanceAdmin.ts:96` → `sheets.ts:1291` | `fn_update_member` → `fn_update_member__impl` → `fn_update_member__body` → `members`, `member_status_history` | `fn_get_initial_snapshot` → `parseRemoteMembers` | `getEffectiveMemberStatus` / `buildMemberScheduleRecords` | `MemberProfileModal`, 운영진 매트릭스 |
| P3-5 단원 병합 승계 | `MemberMergeModal.tsx:92` → `sheets.ts:1470` | `fn_merge_members` → `fn_merge_members__impl` → `members` | `fn_get_initial_snapshot` → `parseRemoteMembers` | `resolveMemberIdentity`, `resolveMergedMemberIds` | 단원 명부, `MemberMergeModal` |
| P3-6 장소 기본값/연동 | `AdminSettingsTab.tsx:108,131,143`, `AdminDashboard.tsx:173` → `sheets.ts:1662,1676,1711` | `fn_save_location` / `fn_delete_location` → `__impl` → `locations`, `schedules` | `fn_get_initial_snapshot` → `parseRemoteLocations`, `parseRemoteSchedules` | `resolveScheduleLocationFromPresets` | 장소 프리셋 관리, 일정 상세 |
| P3-7 기타 4건 | `PieceEditModal.tsx:337`, `sheets.ts:788,846,1382`, `fn_get_initial_snapshot` | `fn_save_practice_piece`, `fn_save_practice_track`, `fn_get_initial_snapshot` | `fn_get_practice_catalog`, `fn_get_initial_snapshot` | `parsePracticeCatalog`, `parseRemoteMembers` | 연습실, 단원 관리 |

---

## 2. 기존 코드 계약 표 (이번 세션에서 직접 열어 확인한 정의 + 호출부 전체)

### 2-1. 프론트엔드 서비스·유틸·UI 계약 표

| 이름 | 정의 위치 (`파일:행`) | 호출부 전체 (`파일:행`) | 받는 것 → 돌려주는 것 | 빠뜨리면 생기는 일 | 이번 작업에서 |
|---|---|---|---|---|---|
| `SupabaseBackend.callAction` | `src/services/backend/supabaseBackend.ts:54-99` | `src/services/sheets.ts:1822,1835,2636` | `(action, payload) → Promise<BackendActionResult>` | HTTP 4xx/5xx 시 에러 본문(`message`/`details`/`hint`/`code`)을 버리고 `HTTP 400`만 반환, 콘솔 로그도 없음 | P1-1: HTTP 오류 시 응답 JSON 파싱·`console.error` 로깅·서버 메시지 보존 |
| `SupabaseBackend.formatRpcBody` | `src/services/backend/supabaseBackend.ts:209-334` | `src/services/backend/supabaseBackend.ts:65` | `(action, payload) → Record<string, unknown>` | (1) `REGISTER_AND_BIND_MEMBER`의 중첩 `{ member, deviceId }`를 평탄화하지 않음<br>(2) `UPDATE_SCHEDULE`/`:277-290` 및 `BATCH_UPDATE_SCHEDULES`/`:320-327`에서 키가 없어도 `targetParts: []`, `targetMemberIds: []`를 강제 주입 | P1-1: `REGISTER_AND_BIND_MEMBER` 평탄화<br>P1-4: 키가 존재할 때만 `targetParts`/`targetMemberIds` 정규화 |
| `SupabaseBackend.withAdminToken` | `src/services/backend/supabaseBackend.ts:340-346` | `src/services/backend/supabaseBackend.ts:236,308,313,330,333` | `(payload) → payload + adminToken` | 운영진 세션이 열린 브라우저에서는 단원 화면 쓰기 요청(`SUBMIT_RSVP` 포함)에도 `adminToken`이 자동 첨부됨 | 유지 (이 특성 때문에 P1-3에서 `isAdmin: true` 명시적 의도 플래그 필수) |
| `SheetsService.registerAndBindMember` | `src/services/sheets.ts:1218-1241` | `src/components/BindingModal.tsx:161`, `src/services/sheets.test.ts:723` | `(member, deviceId) → Promise<Member>` | `{ member: boundMember, deviceId }` 중첩 전송 → DB가 최상위 `name`을 못 읽어 HTTP 400 | P1-1: `SupabaseBackend.formatRpcBody` 평탄화 + DB 양쪽 수용 |
| `SheetsService.clearAttendanceLog` | `src/services/sheets.ts:1135-1179` | `src/components/AdminMatrixGrid.tsx:336`, `src/services/sheets.test.ts:269,290` | `(scheduleId, memberId) → Promise<void>` | DB가 `adminNote` 무시 후 `'[ATTENDANCE_CLEARED] 관리자 초기화'`를 저장하고, 프론트도 `timestamp`를 미전송 → 1.5초 후 취소 미인식 | P1-2: 프론트 `CLEAR_ATTENDANCE`에 `timestamp: cancelTimestamp` 포함 + DB `adminNote`/`timestamp` 수용·기본값 `'관리자 출결 취소 (초기화)'` 저장 + `attendanceStats.ts` 하위 호환 |
| `reconcileSingleMemberAttendance` *(내부 엔진)* | `src/utils/attendanceStats.ts:221-328` | `src/utils/attendanceStats.ts` 내부 및 `src/utils/memberRecords.ts` (**규칙 11: 화면/서비스에서 직접 호출 금지, `buildMemberScheduleRecords`만 사용**) | `(member, schedule, memberLogs, memberRsvp, ...)` → `AttendanceReconciliation` | `:263-266`이 `log.adminNote?.includes('취소')`만 검사해 기존 DB에 이미 쌓인 `'[ATTENDANCE_CLEARED] 관리자 초기화'` 원천 로그를 출석/지각으로 오판 | P1-2: `log.adminNote?.includes('[ATTENDANCE_CLEARED]')` 조건 추가 (기존 원천 로그 수정 금지) |
| `SheetsService.submitRSVP` | `src/services/sheets.ts:1096-1129` | `src/components/AdminMatrixGrid.tsx:311`, `src/components/RSVPModal.tsx:64`, `src/services/sheets.test.ts:335,482,810,829,1064,1252` | `(vote, options?: { isAdmin?: boolean }) → Promise<RSVPVote>` | `AdminMatrixGrid`가 `isAdmin: true`를 넘기지 않아 지난/1시간 이내 일정의 관리자 사유결석이 서버에서 '투표 마감' 거절됨 | P1-3: `options?: { isAdmin?: boolean }` 추가, `AdminMatrixGrid.tsx:311`에서만 `{ isAdmin: true }` 전달 |
| `RSVPModal` (단원 사전투표 단일 진입점) | `src/components/RSVPModal.tsx:17-67` | `src/App.tsx:624` (`HomeActiveScheduleCard.tsx:159` → `HomeCardCarousel.tsx:126` → `HomeTab.tsx:307` → `App.tsx:441,486`, `ProfileTab.tsx:34`) | `onOpenRSVP` → `RSVPModal` → `sheetsService.submitRSVP(vote)` | 단원 화면에서 절대 `isAdmin: true`를 넘기면 안 됨 (`RSVPModal.tsx:47` 클라 검증 + 서버 1시간 마감 검증 이중 방어) | P1-3: 변경 없음 (`isAdmin` 미전달 유지) |
| `SheetsService.updateSchedule` / `batchUpdateSchedules` | `src/services/sheets.ts:1559-1570`, `:1630-1659` | `AdminSchedulesTab.tsx:853`, `CardGroupDeleteModal.tsx:138`, `useScheduleAdmin.ts:102,148,231,277,293,309`, `sheets.ts:1573`, `sheets.test.ts:526` | `(id(s), updates) → Promise<Schedule(\[\])>` | (1) `serializeScheduleForSheet`가 `undefined`를 `''`로 강제 변환<br>(2) `programId`/`locationId`/`description`이 `undefined`이면 `JSON.stringify`에서 키 탈락 → DB가 기존 값 유지 | P1-4/P1-5: `serializeScheduleForSheet`에서 `undefined` 키 미주입 + clearable 텍스트 키(`programId`, `locationId`, `description`)가 `updates`에 `undefined`로 명시되면 `''`로 정규화<br>P2: `serializeScheduleForSheet` 제거 |
| `CardGroupDeleteModal`, `AdminSchedulesTab`, `AdminScheduleListView`, `AdminScheduleForm`, `BatchScheduleEditModal`, `AdminProgramCardForm`, `useScheduleAdmin` | `CardGroupDeleteModal.tsx:138-141`, `AdminSchedulesTab.tsx:853`, `AdminScheduleListView.tsx:549`, `AdminScheduleForm.tsx:279,286-290`, `BatchScheduleEditModal.tsx:81,86`, `AdminProgramCardForm.tsx:106-107`, `useScheduleAdmin.ts:148-155` | `AdminSchedulesTab.tsx` 내부 | UI 입력 → `updates: Partial<Schedule>` | 필드 비우기 및 카드 대상자 동기화(`ALL` 전환 등) 시 `undefined`를 넘겨 서버에서 기존 값/배열이 유지됨 | P1-5: 비우기 의도 시 텍스트는 `''`, 배열(`targetParts`/`targetMemberIds`)은 `[]` 명시 (`useScheduleAdmin.ts:152-153` 포함) |
| `parseRemoteSchedules` | `src/services/sheetsParser.ts:116-181` | `src/services/sheets.ts:2112` | `(rawSchedules) → Schedule[]` | 스냅샷의 `latitude`/`longitude`를 `targetLat`/`targetLon`으로 매핑하지 않아 `undefined`가 됨 | P1-6: `targetLat`/`targetLon` 숫자 정규화(`raw.targetLat ?? raw.latitude`) 추가 |
| `duplicateScheduleSeries` | `src/utils/calendar.ts:196-238` | `src/hooks/useScheduleAdmin.ts:367`, `src/utils/calendar.test.ts:97` | `(allSchedules, targetSeriesId, newStartDate) → Schedule[]` | 원본 `Schedule`의 `targetLat`/`targetLon`이 스냅샷 로드 시 누락돼 복제 일정 좌표 유실 | P1-6: `parseRemoteSchedules` 수정 후 좌표 보존 회귀 테스트 추가 |
| `GasBackend` / `RemoteBackend` | `src/services/backend/gasBackend.ts:3-99`, `src/services/backend/types.ts:36-40` | `src/services/sheets.ts:68,88`, `sheets.test.ts:4,1897,1973,2032,2173`, `auth.test.ts:12,47`, `supabaseRealtime.test.ts:18,326~824` | `kind: 'gas' \| 'supabase'` | 죽은 GAS 경로와 이중 분기·테스트 혼선 유발 | P2: `GasBackend` 삭제, `RemoteBackend.kind`를 `'supabase'`로 단일화(`isActive?(): boolean` 지원) |
| `SheetsService.bindExistingMember` | `src/services/sheets.ts:1243-1279` | `src/components/BindingModal.tsx:97,205`, `src/services/sheets.test.ts:671,754,778` | `(memberId, deviceId, phone, phoneLast4) → Promise<Member>` | `result.boundDeviceId`를 기대하지만 DB가 반환하지 않고, `phone`/`phone_last4`도 DB에 미저장, `'0000'`/`'----'` 거부 | P3-1: DB `fn_bind_existing_member` 수정 |
| `SheetsService.addMember` | `src/services/sheets.ts:1199-1216` | `src/hooks/useAttendanceAdmin.ts:101`, `MemberProfileModal.test.tsx:110`, `sheets.test.ts:32,703` | `(member) → Promise<Member>` | 중복 `(name, phone)` 시 DB가 `existingMemberId` 대신 HTTP 409 unique violation 발생, `status` 무시 | P3-3: DB `fn_register_member__impl` 사전 중복 검사 및 `status` 반영 |
| `SheetsService.updateMember` / `MemberProfileModal` / `AdminAttendanceTab` / `useAttendanceAdmin` | `sheets.ts:1291-1351`, `MemberProfileModal.tsx:20,293-360`, `AdminAttendanceTab.tsx:20,154`, `useAttendanceAdmin.ts:90-96` | `AdminDashboard.tsx:75,338`, `MemberProfileModal.test.tsx:114`, `sheets.test.ts:410,1268,1277`, `sheetsSync.test.ts:236,257,272`, `scheduleCommentsService.test.ts:170` | `(memberId, updates, historyItem?) → Promise<Member>` | 종료일이 있는 기간제 변경 시 생성한 `[자동복귀]` 이력(`MemberProfileModal.tsx:306-320`)이 `onSave(updatedMember, newHistoryItem)`에서 누락되어 DB 미저장 | P3-4: `historyItems?: MemberStatusHistory[]` (또는 `MemberStatusHistory \| MemberStatusHistory[]`) 전달 + DB 배열 지원(단일 `historyItem` 하위 호환) |
| `SheetsService.mergeDuplicateMembers` | `src/services/sheets.ts:1470-1533` | `src/components/MemberMergeModal.tsx:92`, `rpcContract.test.ts:180`, `sheets.test.ts:978,1081` | `(canonicalId, secondaryId) → Promise<{affectedLogsCount, affectedRsvpCount}>` | 로컬 캐시(`:1521-1528`)만 `phone`/`boundDeviceId`를 승계하고 DB는 미승계 → 1.5초 후 증발 | P3-5: DB `fn_merge_members__impl`에서 대표 계정 빈 필드 승계 + 로컬 `phoneLast4` 승계 일관화 |
| `SheetsService.addLocationPreset` / `updateLocationPreset` / `deleteLocationPreset` | `src/services/sheets.ts:1662-1722` | `AdminSettingsTab.tsx:108,131,143`, `AdminDashboard.tsx:173`, `sheets.test.ts:459,463,473,1119,1152` | 장소 추가·수정·삭제 | 로컬만 `isDefault` 단일화·기본 승격·연결 일정 동기화를 수행하고 DB는 미수행 → 1.5초 후 원복 | P3-6: DB `fn_save_location__impl` / `fn_delete_location__impl`에 동일 불변식 구현 |
| `SheetsService.bindMemberDevice` *(죽은 코드)* | `src/services/sheets.ts:1382-1407` | 운영 코드 호출부 **0건** (`src/services/sheets.test.ts:625,631,641,653`만 존재) | `'BIND_DEVICE'` 전송 (Supabase 미매핑) | 호출 시 `지원되지 않는 작업입니다: BIND_DEVICE` | P3-7: 메서드 및 죽은 테스트 제거 (`bindExistingMember`로 일원화) |
| `PieceEditModal` (YouTube 트랙 저장) | `src/components/admin/practice/PieceEditModal.tsx:288,337-346` | `src/components/admin/AdminPracticeTab.tsx` | YouTube 트랙 수정 시 `savePracticeTrack` 호출 | 수정 시에도 `orderIndex: pieceTracks.length`를 보내 순서가 맨 뒤로 밀림 | P3-7: 기존 트랙 `orderIndex` 조회·유지 |
| `SheetsService.savePracticePiece` / `savePracticeTrack` | `src/services/sheets.ts:765-799`, `:818-857` | `src/services/media/uploadSave.ts:32,44,66,104,139`, `PieceEditModal.tsx:284,337`, `sheets.test.ts:2072~2158` | 서버 반환 `id` 읽기 | `:788, :846`이 `(result as { id?: string }).id`만 읽어 `SupabaseBackend`의 `result.data.id`를 못 읽음 | P3-7: `result.data.id` 우선 읽기 헬퍼로 통일 |

### 2-2. DB 테이블·RPC 계약 표 (최신 정의 복사 원본 포함)

| SQL 함수 / 테이블 | 최신 정의 위치 (`파일:행`) | 권한 구조 (`security_hardening` 반영) | 현재 결함 | 수정 대상 마이그레이션 |
|---|---|---|---|---|
| `fn_register_and_bind_member(jsonb)` | `supabase/migrations/20261121000000_security_hardening.sql:495-506` | 공개 RPC (`anon`, `authenticated`) → `__impl` 호출 | 최상위 키만 `- 'role' - 'status' - 'mergedIntoId' - 'adminToken'` 제거 → 중첩 `p_payload->'member'` 안의 권한 필드를 못 막음 | Phase 1 (`20261128000000`) |
| `fn_register_and_bind_member__impl(jsonb)` | `supabase/migrations/20261119000001_rpc_functions.sql:463-514` (`20261121000000_security_hardening.sql:481`에서 rename) | 내부 전용 (`revoke all ... from public, anon, authenticated`) | 최상위 키만 읽어 중첩 `{ member, deviceId }` 시 `name = NULL` HTTP 400. 동일 `id` 재시도 미처리. `v_phone = ''`일 때도 동명이인 충돌. `search_path` 미설정 | Phase 1 (`20261128000000`) |
| `fn_clear_attendance__impl(jsonb)` | `supabase/migrations/20261119000001_rpc_functions.sql:294-319` (`20261121000000_security_hardening.sql:285,308`에서 rename) | 내부 전용 (래퍼 `fn_clear_attendance`가 admin 토큰 검증 후 호출) | `admin_note`에 `'[ATTENDANCE_CLEARED] 관리자 초기화'` 고정 저장 (`p_payload->>'adminNote'` 무시). `search_path` 미설정 | Phase 1 (`20261128000000`) |
| `fn_submit_rsvp(jsonb)` | `supabase/migrations/20261121000000_security_hardening.sql:424-475` | 공개 RPC (`anon`, `authenticated`) | `isAdmin: true`일 때 토큰 만료 시 `ADMIN_AUTH_REQUIRED` 대신 '투표 마감' 반환. 마감 시각 계산이 `':00+09')::timestamptz` 형태(가드 규칙 12 주의) | Phase 1 (`20261128000000`) |
| `fn_update_schedule__body(jsonb)` | `supabase/migrations/20261124020000_fix_update_schedule_arrays.sql:8-56` (권한 회수: `20261124030000:10`, `20261124040000:151`) | 내부 전용 (`fn_update_schedule__impl`, `fn_batch_update_schedules__impl`만 호출) | `location_id`, `description`, `program_id`에 `coalesce(p_payload->>'...', col)` 사용 → `null` 전달 시 비우기 불가(단 `''`는 `coalesce('', col)`=`''`이나 `null`은 기존값 유지). `p_payload ? '...'`로 키 존재 기반 명확화 필요 | Phase 1 (`20261128000000`) |
| `fn_get_initial_snapshot()` | `supabase/migrations/20261127000000_v3_reactions_seen.sql:391-588` | 공개 RPC (`anon`, `authenticated`) | (1) P1-6: `schedules` JSON에 `'latitude'`/`'longitude'`만 있고 `'targetLat'`/`'targetLon'` 없음<br>(2) P3-7: `:423` `to_char(m.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SSOF')`가 timestamp without tz에 `OF`를 써 `+00`으로 9시간 왜곡 | Phase 1 (`20261128000000`) → Phase 3 (`20261128010000`) |
| `fn_bind_existing_member(jsonb)` | `supabase/migrations/20261119000001_rpc_functions.sql:516-553` | 공개 RPC (`anon`, `authenticated`) | `'0000'`/`'----'` 미설정 `phone_last4` 거부, `phone`/`phone_last4` 미저장, 응답에 `boundDeviceId` 누락, `search_path` 미설정 | Phase 3 (`20261128010000`) |
| `fn_add_comment(jsonb)` / `fn_edit_comment(jsonb)` / `fn_delete_comment(jsonb)` | `20261127000000_v3_reactions_seen.sql:319-342` / `:345-385` / `20261119000001_rpc_functions.sql:372-394` | 공개 RPC (`anon`, `authenticated`) | `ON CONFLICT (id) DO NOTHING` 없음(재시도 시 HTTP 409) + `set search_path = public, extensions` 누락 | Phase 3 (`20261128010000`) |
| `fn_register_member__impl(jsonb)` | `supabase/migrations/20261119000001_rpc_functions.sql:555-581` (`20261121000000_security_hardening.sql:286,308`에서 rename) | 내부 전용 (래퍼가 admin 토큰 검증) | 중복 `(trim(name), 정규화 phone)` 미검사(HTTP 409), `status` 하드코딩 `'ACTIVE'`, 동일 `id` 멱등성 미처리, `search_path` 미설정 | Phase 3 (`20261128010000`) |
| `fn_update_member__body(jsonb)` | `supabase/migrations/20261124040000_fix_update_member_history.sql:30-131` | 내부 전용 (`fn_update_member__impl`만 호출) | 단일 `historyItem`만 처리해 기간제 종료일 자동복귀(`historyItems` 2건) 미지원 | Phase 3 (`20261128010000`) |
| `fn_merge_members__impl(jsonb)` | `supabase/migrations/20261124010000_v3_record_guards.sql:18-177` | 내부 전용 (래퍼가 admin 토큰 검증) | 보조 계정의 `phone`/`phone_last4`/`bound_device_id`/`bound_device_at`를 대표 계정에 승계하지 않음 | Phase 3 (`20261128010000`) |
| `fn_save_location__impl(jsonb)` / `fn_delete_location__impl(jsonb)` | `supabase/migrations/20261119000001_rpc_functions.sql:795-826` / `:828-836` (`20261121000000_security_hardening.sql:296-297,308`에서 rename) | 내부 전용 (래퍼가 admin 토큰 검증) | 기본 장소 단일화(`is_default = false` 일괄 해제) 없음, 기본 장소 삭제 시 승격 없음, 장소 수정 시 `schedules`(where `location_id = v_id`) 동기화 없음 | Phase 3 (`20261128010000`) |

> **중요 SQL 규약 (CI 필수 통과 조건):**
> 1. `src/services/backend/rpcContract.test.ts:23`의 정규식이 `as \$\$([\s\S]*?)\$\$;`만 매칭하므로, 새로 정의하는 모든 SQL 함수는 본문 구분자로 반드시 `as $$ ... $$;`를 사용한다.
> 2. `supabase/tests/v3_update_schedule_arrays_check.sql:29-43`이 모든 `public.*__impl` 및 `public.*__body` 함수에 대해 `anon`/`authenticated`의 `EXECUTE` 권한이 없음을 자동 검증하므로, 모든 `__impl`/`__body` 함수 정의 직후 반드시 `revoke all on function <이름>(jsonb) from public, anon, authenticated;`를 명시한다(`db-check.sh:19`의 `alter default privileges` 대응).
> 3. `scripts/ci/guards.sh:70` 규칙 12에 따라 시간대 없는 문자열을 `::timestamptz`로 캐스팅하지 않고 `::timestamp at time zone 'Asia/Seoul'`을 사용한다.

---

## 3. 데이터 형식 확인 (스키마 직접 확인 + 미확인 사항)

### 3-1. 스키마 정의 확인 (`supabase/migrations/20261119000000_schema_and_tables.sql`)

| 테이블.열 | 타입 / 기본값 / 제약 | 정의 위치 | 비고 |
|---|---|---|---|
| `members.name` | `text not null` | `:12` | NULL 입력 시 HTTP 400 (`23502` not_null_violation) |
| `members.phone`, `members.phone_last4` | `text default ''` | `:14-15` | 부분 고유 인덱스 `idx_members_active_name_phone`: `on members (trim(name), regexp_replace(phone, '[^0-9]', '', 'g')) where status in ('ACTIVE', 'INACTIVE') and phone is not null and phone != ''` (`:29-31`) |
| `members.status` | `text default 'ACTIVE'` | `:17` | `'ACTIVE' \| 'INACTIVE' \| 'MERGED' \| 'DELETED'` |
| `members.created_at` | `timestamptz default now()` | `:24` | `at time zone 'Asia/Seoul'` 적용 결과는 `timestamp without time zone`이므로 `to_char(..., 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')`로 포맷해야 함 |
| `attendance_logs.admin_note` | `text default ''` | `:136` | Append-Only 트리거 `trg_attendance_logs_immutable`(`:187-189`)로 UPDATE/DELETE 전면 차단 |
| `schedules.location_id`, `description`, `program_id` | `text default ''` | `:87,93,94` | 빈 값은 `''` 저장 (`null` 대신 `''`로 통일) |
| `schedules.latitude`, `longitude`, `radius_meters` | `double precision`, `double precision`, `integer` | `:88-90` | `schedules` 테이블에는 `address`/`detail_address`/`entrance_note` 열이 **없음** (`resolveScheduleLocationFromPresets`가 `locations` 프리셋에서 동적 조회) |
| `schedules.target_parts`, `target_member_ids` | `text[] default '{}'` | `:101-102` | 빈 배열은 `'{}'::text[]` |
| `schedules.date`, `start_time` | `text not null` | `:83-84` | `YYYY-MM-DD`, `HH:mm` (KST, 시간대 없음) |
| `member_status_history.start_date`, `end_date` | `text not null` (`end_date default '2999-12-31'`) | `:40-41` | `YYYY-MM-DD` 문자열 비교(`>=`, `<`) |
| `schedule_comment_events.id` | `text not null unique` | `:147` | Append-Only 트리거 `trg_schedule_comment_events_immutable`(`:192-194`) 적용 |
| `locations.is_default` | `boolean default false` | `:75` | DB에 단일 기본값 제약 인덱스가 없어 RPC에서 일관성 보장 필수 |

### 3-2. 미확인 사항 (운영 DB 직접 조회 미실행)
- 현재 devbox 환경에서는 운영 Supabase DB에 읽기 전용 접속을 하지 않으므로 다음 표본 값은 **미확인**으로 남긴다:
  1. 운영 `attendance_logs` 중 `admin_note LIKE '%[ATTENDANCE_CLEARED]%'` 건수 → 기존 행이 몇 건이든 수정하지 않고 `attendanceStats.ts` 하위 호환으로 모두 흡수하므로 무관.
  2. 운영 `locations` 중 `is_default = true`인 행이 이미 2개 이상이거나 0개인지 여부 → 리뷰어가 마이그레이션 적용 전후 확인 필요.
  3. 운영 `schedules` 중 `date`/`start_time`이 `YYYY-MM-DD` / `HH:mm` 외의 비정상 포맷을 가진 행 존재 여부 → 기존 `fn_submit_rsvp`와 동일한 문자열 조합에 `::timestamp at time zone 'Asia/Seoul'`을 적용하므로, 비정상 포맷이 발견되면 작업을 멈추고 보고한다.

---

## 4. Phase 1 — 긴급 계약 버그 6건 수정 + 프론트↔DB 계약 테스트 강화 (최우선)

> **목표:** 현재 운영에서 실제 오류(HTTP 400, 1.5초 후 원복, 투표 마감 오거절, 배열/좌표 유실)를 일으키는 6개 RPC 계약을 프론트와 DB 양쪽에서 근본 수정하고, CI 빈 PostgreSQL과 Vitest에서 회귀를 기계적으로 차단한다.
> **새 마이그레이션 파일:** `supabase/migrations/20261128000000_fix_rpc_contracts_phase1.sql`
> **새 DB 검증 파일:** `supabase/tests/contract_regression_check.sql`

### P1-1. 신규 가입 (`REGISTER_AND_BIND_MEMBER` / `fn_register_and_bind_member`)

#### 원인
- `src/services/sheets.ts:1227-1230`은 `{ member: boundMember, deviceId }` 중첩 객체를 전송.
- `SupabaseBackend.formatRpcBody` (`src/services/backend/supabaseBackend.ts:333`)가 이를 변환 없이 `p_payload`로 전송.
- DB `fn_register_and_bind_member__impl` (`20261119000001_rpc_functions.sql:468`)은 `p_payload->>'name'`만 읽어 `NULL`이 되고, `members.name NOT NULL` 위반으로 HTTP 400 반환.
- 보안 래퍼 `fn_register_and_bind_member` (`20261121000000_security_hardening.sql:501-504`)도 최상위 키에서만 `role`/`status`/`mergedIntoId`/`adminToken`을 제거하므로, 중첩 `member` 안의 권한 필드를 차단하지 못함.
- `SupabaseBackend.callAction` (`src/services/backend/supabaseBackend.ts:68-70`)은 HTTP 4xx/5xx 응답 시 응답 JSON(`message`/`details`/`hint`/`code`)을 읽지도 않고 콘솔 로그도 남기지 않음.

#### 할 일
1. **프론트 (`src/services/backend/supabaseBackend.ts`)**:
   - `formatRpcBody`: `action === 'REGISTER_AND_BIND_MEMBER'` 분기 추가. `payload`에 `member` 객체가 있으면 `{ ...memberObj, deviceId: payload.deviceId ?? memberObj.boundDeviceId }`로 평탄화해 전송(이미 평탄 객체면 그대로 통과).
   - `callAction`: `!res.ok` 분기에서 에러 본문 파싱 시 **`typeof res.text === 'function'` 여부를 먼저 검사**(없으면 `typeof res.json === 'function'` 폴백)하고 **내부 `try/catch`**로 감싸 본문 파싱 실패가 기본 오류 반환을 깨뜨리지 않게 방어한다. 파싱된 서버 에러 JSON(`message`, `details`, `hint`, `code`) 또는 원문 텍스트 일부를 `console.error('[Supabase API] RPC HTTP error:', { action, rpcName, status: res.status, errorBody })`로 로깅한 뒤, `{ success: false, message: 'Supabase 통신 오류 (HTTP ' + res.status + ')', code: errorBody?.code, data: errorBody }` 형태로 친절한 오류 정보를 보존 반환한다.
2. **DB (`supabase/migrations/20261128000000_fix_rpc_contracts_phase1.sql`)**:
   - **복사 원본(래퍼):** `supabase/migrations/20261121000000_security_hardening.sql:495-506` (`fn_register_and_bind_member`)
     - 입력이 중첩 `{ member: {...}, deviceId }`이든 평탄 `{ id, name, ... }`이든, **병합 순서를 `(p_payload->'member') || (p_payload - 'member')`로 고정**해 최상위 명시 필드(`deviceId` 등)가 중첩 `member`를 우선 덮어쓰도록 평탄화한다.
     - `v_device_id := coalesce(nullif(p_payload->>'deviceId', ''), nullif(p_payload->'member'->>'boundDeviceId', ''), nullif(p_payload->'member'->>'deviceId', ''))`로 명시 추출한 뒤, **`- 'adminToken' - 'role' - 'status' - 'mergedIntoId'`**를 적용하고 `jsonb_build_object('role', 'MEMBER', 'status', 'ACTIVE', 'deviceId', coalesce(v_device_id, ''))`를 강제 덮어쓰기한다.
   - **복사 원본(구현):** `supabase/migrations/20261119000001_rpc_functions.sql:463-514` (`fn_register_and_bind_member__impl`)
     - `set search_path = public, extensions` 추가.
     - **`v_src` 별도 변수 대신 함수 시작부에서 `p_payload` 자체를 정규화**(`if jsonb_typeof(p_payload->'member') = 'object' then p_payload := (p_payload->'member') || (p_payload - 'member'); end if;`)한 뒤 모든 필드를 `p_payload->>'name'` 등으로 직접 읽는다(`src/services/backend/rpcContract.test.ts:38-42`의 `p_payload->>'키'` 정규식과 100% 호환).
     - `v_name := trim(coalesce(p_payload->>'name', ''))`. 비어 있으면 HTTP 400 예외 대신 `{ success: false, message: '이름을 입력해 주세요.' }` 반환.
     - `phone_last4`와 `joined_at` 빈 문자열 방어: `coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), right(v_phone, 4))`, `coalesce(nullif(trim(p_payload->>'joinedAt'), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD'))`.
     - **동일 `id` 재시도 멱등성:** `if exists (select 1 from members where id = v_new_id) then return jsonb_build_object('success', true, 'message', '단원 가입 및 기기 연동 완료', 'existingMemberId', v_new_id); end if;`
     - **중복 검사 보강:** `v_phone <> ''`일 때만 `(trim(name), regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g'))` 중복 검사 수행(`idx_members_active_name_phone` 조건과 일치).
     - `revoke all on function fn_register_and_bind_member__impl(jsonb) from public, anon, authenticated;`
     - `revoke all on function fn_register_and_bind_member(jsonb) from public; grant execute on function fn_register_and_bind_member(jsonb) to anon, authenticated;`

#### 경계 예시
1. **정상(중첩 입력 + 평탄화):** `sheetsService.registerAndBindMember({ id: 'm_new1', name: '김신규', part: '테너', phone: '010-1234-5678', phoneLast4: '5678', role: 'MEMBER', status: 'ACTIVE', createdAt: '...' }, 'dev_1')` → `SupabaseBackend`가 평탄 JSON 전송, DB `members`에 `name='김신규', role='MEMBER', status='ACTIVE', bound_device_id='dev_1'` 저장, `{ success: true, existingMemberId: 'm_new1' }` 반환.
2. **권한 상승 시도 차단(중첩 `member` 악성 입력):** `fn_register_and_bind_member('{"member":{"id":"m_hack","name":"해커","phone":"010-9999-8888","role":"ADMIN","status":"MERGED","mergedIntoId":"m_other"},"deviceId":"dev_x"}')` → 중첩 내부의 `role`/`status`/`mergedIntoId`가 모두 제거되어 DB에는 `role='MEMBER'`, `status='ACTIVE'`, `merged_into_id IS NULL`로 저장.
3. **동일 `id` 네트워크 재시도(멱등성):** 위 `m_new1`을 동일 `id`로 2회 호출 → 2회차도 unique violation 없이 `{ success: true, existingMemberId: 'm_new1' }` 반환, 행 수 1건 유지.
4. **중복 `(name, phone)` 다른 `id` 가입 시도:** 기존 `m_new1`과 같은 이름+전화번호로 `id: 'm_new2'` 호출 → `{ success: false, existingMemberId: 'm_new1', message: '이미 등록된 단원입니다.' }` 반환, `sheetsService`가 `ExistingMemberConflictError('m_new1')` throw.

---

### P1-2. 관리자 출결 초기화 (`CLEAR_ATTENDANCE` / `fn_clear_attendance`)

#### 원인
- `sheets.ts:1163,1175`는 취소 로그에 `adminNote: '관리자 출결 취소 (초기화)'`를 보내고 로컬에 기록.
- DB `fn_clear_attendance__impl` (`20261119000001_rpc_functions.sql:313`)은 `p_payload->>'adminNote'`를 무시하고 `'[ATTENDANCE_CLEARED] 관리자 초기화'`를 저장.
- `attendanceStats.ts:263-266`은 `log.adminNote?.includes('취소') || log.adminNote === '관리자 출결 취소 (초기화)'`만 취소 로그로 인정 → 1.5초 뒤 스냅샷 재조회 시 DB 로그가 취소로 인식되지 않아 출석/지각으로 둔갑.

#### 할 일
1. **DB (`20261128000000_fix_rpc_contracts_phase1.sql`)**:
   - **복사 원본:** `supabase/migrations/20261119000001_rpc_functions.sql:294-319` (`fn_clear_attendance__impl`)
   - `set search_path = public, extensions` 추가.
   - `admin_note` 값을 `coalesce(nullif(trim(p_payload->>'adminNote'), ''), '관리자 출결 취소 (초기화)')`로 변경.
   - `timestamp`는 `coalesce(nullif(trim(p_payload->>'timestamp'), ''), fn_get_kst_now_string())`로 수용(기존 로컬 취소 타임스탬프와 정합성 개선; 없으면 KST 현재 시각).
   - `revoke all on function fn_clear_attendance__impl(jsonb) from public, anon, authenticated;`
2. **프론트 (`src/services/sheets.ts:1170-1177`, `src/utils/attendanceStats.ts:263-266`)**:
   - `src/services/sheets.ts:1170-1177`: `CLEAR_ATTENDANCE` 페이로드에 `timestamp: cancelTimestamp`를 함께 전송해 로컬 취소 로그 시각과 DB 저장 시각을 일치시킨다.
   - `src/utils/attendanceStats.ts:263-266`: `isCancelledLog` 판정에 `log.adminNote?.includes('[ATTENDANCE_CLEARED]')` 추가:
     ```ts
     const isCancelledLog = Boolean(
       log &&
         (log.adminNote?.includes('취소') ||
           log.adminNote?.includes('[ATTENDANCE_CLEARED]') ||
           log.adminNote === '관리자 출결 취소 (초기화)')
     );
     ```
   - **도메인 불변식 준수:** 기존 DB에 저장된 `'[ATTENDANCE_CLEARED] 관리자 초기화'` 원천 로그는 절대 UPDATE/DELETE하지 않는다.

#### 경계 예시
1. **신규 초기화 저장 + 재계산:** `fn_clear_attendance({ adminToken, scheduleId: 's1', memberId: 'm1', adminNote: '관리자 출결 취소 (초기화)' })` → `attendance_logs`에 `admin_note = '관리자 출결 취소 (초기화)'` 신규 행 추가 → `buildMemberScheduleRecords` 결과 `결석`(지난 일정) / `대기`(예정 일정) / `사유결석`(사유 RSVP 있을 때).
2. **과거 원천 로그 하위 호환:** `attendance_logs` 마지막 행이 `admin_note = '[ATTENDANCE_CLEARED] 관리자 초기화'`(기존 운영 로그)이고 `authMethod = 'MANUAL_BY_ADMIN'` → `buildMemberScheduleRecords`가 `출석`/`지각`이 아닌 취소 상태(`결석`/`대기`/`사유결석`)로 판정.
3. **`adminNote` 생략 시 기본값:** `fn_clear_attendance({ adminToken, scheduleId: 's1', memberId: 'm1' })` → `admin_note = '관리자 출결 취소 (초기화)'` 저장.

---

### P1-3. 관리자 사유결석 (`SUBMIT_RSVP` / `fn_submit_rsvp`)

#### 원인 및 오남용 위험 검토 (중요 설계 결정)
- 현재 `fn_submit_rsvp` (`20261121000000_security_hardening.sql:432,439-441`)는 `v_wants_admin := coalesce((p_payload->>'isAdmin')::boolean, false)`일 때만 `fn_check_admin_token`을 검사해 1시간 마감 예외를 허용한다.
- 호출부 전수 확인 결과 `sheetsService.submitRSVP` 호출부는 딱 2곳이다:
  1. `src/components/AdminMatrixGrid.tsx:311-320` (운영진 출결 매트릭스 사유결석 처리) — 현재 `isAdmin: true`를 넘기지 않음 → 지난 일정/1시간 이내 일정에서 `'연습 시작 1시간 전 투표 마감되었습니다.'` 거절 발생!
  2. `src/components/RSVPModal.tsx:64` (단원 사전 투표 모달; `HomeActiveScheduleCard.tsx:159` 및 `ScheduleDetailSheet` → `App.tsx:441,486,624` 경유) — 단원 투표 경로.
- **오남용 검토:** `SupabaseBackend.withAdminToken` (`supabaseBackend.ts:340-346`)은 운영진 세션 토큰이 브라우저 `sessionStorage`에 남아 있으면 **모든 쓰기 RPC에 `adminToken`을 자동 첨부**한다. 만약 DB `fn_submit_rsvp`가 `isAdmin` 플래그를 무시하고 "`adminToken`만 있으면 무조건 마감 면제"로 바꾼다면, 운영진이 관리자 로그인을 해둔 상태에서 단원 화면(`RSVPModal`)으로 돌아와 마감 지난 일정에 투표할 때(클라 시계 오차나 우회 시) 의도치 않게 마감 제한이 뚫린다.
- **결정:**
  1. **명시적 의도(`isAdmin: true`) 유지:** `SheetsService.submitRSVP(vote: RSVPVote, options?: { isAdmin?: boolean })` 시그니처를 확장하고, **`AdminMatrixGrid.tsx:311`에서만 `{ isAdmin: true }`를 명시적으로 전달**한다. `RSVPModal.tsx:64`는 `{ isAdmin: true }`를 절대 전달하지 않는다.
  2. **DB `fn_submit_rsvp` 보강:**
     - **복사 원본:** `supabase/migrations/20261121000000_security_hardening.sql:424-475`
     - `v_wants_admin := coalesce((p_payload->>'isAdmin')::boolean, false)`.
     - **`v_wants_admin = true`인데 `fn_check_admin_token(p_payload->>'adminToken', 'admin')`가 거짓이면 `return fn_admin_auth_required();`** — 만료된 관리자 세션으로 사유결석 버튼을 눌렀을 때 "투표 마감"이라는 오해의 메시지 대신 세션 만료 코드(`ADMIN_AUTH_REQUIRED`)를 반환해 `SupabaseBackend.callAction:73-76`이 즉시 토큰을 비우고 재로그인 안내를 띄우게 한다.
     - 마감 시각 계산 전 빈 문자열 가드 추가 및 규칙 12 준수 형태로 수정: `if nullif(trim(v_schedule_date), '') is not null and nullif(trim(v_schedule_time), '') is not null then v_cutoff_time := ((trim(v_schedule_date) || ' ' || trim(v_schedule_time) || ':00')::timestamp at time zone 'Asia/Seoul') - interval '1 hour'; ... end if;`.
     - 권한 명시: `revoke all on function fn_submit_rsvp(jsonb) from public; grant execute on function fn_submit_rsvp(jsonb) to anon, authenticated;`.

#### 경계 예시
1. **운영진 사유결석(지난 일정 + 유효 토큰 + `isAdmin: true`):** `AdminMatrixGrid` → `fn_submit_rsvp({ ..., isAdmin: true, adminToken: valid })` → 마감 면제 통과, `rsvp_votes`에 `status='ABSENT'`, `reason='관리자 지정 사유결석'` 저장, `{ success: true }`.
2. **운영진 세션 만료 시(`isAdmin: true` + 무효/빈 토큰):** `fn_submit_rsvp({ ..., isAdmin: true, adminToken: 'expired' })` → `{ success: false, code: 'ADMIN_AUTH_REQUIRED', ... }` 반환 (DB 미변경).
3. **운영진 세션이 남아있는 브라우저에서 단원 화면 투표(`isAdmin` 미전달 + 유효 토큰 + 지난 일정):** `RSVPModal` → `fn_submit_rsvp({ ..., adminToken: valid })` (no `isAdmin`) → 마감 검사 적용 → `{ success: false, message: '연습 시작 1시간 전 투표 마감되었습니다.' }` 거절 (오남용 차단).
4. **단원 정상 투표(마감 2시간 전 + `isAdmin` 미전달 + 토큰 없음):** `fn_submit_rsvp({ scheduleId, memberId, status: 'ATTEND', ... })` → `{ success: true }` 저장.

---

### P1-4. 일정 일괄 수정 배열 덮어쓰기 (`BATCH_UPDATE_SCHEDULES` / `UPDATE_SCHEDULE`)

#### 원인
- `supabaseBackend.ts:270-290` (`UPDATE_SCHEDULE`) 및 `:318-327` (`BATCH_UPDATE_SCHEDULES`)에서 `targetParts` / `targetMemberIds`가 payload에 **없어도** `else if (!Array.isArray(...))` 분기를 타서 무조건 `[]`를 주입한다.
- 결과적으로 `{ isArchived: true }` 같은 부분 일괄 수정 시 `{ id, isArchived: true, targetParts: [], targetMemberIds: [] }`가 전송되고, DB `fn_update_schedule__body` (`20261124020000_fix_update_schedule_arrays.sql:34-49`)가 `p_payload ? 'targetParts'`를 참으로 판단해 기존 `target_parts` / `target_member_ids`를 `'{}'`로 지워버린다.

#### 할 일
1. **`src/services/backend/supabaseBackend.ts:264-332`**:
   - 배열 정규화 헬퍼 `normalizeOptionalStringArrayField(obj, key)` 추출(파일 400줄 이하 유지):
     - `!(key in obj)`이면 아무것도 하지 않음(키 추가 금지).
     - `obj[key] === undefined`이면 `delete obj[key]`(부분 업데이트 시 미지정 취급).
     - `typeof obj[key] === 'string'`이면 `,` 분리·trim·빈 문자열 제거 후 배열로 변환(`''` → `[]`).
     - `obj[key] === null`이면 `[]`로 변환(명시적 비우기).
     - `Array.isArray(obj[key])`이면 그대로 유지.
   - `CREATE_SCHEDULE` / `REGISTER_SCHEDULE`: 신규 생성이므로 키가 없으면 기존처럼 `[]` 기본값 허용.
   - `UPDATE_SCHEDULE`: `normalizeOptionalStringArrayField`를 `targetParts`, `targetMemberIds`에 적용(없는 키에 `[]` 주입 금지).
   - `BATCH_UPDATE_SCHEDULES`: `{ ids, updates }` 경로와 `{ schedules: [...] }` 경로 **모두** 각 항목에 `normalizeOptionalStringArrayField` 적용(없는 키에 `[]` 주입 금지).
2. **Phase 1 `serializeScheduleForSheet` 부작용 방지 (`src/services/sheetsParser.ts:55-65`)**:
   - Phase 2에서 완전히 제거하기 전, Phase 1 단계에서 `serializeScheduleForSheet`가 `schedule.targetParts === undefined` / `schedule.targetMemberIds === undefined`일 때 빈 문자열 `''`를 강제 주입해 DB의 기존 배열을 지우는 부작용이 없도록 조건을 좁힌다(`if (schedule.targetParts !== undefined)`일 때만 직렬화, 미지정 키는 넣지 않음).
3. **기존 테스트 단언 수정 (`src/services/backend/supabaseBackend.test.ts:194-212`)**:
   - 기존 테스트의 `BATCH_UPDATE_SCHEDULES` 단언에 하드코딩된 `targetMemberIds: []` 기대를 제거하고, 누락된 키(`targetMemberIds`)가 페이로드에 주입되지 않음을 검증하도록 갱신한다.

#### 경계 예시
1. **부분 일괄 수정(`{ isArchived: true }`, 배열 키 없음):** `batchUpdateSchedules(['s1'], { isArchived: true })` → RPC body의 `schedules[0]`에 `targetParts`·`targetMemberIds` 키 자체가 존재하지 않음 → DB의 기존 `target_parts = {'소프라노'}`, `target_member_ids = {'m1'}` 그대로 유지.
2. **명시적 배열 비우기(`{ targetAudienceType: 'ALL', targetParts: [], targetMemberIds: [] }`):** RPC body에 `targetParts: []`, `targetMemberIds: []` 포함 → DB `target_parts = '{}'`, `target_member_ids = '{}'`로 갱신.
3. **CSV 문자열 전달(`{ targetParts: '소프라노, 알토' }`):** RPC body에 `targetParts: ['소프라노', '알토']`로 정규화되고 `targetMemberIds` 키는 미포함 → DB `target_parts = {'소프라노','알토'}` 갱신, 기존 `target_member_ids` 유지.

---

### P1-5. 일정 필드 명시적 비우기 (`UPDATE_SCHEDULE` / `BATCH_UPDATE_SCHEDULES`)

#### 원인
- `CardGroupDeleteModal.tsx:140` (`{ programId: undefined }`), `AdminScheduleListView.tsx:549` → `AdminSchedulesTab.tsx:853` (`{ programId: undefined }`), `AdminScheduleForm.tsx:279,286,287,289,290` (`locationId`, `description`, `programId`, `targetParts`, `targetMemberIds`에 `undefined`), `BatchScheduleEditModal.tsx:81,86` (`description`, `targetParts`에 `undefined`), **`AdminProgramCardForm.tsx:106-107` → `useScheduleAdmin.ts:148-155`** (카드 대상자를 `PARTS`/`CUSTOM_MEMBERS`에서 `ALL`로 바꾼 뒤 소속 일정 일괄 동기화 시 `targetParts: undefined`, `targetMemberIds: undefined` 전달)가 비우기 의도를 `undefined`로 표현.
- `JSON.stringify`가 `undefined` 프로퍼티를 삭제해 DB에 키가 전달되지 않으며, DB `fn_update_schedule__body` (`20261124020000_fix_update_schedule_arrays.sql:20,26,27`)도 `coalesce(p_payload->>'...', col)`를 써 `null` 전달 시 기존 값을 유지한다.

#### 할 일
1. **계약 통일:**
   - **키 없음(or `undefined` 미지정):** 기존 DB 값 유지.
   - **키가 `''` 또는 `null`:** DB 컬럼을 `''`(빈 문자열)로 명시적 초기화.
   - **배열 키가 `[]` 또는 `null`:** DB 컬럼을 `'{}'::text[]`로 명시적 초기화.
2. **DB (`20261128000000_fix_rpc_contracts_phase1.sql`)**:
   - **복사 원본:** `supabase/migrations/20261124020000_fix_update_schedule_arrays.sql:8-56` (`fn_update_schedule__body`)
   - 아래 clearable 텍스트 열을 키 존재 분기로 변경:
     ```sql
     location_id = case when p_payload ? 'locationId' then coalesce(p_payload->>'locationId', '') else location_id end,
     check_in_pin = case when p_payload ? 'checkInPin' then coalesce(p_payload->>'checkInPin', '') else check_in_pin end,
     description = case when p_payload ? 'description' then coalesce(p_payload->>'description', '') else description end,
     program_id = case when p_payload ? 'programId' then coalesce(p_payload->>'programId', '') else program_id end,
     series_id = case when p_payload ? 'seriesId' then coalesce(p_payload->>'seriesId', '') else series_id end,
     ```
   - `revoke all on function fn_update_schedule__body(jsonb) from public, anon, authenticated;`
3. **프론트 호출부 + `sheets.ts`**:
   - `src/components/admin/CardGroupDeleteModal.tsx:140`: `{ programId: '' }`
   - `src/components/admin/AdminScheduleListView.tsx:549` & `AdminSchedulesTab.tsx:853`: `onAssignProgramCard(sch.id, val)` / `{ programId: cardId ?? '' }`
   - `src/components/admin/AdminScheduleForm.tsx:279,286-290`: `locationId: foundLoc ? foundLoc.id : ''`, `description: newDesc.trim()`, `programId: selectedProgramCardId || ''`, `targetParts: newTargetAudienceType === 'PARTS' ? newTargetParts : []`, `targetMemberIds: newTargetAudienceType === 'CUSTOM_MEMBERS' ? newTargetMemberIds : []`
   - `src/components/BatchScheduleEditModal.tsx:81,86`: `updates.description = description.trim()`, `updates.targetParts = targetAudienceType === 'PARTS' ? targetParts : []`, `updates.targetMemberIds = []`
   - `src/components/admin/AdminProgramCardForm.tsx:106-107`: `targetParts: cardAudienceType === 'PARTS' ? cardTargetParts : []`, `targetMemberIds: cardAudienceType === 'CUSTOM_MEMBERS' ? cardTargetMemberIds : []`
   - `src/hooks/useScheduleAdmin.ts:148-155`: 소속 일정 일괄 동기화 호출 시 `targetParts: cardData.targetParts ?? []`, `targetMemberIds: cardData.targetMemberIds ?? []`로 명시 전달.
   - `src/services/sheets.ts:1559-1570` (`updateSchedule`) & `:1630-1659` (`batchUpdateSchedules`): 방어적으로 clearable 텍스트 키(`programId`, `locationId`, `description`)가 `'key' in updates && updates[key] === undefined`이면 RPC payload에 `''`로 직렬화(레거시 `{ programId: undefined }` 호출도 누락 방지).

#### 경계 예시
1. **카드 삭제 시 소속 일정 해제:** `CardGroupDeleteModal` → `batchUpdateSchedules(['s1'], { programId: '' })` → DB `schedules.program_id = ''` → 1.5초 후 스냅샷 재조회 시에도 미분류(`''`) 유지.
2. **설명만 비우기(다른 필드 유지):** `fn_update_schedule({ adminToken, id: 's1', description: '' })` → `description = ''`, 기존 `program_id = 'card_1'`·`location_id = 'loc_1'`·`target_parts = {'소프라노'}`는 그대로 유지.
3. **`programId: null` 전달:** `fn_update_schedule({ adminToken, id: 's1', programId: null })` → `p_payload ? 'programId'` 참 → `program_id = ''`로 초기화.
4. **프로그램 카드 대상자 `PARTS → ALL` 변경 후 소속 일정 일괄 동기화:** `AdminProgramCardForm` → `useScheduleAdmin.ts:148-155` → `batchUpdateSchedules(childIds, { targetAudienceType: 'ALL', targetParts: [], targetMemberIds: [] })` → 소속 일정의 기존 `target_parts = {'소프라노'}`가 `'{}'`로 초기화되고 1.5초 후 복원되지 않음.

---

### P1-6. 스냅샷 일정 좌표 키 (`fn_get_initial_snapshot` / `parseRemoteSchedules` / `duplicateScheduleSeries`)

#### 원인
- `fn_get_initial_snapshot` (`20261127000000_v3_reactions_seen.sql:437-438`)는 `'latitude', s.latitude, 'longitude', s.longitude`로 반환.
- 프론트 `Schedule` 타입 (`src/types/rollbook.ts:154-155`)과 `fn_create_schedule` (`20261119000001_rpc_functions.sql:698-699`), `fn_update_schedule__body` (`20261124020000:21-22`)는 모두 `targetLat`/`targetLon` 사용.
- `parseRemoteSchedules` (`src/services/sheetsParser.ts:116-181`)가 `latitude`/`longitude`를 `targetLat`/`targetLon`으로 옮기지 않아 스냅샷 로드 후 커스텀 좌표가 `undefined`가 되고, `duplicateScheduleSeries` (`src/utils/calendar.ts:228`)로 복제할 때도 좌표가 유실됨.

#### 할 일
1. **DB (`20261128000000_fix_rpc_contracts_phase1.sql`)**:
   - **복사 원본:** `supabase/migrations/20261127000000_v3_reactions_seen.sql:391-588` (`fn_get_initial_snapshot`)
   - `schedules` `jsonb_build_object`에 `'targetLat', s.latitude, 'targetLon', s.longitude` 추가(하위 호환을 위해 `'latitude', s.latitude, 'longitude', s.longitude`도 함께 유지).
2. **프론트 (`src/services/sheetsParser.ts:116-181`)**:
   - `parseRemoteSchedules`에서 유한 숫자 파싱 헬퍼(`toOptionalNumber`)로 `targetLat: toOptionalNumber(raw.targetLat ?? raw.latitude)`, `targetLon: toOptionalNumber(raw.targetLon ?? raw.longitude)`, `radiusMeters: toOptionalNumber(raw.radiusMeters)` 매핑(`0` 좌표가 falsy로 떨어지지 않게 `typeof v === 'number' && Number.isFinite(v)` 체크).
3. **`duplicateScheduleSeries` 보존 확인:** `src/utils/calendar.ts:227-236`은 `{ ...item }`으로 모든 필드를 복사하므로 `parseRemoteSchedules` 복구 후 `targetLat`/`targetLon`이 자동 보존됨 → `src/utils/calendar.test.ts`에 스냅샷 파싱 → 시리즈 복제 통합 회귀 테스트 추가.

#### 경계 예시
1. **커스텀 좌표 일정 스냅샷 로드:** DB `schedules(latitude=37.5123, longitude=127.0456)` → `fn_get_initial_snapshot()`에 `targetLat: 37.5123, targetLon: 127.0456, latitude: 37.5123, longitude: 127.0456` 포함 → `parseRemoteSchedules` 결과 `targetLat === 37.5123, targetLon === 127.0456` → `duplicateScheduleSeries` 결과도 동일 좌표 유지.
2. **좌표가 NULL인 레거시 일정:** DB `schedules(latitude=NULL, longitude=NULL)` → `parseRemoteSchedules` 결과 `targetLat === undefined, targetLon === undefined` → `resolveScheduleLocationFromPresets`가 프리셋/기본 좌표로 안전 폴백.
3. **구버전 스냅샷(`latitude`/`longitude`만 존재):** `parseRemoteSchedules([{ ..., latitude: 37.5, longitude: 127.0 }])` → `targetLat === 37.5, targetLon === 127.0`.

---

### P1-7. 프론트↔DB 계약 테스트 강화

1. **`src/services/backend/rpcContract.test.ts` 확장**:
   - `contracts` 배열에 Phase 1 대상 RPC 추가: `fn_register_and_bind_member__impl`, `fn_clear_attendance__impl`, `fn_submit_rsvp`, `fn_update_schedule__body`, `fn_batch_update_schedules__impl`.
   - `SheetsService` + `SupabaseBackend` 실제 요청 JSON 모양 검증 추가:
     - `registerAndBindMember` → `fn_register_and_bind_member` 평탄 JSON (`name`, `phone`, `deviceId` 최상위 존재)
     - `clearAttendanceLog` → `fn_clear_attendance` (`adminNote`에 `'취소'` 포함)
     - `submitRSVP(..., { isAdmin: true })` vs `submitRSVP(...)` → `isAdmin` 여부 정확 검증
     - `batchUpdateSchedules(['s1'], { isArchived: true })` → `targetParts`/`targetMemberIds` 키 미포함 검증
     - `batchUpdateSchedules(['s1'], { programId: '' })` & `updateSchedule('s1', { programId: '' })` → `programId: ''` 전송 검증
2. **`supabase/tests/contract_regression_check.sql` 신설** (`scripts/ci/db-check.sh`가 자동 실행):
   - 모든 테스트를 `begin; ... rollback;` 트랜잭션 안에서 실행.
   - P1-1 ~ P1-6 경계 예시를 프론트가 실제로 보내는 JSONB 모양 그대로 DB 함수에 호출하고, **반환값뿐 아니라 테이블에 저장된 실제 행(column values)**을 단언한다.
   - `__impl` / `__body` 함수 권한 회수 여부 재검증.

### Phase 1 끝에서 끝까지 손계산 예시 (P1-1 + P1-2)
- **시나리오(P1-2):** 일정 `s1` (`2026-10-15`, `19:30~21:30`, 지각 유예 10분, `now = 2026-10-16T00:00:00+09:00`).
  1. 단원 `m1`(정단원)이 `19:25:00`에 QR 출석 → `attendance_logs` seq=1 (`auth_method='QR_WEB_CAM'`, `admin_note=''`).
  2. 운영자가 `AdminMatrixGrid`에서 `초기화` 클릭 → `fn_clear_attendance` → `attendance_logs` seq=2 (`auth_method='MANUAL_BY_ADMIN'`, `admin_note='관리자 출결 취소 (초기화)'`).
  3. 1.5초 후 `fn_get_initial_snapshot()` 조회 → `logs`는 `[seq=1, seq=2]` 순 정렬.
  4. `buildMemberScheduleRecords` → 마지막 로그 `seq=2` 검사 → `isCancelledLog = true` → RSVP 없으므로 지난 일정 규칙 → 최종 상태 `결석` (출석률 분자 0 / 분모 1 = 0%).
  5. 만약 `seq=2`가 과거 운영 로그(`admin_note='[ATTENDANCE_CLEARED] 관리자 초기화'`)여도 동일하게 `isCancelledLog = true` → 최종 상태 `결석`.

### Phase 1 수정/신규 파일 목록 및 커밋 단위
- **커밋 1 (`fix(db): Phase 1 RPC 계약 수정 마이그레이션 및 회귀 검증 SQL`):**
  - `supabase/migrations/20261128000000_fix_rpc_contracts_phase1.sql` *(신규)*
  - `supabase/tests/contract_regression_check.sql` *(신규)*
- **커밋 2 (`fix(sync): Phase 1 프론트↔Supabase 계약 6건 수정 및 계약 테스트 강화`):**
  - `src/services/backend/supabaseBackend.ts`
  - `src/services/backend/supabaseBackend.test.ts`
  - `src/services/backend/rpcContract.test.ts`
  - `src/services/sheets.ts`
  - `src/services/sheetsParser.ts`
  - `src/services/sheetsParser.test.ts`
  - `src/utils/attendanceStats.ts`
  - `src/utils/attendanceStats.test.ts`
  - `src/utils/calendar.test.ts`
  - `src/components/AdminMatrixGrid.tsx`
  - `src/components/admin/CardGroupDeleteModal.tsx`
  - `src/components/admin/AdminSchedulesTab.tsx`
  - `src/components/admin/AdminScheduleListView.tsx`
  - `src/components/admin/AdminScheduleForm.tsx`
  - `src/components/admin/AdminProgramCardForm.tsx`
  - `src/hooks/useScheduleAdmin.ts`
  - `src/components/BatchScheduleEditModal.tsx`
- **완료 조건:** `npm run typecheck && npm run lint && npm test && npm run build`, `./scripts/ci/guards.sh`, 로컬/CI PostgreSQL `./scripts/ci/db-check.sh` 100% 통과.
- **멈출 조건:** 기존 `supabase/tests/*.sql` 중 어느 하나라도 실패하거나, `fn_register_and_bind_member__impl` / `fn_clear_attendance__impl` / `fn_update_schedule__body`가 `anon` 실행 가능으로 잡히면 즉시 중단 후 원인 수정.

---

## 5. Phase 2 — 구글 스프레드시트(GAS) 레거시 제거

> **목표:** Supabase 단일 백엔드 구조로 단순화하고, 죽은 GAS 코드·이중 직렬화·불필요한 시트 UI·오해 소지 문구를 제거하되, 대규모 rename churn과 과거 데이터 호환성 훼손은 철저히 방지한다.
> **DB 마이그레이션:** 없음(기존 `supabase/migrations/` 이력 파일은 절대 수정/삭제하지 않음).

### 5-1. 제거 대상 vs 유지 대상 (명확한 경계)

| 구분 | 대상 (`파일:행`) | 처리 | 근거 |
|---|---|---|---|
| **제거 (파일 삭제)** | `src/services/backend/gasBackend.ts`, `src/services/backend/gasBackend.test.ts`, `google-apps-script.js`, `docs/google_apps_script.js`, `src/services/gasComments.test.ts` | 완전 삭제 | Supabase 단독 운영, GAS 배포 경로 종료 |
| **제거 (코드/분기)** | `src/services/backend/types.ts:37-39` (`'gas'` 유니온, `targetUrl?` 제거; `isActive?(): boolean` 추가) | `'supabase'` 단일화 | 컴파일 타임에 `'gas'` 잔존 분기 0건 보장 |
| **제거 (이중 변환)** | `src/services/sheetsParser.ts:55-65` (`serializeScheduleForSheet`) 및 `src/services/sheets.ts:56,1540,1552,1566,1646-1654` 호출부 | 삭제 후 `Schedule` 객체(배열 그대로) 직접 전달 | CSV 변환 → `SupabaseBackend` 재파싱 이중 변환 제거 |
| **제거 (GAS 분기)** | `src/services/sheets.ts:68,75-89,117,201-205,223-226,236-238,566,621,644,751,990,1006,1014,1742,1803,1813-1815,1821,1833,2073,2533,2601` | `GasBackend` import·기본값·`backend.kind === 'gas'` 분기 전부 제거, `isBackendActive()`는 `this.backend.isActive ? this.backend.isActive() : true` 반환, `MIN_REFRESH_INTERVAL_MS` (`:117`) `5_000` 통일 | 단일 백엔드 흐름 정리 |
| **제거 (UI 분기/버튼)** | `src/components/StudioTab.tsx:38,56,72,177-200` (`backendKind === 'gas'` 분기) | 삭제 (항상 연습실 목록 렌더) | GAS 안내 문구 불필요 |
| **제거 (UI 버튼)** | `src/components/AdminDashboard.tsx:249-258` (`시트 ↗` 외부 링크 버튼) | 삭제 | 운영 데이터 원천이 Supabase로 이관됨 |
| **제거 (설정 카드)** | `src/components/admin/SuperAdminDashboard.tsx:55,152-165,170,1597-1648` (`Google Sheets Webhook URL 설정` 카드·상태·핸들러) | 삭제 (`handleForceCloudSync`는 인자 없이 `sheetsService.fetchRemoteData()` 호출) | GAS exec URL 설정 불필요 |
| **정리 (UI/에러 문구)** | `src/components/BindingModal.tsx:513` (`'구글 시트에 회원 정보를 저장하는 중...'` → `'회원 정보를 저장하는 중...'`), `src/components/QRScannerModal.tsx:208` (`'서버에서 출석 저장을 확인하지 못했습니다.'`), `src/components/MemberMergeModal.tsx:313` (`'구글 시트에'` → `'서버에'`), `src/components/MemberProfileModal.tsx:867` (`'구글 스프레드시트 단원명부 행도'` → `'서버 단원명부 정보도'`), `src/components/admin/CardGroupDeleteModal.tsx:110` (`'구글 시트의 [일정카드] 및 [일정] 탭에서'` → `'서버의 일정카드 및 소속 일정에서'`), `src/hooks/useAttendanceAdmin.ts:98` (`'(변경 이력 시트 기록 완료)'` → `'(변경 이력 기록 완료)'`), `src/services/sheets.ts:409,1062,1063,1211,1415,1752,1763,2167,2577` (`'시트'`/`'구글 시트'`/`'구글 스프레드시트'` → `'서버'`) | 문구 정리 | 사용자 혼선 방지 |
| **정리 (조건 단순화)** | `src/App.tsx:133,145,152,163,346`, `src/components/home/ScheduleComments.tsx:84`, `src/components/home/CommentReactions.tsx:79`, `src/services/seenStateStore.ts:90,179` | `getBackendKind() === 'supabase'`가 항상 참이므로 불필요한 가드 정리(단 `startSupabaseRealtime`은 테스트 환경 안전 가드 유지) | 죽은 분기 제거 |
| **정리 (기본값)** | `src/services/mockData.ts:50` (`INITIAL_CONFIG.sheetsWebAppUrl`) | 빈 문자열 또는 필드 제거 | 더 이상 GAS URL을 기본 주입하지 않음 |
| **유지 (삭제 금지)** | `SheetsService` 클래스명 및 `src/services/sheets.ts` 파일명 | **유지** | 50+ 파일 대규모 import churn 방지 |
| **유지 (삭제 금지)** | `src/components/StudioTab.tsx:229-236` 악보 모음 구글 드라이브 링크 | **유지** | 실제 합창단 악보 폴더 링크(GAS와 무관) |
| **유지 (삭제 금지)** | `supabase/migrations/*.sql` 전체(`20261119000002_migration_function.sql` 포함) | **유지** | 마이그레이션 이력 불변 규칙 |
| **유지 (삭제 금지)** | `src/services/sheetsParser.ts` 과거 데이터 하위 호환 파서(`targetParts` CSV 파싱, `ISO` 시각 파싱, `phoneLast4` 폴백 등) 및 `AppConfig.sheetsWebAppUrl?: string` (`src/types/rollbook.ts:356`) | **유지** | 스키마 하위 호환성(AGENTS.md §1) 및 기존 테스트 픽스처 호환 |

### 5-2. 기존 테스트 전환 전략 (실제 코드 grep 확인 결과 기반)

테스트 파일들이 과거 `GasBackend`와 `sheetsWebAppUrl: ''`를 **오프라인/로컬 모드 스위치** 또는 **GAS fetch 포맷 모킹**으로 사용하던 패턴을 안전하게 전환한다:

1. **테스트 공용 헬퍼 신설 (`src/services/backend/testBackend.ts`, 50줄 이하) 및 안전장치:**
   - `createOfflineBackend(): RemoteBackend` → `{ kind: 'supabase', isActive: () => false, requestSnapshot: async () => { throw new Error('offline'); }, callAction: async () => ({ success: false, message: '오프라인 모드' }) }`.
   - `SheetsService.isBackendActive()` (`src/services/sheets.ts:223-226`): `return this.backend.isActive ? this.backend.isActive() : true;`로 구현해 `SupabaseBackend`는 항상 `true`, `createOfflineBackend()`는 `false`를 반환하도록 확정한다.
   - `createDefaultBackend()` (`src/services/sheets.ts:75-89`):
     - **테스트(`MODE === 'test'`):** 로컬 `.env`의 `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`를 **절대 읽지 않고** 항상 더미 설정(`url: 'https://test.supabase.co'`, `anonKey: 'test-anon-key'`)으로 `SupabaseBackend`를 생성한다(테스트 실행 중 운영 DB 오염 원천 차단).
     - 운영/개발(`!isTest`): `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`(또는 기존 기본값)로 `new SupabaseBackend(...)` 생성.
   - `startSupabaseRealtime()` (`src/services/realtime/supabaseRealtime.ts:571-600`): 명시적 `config` 없이 `MODE === 'test'`에서 호출되면 `null` 반환(컴포넌트 테스트에서 실제 WebSocket 연결 방지; `supabaseRealtime.test.ts:866`은 명시적 `config`를 전달하므로 정상 실행).
2. **테스트별 전환 계획:**
   - `src/services/sheets.test.ts`:
     - `:4` `GasBackend` import 제거.
     - `:19-20` `beforeEach`: `service = new SheetsService(createOfflineBackend())`로 교체(로컬 출결 계산·캐시 테스트가 네트워크 요청 없이 결정론적으로 동작).
     - `:29-33`, `:69-102`, `:665-780`, `:1158-1290`: 원격 저장 확인 테스트는 `new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'test-anon-key' })` 주입 또는 `sendToGoogleSheet` spy 사용.
     - `:104-170`: GAS 포맷(`https://script.google.com/test`, `{ action, data, payload }`, `saveConfigConfirmed` 구 URL 경유 테스트)을 `SupabaseBackend` RPC 포맷(`/rest/v1/rpc/fn_verify_admin_pin`, `{ p_pin }`, `data: { token, tier: 'admin' }`, `SAVE_CONFIG` 2인자 호출)으로 전환하고, GAS 전용 URL 교체 테스트(`:153-170`)는 일반 설정 저장 확인 테스트로 대체.
     - `:363, :387, :910, :1332`: `fetchRemoteData()` 테스트는 `new SupabaseBackend(...)` 인스턴스에서 실행(인자 없는 `fetchRemoteData()` 호출, `offline` 백엔드 대신 활성 백엔드 주입).
     - `:2022-2026`: `RemoteBackend.callAction`에서 `targetUrl` 3번째 인자가 제거되므로 `expect(callActionSpy).toHaveBeenCalledWith('RECORD_ATTENDANCE', expect.objectContaining({ id: 'log_supa_1', checkInPin: '1234' }))` (2인자)로 갱신.
     - `:1896-1904` (fallback PIN 차단), `:1972-1983` (GasBackend active), `:2031-2045` (GAS practice catalog), `:2173` (GAS `getMediaUsage`): GAS 전용 테스트는 삭제하고, fallback PIN 차단 테스트는 `SupabaseBackend` + fetch 실패 조건으로 유지, `:2172-2190`은 Supabase `getMediaUsage` 파싱 테스트만 유지.
   - `src/services/sheetsSync.test.ts`:
     - `:42-70` `installBackend()`를 Supabase RPC 포맷(`POST .../rest/v1/rpc/fn_get_initial_snapshot`, `POST .../rest/v1/rpc/fn_*` + `{ p_payload }`)으로 전환.
     - `:79-80` `service = new SheetsService(new SupabaseBackend({ url: 'https://test.supabase.co', anonKey: 'k' }))`.
     - `:88-100` `MIN_REFRESH_INTERVAL_MS` (`5_000`ms) 통일에 맞춰 `:88` 테스트명 `'refreshRemoteData는 이 기기에서 20초 안에...'` → `'refreshRemoteData는 이 기기에서 MIN_REFRESH_INTERVAL_MS(5초) 안에 다시 요청하지 않고, force는 건너뛰지 않는다'`로 보정.
     - `:211` 오프라인 테스트는 `new SheetsService(createOfflineBackend())`로 전환.
   - `src/services/scheduleCommentsService.test.ts`:
     - `:35-57` `installBackend()`를 Supabase RPC 포맷(`fn_add_comment`, `fn_edit_comment`, `fn_delete_comment`, `fn_get_initial_snapshot`)으로 전환.
     - `:195` 오프라인 테스트는 `new SheetsService(createOfflineBackend())`로 전환.
   - `src/services/realtime/supabaseRealtime.test.ts`:
     - `:18` `GasBackend` import 제거, `:326~824`의 `new SheetsService(new GasBackend(() => ''))` 12곳을 `new SheetsService(createOfflineBackend())`로 일괄 치환.
   - `src/services/auth.test.ts`:
     - `:12,47` `GasBackend` import 및 복원 제거.
     - `:75-105` 관리자 세션 테스트는 `setAdminToken('admin', 'd'.repeat(64))`를 선행 설정해 Supabase 서버 토큰 필수 계약과 일치시킴.
   - `src/components/StudioTab.test.tsx`:
     - `:228` `mockReturnValue('gas')` 테스트 삭제.
   - `src/App.test.tsx`:
     - 기본 백엔드가 `SupabaseBackend`로 바뀌면서 `seenStateStore.syncForMember` / `fetchSeenState` / `startSupabaseRealtime`이 실행될 수 있으므로, `startSupabaseRealtime` 테스트 모드 가드 + `fetch` 미모킹 시 비동기 경고가 나지 않도록 `sheetsService.fetchSeenState` spy 또는 `fetch` mock 정합성 확인.
   - `src/components/MemberProfileModal.test.tsx:105`:
     - `sheetsService.updateConfig({ sheetsWebAppUrl: ... })` 제거(이미 기본 백엔드가 활성 `SupabaseBackend`이며 `sendToGoogleSheet` spy로 네트워크를 차단하므로 불필요).
   - `src/components/home/ScheduleComments.test.tsx`:
     - `:32`의 `fetch` stub이 `SupabaseBackend`에서도 정상 동작하되, `:111-162`의 커스텀 `RemoteBackend` 목 객체(`kind: 'supabase'`)가 새 `RemoteBackend` 인터페이스 시그니처(2인자 `callAction`)와 일치하는지 확인 및 정리.

#### 경계 예시
1. **기본 백엔드 확인:** `new SheetsService().getBackendKind()` → 항상 `'supabase'`, `requiresAdminToken()` → 항상 `true`.
2. **일정 전송 형식(이중 변환 제거):** `sheetsService.updateSchedule('s1', { targetParts: ['소프라노', '알토'] })` → `SupabaseBackend`로 전달되는 `targetParts`가 CSV 문자열이 아닌 `['소프라노', '알토']` 배열 그대로 전달.
3. **구글 드라이브 악보 링크 보존:** `StudioTab` 렌더 시 `https://drive.google.com/drive/u/0/folders/1GNl2Cz9JjzOavmtBiFZXcbuvxFlmdY_U` 링크가 그대로 존재하고, `AdminDashboard`에는 `시트 ↗` 버튼이 존재하지 않음.

### Phase 2 커밋 단위 및 완료 조건
- **커밋 1 (`refactor(backend): GasBackend 및 GAS 스크립트 파일 제거, Supabase 단일 백엔드화`):** 파일 5개 삭제 + `types.ts`, `sheets.ts`, `sheetsParser.ts`, `mockData.ts`, `supabaseRealtime.ts`, `seenStateStore.ts`, `App.tsx` + 테스트 전환.
- **커밋 2 (`refactor(ui): GAS 레거시 UI·시트 버튼·웹훅 설정 카드 및 문구 정리`):** `StudioTab.tsx`, `AdminDashboard.tsx`, `SuperAdminDashboard.tsx`, `BindingModal.tsx`, `QRScannerModal.tsx`, `MemberMergeModal.tsx`, `MemberProfileModal.tsx`, `CardGroupDeleteModal.tsx` 및 UI 테스트.
- **완료 조건:** `grep -rn "GasBackend\|gasBackend\|backendKind === 'gas'\|backend\.kind === 'gas'\|serializeScheduleForSheet" src/` 결과 **0건**, Green Bar + `guards.sh` + 화면 확인(`scripts/dev/capture-screens.mjs` 390×844 `scrollWidth === 390`, `StudioTab` 악보 드라이브 링크 정상·`AdminDashboard` 시트 버튼 제거 확인).
- **멈출 조건:** `src/services/sheets.ts` 파일명/클래스명이나 `supabase/migrations/` 기존 파일 수정이 필요해 보이면 중단 후 재검토.

---

## 6. Phase 3 — 잔여 동기화/데이터 무결성 버그 7건 보완

> **목표:** 화면 낙관적 반영과 DB 영속 상태 사이의 잔여 불일치 7건을 모두 해소해, 1.5초 후 스냅샷 새로고침 시 화면 상태가 100% 일치하도록 보장한다.
> **새 마이그레이션 파일:** `supabase/migrations/20261128010000_fix_rpc_sync_phase3.sql`
> **DB 검증 확장:** `supabase/tests/contract_regression_phase3_check.sql` (신규, `db-check.sh` 자동 실행)

### P3-1. `BIND_EXISTING_MEMBER` (`fn_bind_existing_member`)
- **복사 원본:** `supabase/migrations/20261119000001_rpc_functions.sql:516-553`
- **할 일:**
  1. `set search_path = public, extensions` 추가.
  2. 미설정 `phone_last4` NULL-safe 판별 통일 (`BindingModal.tsx:81`과 동일):
     - `coalesce(trim(v_row.phone_last4), '') in ('', '0000', '----')`이면 미설정으로 간주해 불일치 거절하지 않음.
  3. `phone` / `phone_last4` 영속 저장:
     - `v_stored_phone = ''`이고 입력 `p_payload->>'phone'`이 비어 있지 않으면 `phone` 저장.
     - `coalesce(trim(v_row.phone_last4), '') in ('', '0000', '----')`이고 `v_input_phone <> ''`이면 `phone_last4 := coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), right(v_input_phone, 4))` 저장.
     - 단, `idx_members_active_name_phone` 충돌 방지를 위해 다른 ACTIVE/INACTIVE 회원이 동일 `(trim(name), v_input_phone)`을 이미 갖고 있는 경우 `{ success: false, existingMemberId: v_conflict_id, message: '동일한 이름과 연락처로 등록된 다른 단원이 있습니다.' }`를 반환.
  4. 반환 JSON에 `'boundDeviceId', v_effective_device_id` 포함(`sheets.ts:1264` 호환).
  5. `revoke all on function fn_bind_existing_member(jsonb) from public; grant execute on function fn_bind_existing_member(jsonb) to anon, authenticated;`
- **경계 예시:**
  1. `phone = ''`, `phone_last4 = '0000'`인 단원에 `phone = '010-1234-5678'`, `phoneLast4 = '5678'`, `deviceId = 'dev_1'` 연동 → `{ success: true, boundDeviceId: 'dev_1' }`, DB에 `phone = '010-1234-5678'`, `phone_last4 = '5678'`, `bound_device_id = 'dev_1'` 저장.
  2. 이미 `bound_device_id = 'dev_first'`, `phone_last4 = '5678'`인 단원에 `deviceId = 'dev_second'`, `phone = '010-0000-5678'` 연동 → 성공, 최초 `boundDeviceId = 'dev_first'` 유지 및 응답에 `'boundDeviceId': 'dev_first'` 반환.
  3. `phone_last4 = '5678'`인 단원에 `phone = '010-1234-9999'` 입력 → `{ success: false, message: '전화번호 뒷자리가 일치하지 않습니다.' }`.

### P3-2. `ADD_COMMENT` / `EDIT_COMMENT` / `DELETE_COMMENT` 멱등성 + `search_path`
- **복사 원본:**
  - `fn_add_comment`: `supabase/migrations/20261127000000_v3_reactions_seen.sql:319-342`
  - `fn_edit_comment`: `supabase/migrations/20261127000000_v3_reactions_seen.sql:345-385`
  - `fn_delete_comment`: `supabase/migrations/20261119000001_rpc_functions.sql:372-394`
- **할 일:**
  - 세 함수 모두 `set search_path = public, extensions` 추가.
  - `insert into schedule_comment_events (...) values (...) on conflict (id) do nothing;` 추가(Append-Only 유지, 재시도 시 HTTP 409 대신 `{ success: true }` 반환).
  - `revoke all ... from public; grant execute ... to anon, authenticated;` 명시.
- **경계 예시:**
  1. 동일 `id = 'cmt_evt_1'`로 `fn_add_comment` 2회 연속 호출 → 2회 모두 `{ success: true }`, `schedule_comment_events` 행 수는 1건 유지.
  2. 동일 `id = 'cmt_del_1'`로 `fn_delete_comment` 2회 호출 → 2회 모두 `{ success: true }`, 행 수 1건 유지.

### P3-3. `REGISTER_MEMBER` (`fn_register_member__impl`)
- **복사 원본:** `supabase/migrations/20261119000001_rpc_functions.sql:555-581` (`20261121000000_security_hardening.sql:286,308`에서 rename)
- **할 일:**
  1. `set search_path = public, extensions` 추가.
  2. `v_name := trim(coalesce(p_payload->>'name', ''))` 빈 값 검사.
  3. 동일 `id` 존재 시 멱등 성공 반환(`{ success: true, existingMemberId: v_new_id }`).
  4. `v_phone <> ''`일 때 `members`에서 `trim(name) = v_name and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone and status in ('ACTIVE', 'INACTIVE')` 사전 검사 → 존재하면 HTTP 409 대신 `{ success: false, existingMemberId: v_existing_id, message: '이미 등록된 단원입니다.' }` 반환(`sheets.ts:1207-1209`가 `ExistingMemberConflictError`로 정확히 변환).
  5. `status` 컬럼을 하드코딩 `'ACTIVE'` 대신 `coalesce(nullif(trim(p_payload->>'status'), ''), 'ACTIVE')`로 반영하고, `phone_last4`/`joined_at`도 `coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), right(v_phone, 4))`, `coalesce(nullif(trim(p_payload->>'joinedAt'), ''), to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD'))`로 빈 문자열을 방어한다.
  6. `revoke all on function fn_register_member__impl(jsonb) from public, anon, authenticated;`
- **경계 예시:**
  1. 기존 ACTIVE 단원 `('홍길동', '010-1111-2222')`가 있을 때 운영진이 같은 이름+번호(하이픈 없는 `'01011112222'`)로 등록 → HTTP 409 없이 `{ success: false, existingMemberId: '기존ID', message: '이미 등록된 단원입니다.' }`.
  2. `status: 'INACTIVE'`로 신규 등록 → DB `members.status = 'INACTIVE'` 저장.
  3. 전화번호가 비어 있는 동명이인 2명 등록 → `v_phone = ''`이므로 중복 오차단 없이 모두 등록 가능.

### P3-4. `UPDATE_MEMBER` (`fn_update_member__body` + `MemberProfileModal` + `sheets.ts`)
- **복사 원본:** `supabase/migrations/20261124040000_fix_update_member_history.sql:30-131`
- **할 일:**
  1. **프론트:**
     - `src/components/MemberProfileModal.tsx:20,293-360`: `onSave` 시그니처를 `(updated: Member, historyItem?: MemberStatusHistory, historyItems?: MemberStatusHistory[]) => Promise<void>`로 확장(하위 호환 유지). 기간제 종료일(`targetEnd < '2999-12-31'`)이 있어 `returnItem`(`[자동복귀]`)이 생성된 경우 `onSave(updatedMember, newHistoryItem, [newHistoryItem, returnItem])` 전달.
     - `src/components/admin/AdminAttendanceTab.tsx:20` & `src/hooks/useAttendanceAdmin.ts:90-96`: `historyItems?: MemberStatusHistory[]`를 `sheetsService.updateMember`까지 전달.
     - `src/services/sheets.ts:1291-1351`: `updateMember(memberId, updates, historyItem?, historyItems?)` 확장.
       - `items` 배열 구성(`historyItems?.length ? historyItems : historyItem ? [historyItem] : []`).
       - 로컬 `currentHistory`에도 `items` 전부 순서대로 적용(첫 항목은 기존 오픈 이력 마감 + push, 후속 `[자동복귀]` 항목은 앞선 기간 종료 익일 시작이므로 기존 기간을 훼손하지 않고 push).
       - RPC `UPDATE_MEMBER` payload에 `historyItem: items[0]`, `...(items.length > 0 ? { historyItems: items } : {})` 포함.
  2. **DB (`20261128010000_fix_rpc_sync_phase3.sql`):**
     - `fn_update_member__body`에서 `v_histories jsonb` 배열 결정:
       - `jsonb_typeof(p_payload->'historyItems') = 'array'`이고 길이 > 0이면 `p_payload->'historyItems'` 사용.
       - 아니면 `jsonb_typeof(p_payload->'historyItem') = 'object'`이면 `jsonb_build_array(p_payload->'historyItem')` 사용(기존 호출부 100% 하위 호환).
       - 아니면 `v_new_status is distinct from v_current_status`일 때 기존 방어 로직(단일 항목 배열) 사용.
     - 배열을 `startDate` 오름차순으로 순회하며 기존 마감(`end_date >= v_hist_start`인 다른 행만 마감) + `insert ... on conflict (id) do update` 수행.
     - `revoke all on function fn_update_member__body(jsonb) from public, anon, authenticated;`
- **경계 예시:**
  1. **종료일 있는 휴단(2건 저장):** 기존 `정단원(2026-01-01~2999-12-31)` → `historyItems = [휴단원(2026-12-01~2027-02-28), [자동복귀] 정단원(2027-03-01~2999-12-31)]` → DB `member_status_history`에 (a) 기존 행 `end_date = '2026-11-30'`, (b) 휴단 행 `2026-12-01~2027-02-28`, (c) 자동복귀 행 `2027-03-01~2999-12-31` 3행이 정확히 공존.
  2. **기존 단일 `historyItem` 호출(하위 호환):** `historyItems` 없이 `historyItem`만 전송 → 기존 `update_member_history_check.sql` U1~U5 전부 동일 통과.

### P3-5. `MERGE_MEMBERS` (`fn_merge_members__impl`)
- **복사 원본:** `supabase/migrations/20261124010000_v3_record_guards.sql:18-177`
- **할 일:**
  1. 보조 계정들을 `status = 'MERGED', merged_into_id = v_rep_id`로 **먼저** 업데이트한다(이 시점에 보조 계정이 `idx_members_active_name_phone` 대상에서 제외됨).
  2. 대표 계정의 `phone`, `phone_last4`, `bound_device_id` 중 비어 있는 값(`phone_last4`는 `coalesce(trim(phone_last4), '') in ('', '0000', '----')`)을 `v_dup_ids` 중 비어 있지 않은 첫 보조 계정 값으로 승계한다.
     - **`bound_device_at` 승계 조건:** `bound_device_at`은 대표 계정의 `bound_device_id`가 비어 있어 보조 계정의 `bound_device_id`를 **함께 승계하는 경우에만** 복사한다(`src/services/sheets.ts:1521-1524`와 일치; 대표 계정에 이미 `bound_device_id`가 있으면 `bound_device_at`을 보조 계정 값으로 덮어쓰지 않음).
  3. **유니크 충돌 방어:** 승계할 `v_inherit_phone`이 있을 때, 다른 ACTIVE/INACTIVE 제3의 회원이 동일 `(trim(rep.name), normalized_phone)`을 이미 갖고 있지 않은 경우에만 `phone` 승계(충돌 시 `bound_device_id` 등 나머지 필드만 안전 승계).
  4. `src/services/sheets.ts:1526-1528` 로컬 캐시도 `canonical.phoneLast4`가 비어 있거나 `'0000'`/`'----'`이면 `secondary.phoneLast4` 승계하도록 일치시킴.
  5. `revoke all on function fn_merge_members__impl(jsonb) from public, anon, authenticated;`
- **경계 예시:**
  1. 대표 계정(`phone=''`, `phone_last4='0000'`, `bound_device_id=''`) + 보조 계정(`phone='010-1234-5678'`, `phone_last4='5678'`, `bound_device_id='dev_sec'`, `bound_device_at='2026-11-01 10:00:00'`) 병합 → 보조 계정은 `MERGED`, 대표 계정에 `phone`, `phone_last4`, `bound_device_id`, `bound_device_at` 4개 필드 모두 승계 저장.
  2. 대표 계정이 이미 `phone='010-9999-0000'`, `bound_device_id='dev_rep'`, `bound_device_at=''` 보유 → 보조 계정 값으로 `phone`/`bound_device_id`/`bound_device_at`을 덮어쓰지 않고 대표 값 보존.

### P3-6. `SAVE_LOCATION` / `DELETE_LOCATION`
- **복사 원본:**
  - `fn_save_location__impl`: `supabase/migrations/20261119000001_rpc_functions.sql:795-826`
  - `fn_delete_location__impl`: `supabase/migrations/20261119000001_rpc_functions.sql:828-836`
- **할 일:**
  1. `fn_save_location__impl`:
     - `set search_path = public, extensions` 추가.
     - `v_is_default := coalesce((p_payload->>'isDefault')::boolean, false)`.
     - `if v_is_default then update locations set is_default = false where id <> v_id and is_default = true; end if;`
     - `insert into locations ... on conflict (id) do update ...`
     - 연결 일정 동기화(`schedules`에 실제 존재하는 열만 갱신):
       ```sql
       update schedules
          set location_name = v_name,
              latitude = v_lat,
              longitude = v_lon,
              radius_meters = v_radius,
              updated_at = now()
        where location_id = v_id;
       ```
     - `revoke all on function fn_save_location__impl(jsonb) from public, anon, authenticated;`
  2. `fn_delete_location__impl`:
     - `set search_path = public, extensions` 추가.
     - 삭제 대상의 `is_default` 조회 후 `delete from locations where id = v_id;`
     - 삭제 대상이 기본 장소였고 남은 기본 장소가 없으면, `order by name asc, id asc limit 1`로 첫 번째 남은 장소를 `is_default = true`로 승격.
     - `revoke all on function fn_delete_location__impl(jsonb) from public, anon, authenticated;`
- **경계 예시:**
  1. 기존 기본 장소 `loc_a(is_default=true)`가 있을 때 `loc_b(isDefault=true)` 저장 → DB에서 `loc_a.is_default = false`, `loc_b.is_default = true` (기본 장소 정확히 1개).
  2. `loc_b` 수정(`name='새 연습실'`, `latitude=37.6`, `longitude=127.1`, `radiusMeters=150`) → `location_id = 'loc_b'`인 일정의 `location_name`, `latitude`, `longitude`, `radius_meters` 일괄 갱신, 다른 `location_id` 일정은 불변.
  3. 기본 장소 `loc_b` 삭제 → 남은 장소 중 이름순 첫 번째 `loc_a`가 자동으로 `is_default = true` 승격. 남은 장소가 0개이면 오류 없이 완료.

### P3-7. 죽은 코드 `BIND_DEVICE` 정리 + `createdAt` `+09:00` + YouTube `orderIndex` + `result.data.id` 통일
1. **죽은 코드 `BIND_DEVICE` 제거:**
   - `src/services/sheets.ts:1382-1407` (`bindMemberDevice`) 삭제.
   - `src/services/sheets.test.ts:625-659` 죽은 `bindMemberDevice` 테스트 정리(이미 `:671, :754, :778`에서 `bindExistingMember` 테스트 존재).
2. **`fn_get_initial_snapshot` `members.createdAt` `+09:00` 오프셋 수정:**
   - **복사 원본:** Phase 1이 작성한 `supabase/migrations/20261128000000_fix_rpc_contracts_phase1.sql`의 `fn_get_initial_snapshot` 전체
   - `set search_path = public, extensions` 추가.
   - `members` `createdAt` 라인 변경:
     ```sql
     'createdAt', to_char(m.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
     ```
   - `revoke all on function fn_get_initial_snapshot() from public; grant execute on function fn_get_initial_snapshot() to anon, authenticated;`
3. **`PieceEditModal.tsx` YouTube 트랙 수정 시 `orderIndex` 유지:**
   - `src/components/admin/practice/PieceEditModal.tsx:337-345`:
     - 수정 대상(`youtubeModal.id` 존재)이면 `(catalog.tracks || []).find((t) => t.id === youtubeModal.id)?.orderIndex ?? pieceTracks.length` 사용, 신규 추가면 `pieceTracks.length` 사용.
4. **`SAVE_PRACTICE_PIECE` / `SAVE_PRACTICE_TRACK` `result.data.id` 읽기 통일:**
   - `src/services/sheets.ts:788, 846`:
     - `extractReturnedId(result, fallbackId)` 헬퍼로 `result.data` 객체 내부의 `id` 문자열을 최우선 읽고, 없으면 최상위 `id`, 없으면 `fallbackId` 사용.

- **경계 예시 (P3-7):**
  1. `members.created_at = '2026-11-20 00:00:00+00'` → `fn_get_initial_snapshot()`의 `createdAt`은 `'2026-11-20T09:00:00+09:00'` (`+00` 아님!).
  2. YouTube 트랙이 `[track0(orderIndex=0), yt1(orderIndex=1), track2(orderIndex=2)]` 중 `yt1` 제목 수정 → `savePracticeTrack` 호출 인자 `orderIndex === 1` (`3` 아님!).
  3. `fn_save_practice_piece`가 `{ success: true, id: 'piece_server_123' }` 반환 → `SupabaseBackend`는 `{ success: true, data: { success: true, id: 'piece_server_123' } }` 반환 → `sheetsService.savePracticePiece` 반환값 `id === 'piece_server_123'`.

### Phase 3 끝에서 끝까지 손계산 예시 (P3-4 기간제 휴단 + 자동복귀)
- 단원 `m1`: 기존 `member_status = '정단원'`, 기존 이력 `h0: 정단원 (2026-01-01 ~ 2999-12-31)`.
- 운영자가 `MemberProfileModal`에서 `휴단원`, 기간 `2026-12-01 ~ 2027-02-28` 저장:
  1. `MemberProfileModal`이 `h1(휴단원, 2026-12-01~2027-02-28)`과 `h2([자동복귀] 정단원, 2027-03-01~2999-12-31)` 생성 → `onSave(updated, h1, [h1, h2])`.
  2. `sheetsService.updateMember` → 로컬 및 `UPDATE_MEMBER` RPC에 `historyItem: h1, historyItems: [h1, h2]` 전송.
  3. DB `fn_update_member__body`:
     - 1회차(`h1`, start=`2026-12-01`): `h0.end_date ('2999-12-31') >= '2026-12-01'` → `h0.end_date = '2026-11-30'`. `h1` insert.
     - 2회차(`h2`, start=`2027-03-01`): `h0.end_date ('2026-11-30') < '2027-03-01'` (미변경), `h1.end_date ('2027-02-28') < '2027-03-01'` (미변경). `h2` insert.
  4. 1.5초 후 스냅샷 재조회 → `m1.statusHistory` = `[h0(01-01~11-30 정단원), h1(12-01~02-28 휴단원), h2(03-01~2999-12-31 정단원)]`.
  5. 출결 계산(`buildMemberScheduleRecords`): `2026-11-26` 일정은 의무(`정단원`), `2027-01-14` 일정은 면제(`휴단원`→`미참`), `2027-03-04` 일정은 다시 의무(`정단원`).

### Phase 3 커밋 단위 및 완료 조건
- **커밋 1 (`fix(db): Phase 3 동기화·무결성 RPC 6종 보완 및 회귀 검증 SQL`):**
  - `supabase/migrations/20261128010000_fix_rpc_sync_phase3.sql` *(신규)*
  - `supabase/tests/contract_regression_phase3_check.sql` *(신규)*
- **커밋 2 (`fix(sync): Phase 3 프론트 기간제 자동복귀·YouTube 순서·ID 파싱·죽은 코드 정리`):**
  - `src/components/MemberProfileModal.tsx`
  - `src/components/MemberProfileModal.test.tsx`
  - `src/components/admin/AdminAttendanceTab.tsx`
  - `src/hooks/useAttendanceAdmin.ts`
  - `src/components/admin/practice/PieceEditModal.tsx`
  - `src/components/admin/practice/PieceEditModal.test.tsx`
  - `src/services/sheets.ts`
  - `src/services/sheets.test.ts`
  - `src/services/backend/rpcContract.test.ts`
- **완료 조건:** Green Bar(`typecheck`, `lint`, `test`, `build`) + `./scripts/ci/guards.sh` + `./scripts/ci/db-check.sh` 100% 통과.
- **멈출 조건:** 기존 `supabase/tests/update_member_history_check.sql`, `v3_member_merge_check.sql`, `security_hardening_check.sql`, `v3_update_schedule_arrays_check.sql` 중 하나라도 실패하면 즉시 중단.

---

## 7. 전체 실행 순서 · 운영 배포 순서 · 점검표

### 7-1. 단계별 실행 및 배포 순서
1. **Phase 1 개발 → 검증 → 커밋** (운영 장애 6건 최우선 해결).
   - **배포 순서 주의:** 리뷰어가 `20261128000000_fix_rpc_contracts_phase1.sql`을 운영 DB에 **먼저** 적용한 뒤 앱을 배포해도 하위 호환(중첩/평탄 모두 수용, `latitude`+`targetLat` 병행 반환)되므로 무중단 전환 가능.
2. **Phase 2 개발 → 검증 → 커밋** (GAS 레거시 제거, 순수 프론트/테스트 정리).
3. **Phase 3 개발 → 검증 → 커밋** (잔여 동기화/무결성 7건 보완).
   - **배포 순서 주의:** 리뷰어가 `20261128010000_fix_rpc_sync_phase3.sql`을 운영 DB에 **먼저** 적용(기존 `historyItem` 단일 호출 하위 호환 유지)한 뒤 앱 배포.

### 7-2. 명세 작성 점검표 (`docs/agent/SPEC_WRITING.md` & `.claude/skills/spec-writer/SKILL.md`)
- [x] 지목한 모든 기존 함수·컴포넌트·테이블·열·RPC에 정확한 `파일:행`이 있고, 이번 세션에서 직접 열어 확인했다.
- [x] 호출부 전체를 `grep`으로 확인해 §2 계약 표에 기록했다.
- [x] 변환·비교하는 모든 스키마 열의 타입·기본값·제약을 확인했고, 운영 DB 직접 조회 미실행 항목은 §3-2에 "미확인"으로 명시했다.
- [x] 수정하는 모든 SQL 함수의 최신 복사 원본(`파일:행`)과 `__impl`/`__body` 권한 회수(`revoke all`) 및 `as $$` 규약을 명시했다.
- [x] 규칙마다 경계 예시 2개 이상(`입력 → 기대 결과`)을 작성했다.
- [x] 원천 → 화면 경로를 끝에서 끝까지 손계산했다(Phase 1 P1-2, Phase 3 P3-4).
- [x] 출결 판정은 기존 단일 엔진(`buildMemberScheduleRecords`)을 유지하고, 중복 판정을 새로 만들지 않았다.
- [x] Phase별 커밋 단위, 완료 조건(Green Bar + `guards.sh` + `db-check.sh`), 멈출 조건을 명시했다.
- [x] `spec-auditor` 독립 검토 완료 및 11건(치명 3 · 높음 5 · 중간 2 · 낮음 1) 전부 반영했다.
