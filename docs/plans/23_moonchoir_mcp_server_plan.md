# 23. Moonchoir MCP 서버 (`moonchoir-mcp`) 개발 계획서 및 구현 지시서

> 작성: 기획/디자인 에이전트, 2026-11-24. 기준 코드: `origin/main` @ 최신 커밋.
> 관련 문서: [AGENTS.md](../../AGENTS.md) · [명세 작성 절차](../agent/SPEC_WRITING.md) · [반복 실수 금지](../../.agents/rules/recurring-mistakes.md) · [18. 데이터 무결성 검토](18_v3_data_integrity_review.md)
> 시작 전 확인: `.agents/rules/recurring-mistakes.md` 17개 항목을 먼저 읽고, `/spec-check`로 §2 기존 코드 계약 표를 실제 코드에 대 본다. 어긋나면 구현을 시작하지 말고 보고한다.

---

## 0. Claude 개발 에이전트 및 스킬 활용 지시문 (필수 준수)

Visual Studio / Claude Code에서 본 계획서를 실행할 때는 혼자 직접 코드를 다 짜지 말고, 아래 **저장소 내장 스킬·워크플로 및 개발팀 서브에이전트(Dev-Team)**를 단계별로 총동원하여 진행할 것.

### 0-1. 단계별 필수 실행 스킬 & 에이전트 파이프라인

| 순서 | 단계 | 사용할 스킬 / 워크플로 | 호출할 에이전트 | 수행 내용 및 통과 기준 |
|---|---|---|---|---|
| **Step 1** | **명세-코드 대조** | `/spec-check` ([`.agents/workflows/spec-check.md`](../../.agents/workflows/spec-check.md)) | `spec-auditor` ([`.claude/agents/spec-auditor.md`](../../.claude/agents/spec-auditor.md)) · `code-explorer` | §2 기존 코드 계약 표의 함수·RPC·열 이름이 현재 브랜치와 100% 일치하는지 독립 검증. 어긋나면 즉시 중단 후 보고 |
| **Step 2** | **스펙 잠금** | `spec-lock` | `dev-lead` | 티켓별(MCP-1 ~ MCP-3) WHEN/THEN 수용 기준, 불변식(개인정보 격리·R2 고아 객체 방지), Do-Not-Touch(`package.json` 무수정, 기존 `src/` 앱 코드 훼손 금지) 잠금 |
| **Step 3** | **TDD 구현 루프** | `build-loop` | `builder` | 티켓 순서(MCP-1 → MCP-2 → MCP-3)대로 **실패하는 단위 테스트(Red) 먼저 작성 → 최소 구현(Green) → 리팩터링(Refactor)**. 모든 새 파일은 400줄 이하 유지 |
| **Step 4** | **데이터 무결성 검토** | `data-integrity-review` ([`.claude/skills/data-integrity-review/SKILL.md`](../../.claude/skills/data-integrity-review/SKILL.md)) | `critic` | ① `fn_save_practice_piece` 기존 필드 보존 여부(R1), ② `fn_set_performance_pieces` 기존 연결 곡 보존 여부(R2), ③ DB 실패 시 R2 즉시 롤백(`DELETE /object/{key}`) 여부, ④ 단원 개인정보(`members`, `logs`, `rsvpVotes`) 완전 배제 여부 점검 |
| **Step 5** | **적대적 코드 리뷰** | `review-gate` | `critic` | 독립 리뷰어 `critic` 서브에이전트 호출하여 100점 만점 루브릭 채점 (**80점 이상 PASS 필수**, P0/P1 결함 0건, `: any` / `as any` / 빈 `catch` 0건) |
| **Step 6** | **보고 전 최종 검증** | `/report-ready` ([`.agents/workflows/report-ready.md`](../../.agents/workflows/report-ready.md)) | `dev-lead` | `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`, `BASE_REF=origin/main ./scripts/ci/guards.sh` 실제 실행 출력 확인 후 PR 생성 및 `gh pr view` 실측 결과 첨부 |

### 0-2. 절대 금지 사항 (Do Not Touch & Guardrails)
1. **무단 패키지 설치 금지**: `package.json` 및 `package-lock.json`을 수정하거나 승인되지 않은 `npm install`을 실행하지 않는다([AGENTS.md §2](../../AGENTS.md)). MCP JSON-RPC 2.0 `stdio` 통신은 Node.js 표준 내장 모듈(`node:readline`, `node:fs`, `node:path`)로 구현하고, 음원 메타데이터/압축은 이미 설치된 `mediabunny`와 기존 `src/services/media/audioCompress.ts`를 재사용한다.
2. **운영 DB 직접 실행 및 배포 금지**: 운영 DB에 SQL을 실행하거나 `npm run deploy`, PR 임의 머지를 수행하지 않는다.
3. **오류 은폐 금지**: `: any`, `as any`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `oxlint-disable`, 빈 `catch {}`, `it.skip` / `it.only`를 절대 넣지 않는다(`scripts/ci/guards.sh`가 차단함).

---

## 1. 목적 및 데이터 경로

- **한 줄 요약**: LLM 대화창(Claude, Antigravity 등)에서 자연어와 파일 경로 또는 공유 링크(Google Drive·HTTPS URL)만으로 문콰이어 일정, 공연, 연습곡, 유튜브 참고영상, 음원(자동 64kbps `.m4a` 압축)·악보(PDF)를 안전하게 조회·등록·수정하는 표준 `stdio` MCP 서버를 구축한다.
- **개인정보 격리 불변식**: 단원 명단(`members`), 연락처(`phone`), 기기 식별자(`bound_device_id`), 출석 원천 로그(`attendance_logs`), 투표(`rsvp_votes`)는 MCP 도구 스키마와 응답에서 **원천 제외**한다 (`fn_get_initial_snapshot` 호출 시에도 `schedules`, `locations`, `programCards`, `config`만 추출하고 `members`/`logs`/`rsvpVotes`는 즉시 폐기).
- **원천 → 화면 경로**:
  1. **일정**: `MCP save_schedule` → Supabase RPC `fn_create_schedule` / `fn_update_schedule` → `schedules` 테이블 → `fn_get_initial_snapshot` → `buildHomeCards`(`src/utils/homeCards.ts:50`) → 홈 달력·일정 카드·다가오는 일정
  2. **곡·공연·유튜브**: `MCP save_practice_piece / add_youtube_track` → Supabase RPC `fn_save_practice_piece` / `fn_save_practice_track` / `fn_set_performance_pieces` → `practice_pieces` / `practice_tracks` / `practice_performance_pieces` → `fn_get_practice_catalog` → `StudioTab`(`src/components/StudioTab.tsx:33`)
  3. **음원·악보 파일 업로드**: `MCP upload_practice_media(filePath | url)` → 로컬 읽기 또는 URL 다운로드(Magic Bytes 검증으로 비공개 HTML 차단) → `validateAudioFile` / `compressAudio`(`src/services/media/audioCompress.ts:67, 117`, 64kbps AAC `.m4a` + `durationSeconds` 추출) → Cloudflare Worker `POST /upload?kind=audio|score`(`workers/media/index.js:96`, R2 저장) → `fn_save_practice_track` 또는 `fn_save_practice_piece` (실패 시 `DELETE /object/{key}` 롤백, 교체 시 이전 키 삭제) → 연습실 곡 상세(`PieceDetail`)

---

## 2. 기존 코드 계약 표 (이번 세션에서 직접 확인)

| 이름 | 정의 위치 (`파일:행`) | 받는 것 / 돌려주는 것 | 빠뜨리면 생기는 일 | 재사용 / 주의사항 |
|---|---|---|---|---|
| `fn_verify_admin_pin` | `supabase/migrations/20261121000000_security_hardening.sql:139` | `{ p_pin: string }` → `{ success, token, expiresAt }` | 관리자 쓰기 RPC 전체가 `ADMIN_AUTH_REQUIRED`로 거절됨 | MCP 시작 또는 토큰 만료 시 환경변수 `MOONCHOIR_ADMIN_PIN`(또는 `MOONCHOIR_ADMIN_TOKEN`)으로 세션 토큰 발급 |
| `fn_get_initial_snapshot` | `supabase/migrations/20261119000001_rpc_functions.sql:18` | `{}` → `{ success, data: { schedules, locations, programCards, config, ... } }` | `mediaPublicBaseUrl`, `locationPresets`, `practiceTrackKinds` 기본값을 알 수 없음 | 응답에서 `members`, `logs`, `rsvpVotes`는 MCP 메모리/출력에서 즉시 제거 |
| `fn_create_schedule` | `supabase/migrations/20261119000001_rpc_functions.sql:680` | `{ p_payload: { adminToken, id, title, date, startTime, endTime, locationName, locationId?, targetLat?, targetLon?, radiusMeters?, category, checkInPin?, description?, programId?, targetAudienceType, targetParts: string[], targetMemberIds: string[], visibility } }` | `id` 누락 시 PK NULL 오류, `targetParts`가 배열이 아니면 `jsonb_array_elements_text` scalar 오류 발생 | `id`는 `'sch_' + Date.now()` 형식 생성, `targetParts`는 반드시 `string[]` 배열로 전달 |
| `fn_update_schedule` | `supabase/migrations/20261124020000_fix_update_schedule_arrays.sql:59` | `{ p_payload: { adminToken, id, ...변경필드 } }` | `id`가 없으면 아무 행도 수정되지 않음 | 부분 수정 시 `coalesce`로 기존 열 보존됨. `targetParts`는 `string[]` 배열로 전달 |
| `fn_delete_schedule` | `supabase/migrations/20261124010000_v3_record_guards.sql:248` | `{ p_payload: { adminToken, id } }` | 출석·투표·댓글 기록이 있는 일정은 삭제가 거절됨(`HAS_RECORDS`) | 기록이 있는 일정은 삭제 대신 `fn_update_schedule`로 `isCancelled: true` 또는 `isArchived: true` 안내 |
| `fn_get_practice_catalog` | `supabase/migrations/20261123010000_v3_performances.sql:240` | `{ p_include_archived: boolean, p_token: string \| null }` → `{ success, data: { pieces, tracks, programPieces, performances, performancePieces } }` | 기존 곡/트랙/악보의 `scoreStorageKey`, `orderIndex`를 모르면 덮어쓸 때 기존 값이 유실됨 | 곡/트랙 수정 및 업로드 전 반드시 최신 카탈로그를 먼저 조회 |
| `fn_save_practice_piece` | `supabase/migrations/20261123000000_v3_media.sql:79` | `{ p_payload: { adminToken, id?, title, composer?, arranger?, scoreUrl?, scoreStorageKey?, scoreSizeBytes?, notes? } }` → `{ success, id }` | `on conflict (id) do update`가 **모든 열을 `excluded`로 덮어씀**(`:126-134`). 기존 곡에 악보만 추가할 때 `composer`·`arranger`·`notes`를 안 보내면 빈 문자열로 덮어써짐! | `src/services/media/uploadSave.ts:32-36`과 동일하게 반드시 기존 `piece` 객체를 펼친(`...existing`) 뒤 바꿀 필드만 덮어써서 호출 |
| `fn_save_practice_track` | `supabase/migrations/20261123000000_v3_media.sql:147` | `{ p_payload: { adminToken, id?, pieceId, label, kind, source: 'r2' \| 'youtube', url?, storageKey?, mimeType?, durationSeconds?, sizeBytes?, orderIndex } }` → `{ success, id }` | `pieceId`가 `practice_pieces`에 없으면 실패. `durationSeconds`가 숫자가 아니면 실패 | 새 트랙 추가 시 `orderIndex`는 해당 곡 활성 트랙의 `max(orderIndex) + 1`(`src/services/media/uploadSave.ts:57-64`)로 계산 |
| `fn_save_performance` | `supabase/migrations/20261123010000_v3_performances.sql:60` | `{ p_payload: { adminToken, id?, title, performanceDate?: 'YYYY-MM-DD', venue? } }` → `{ success, id }` | `performanceDate`가 `YYYY-MM-DD` 형식이 아니면 거절됨 | 공연 생성/수정 시 사용 |
| `fn_set_performance_pieces` | `supabase/migrations/20261123010000_v3_performances.sql:161` | `{ p_payload: { adminToken, performanceId, pieceIds: string[] } }` | 전달된 `pieceIds`에 없는 기존 연결 곡은 **보관(`archived_at = now()`) 처리됨**(`:220-224`) | 공연에 곡 1개를 추가할 때는 반드시 기존 활성 `pieceIds` 배열 끝에 새 `pieceId`를 붙여서(`[...currentList, pieceId]`, `uploadSave.ts:113-119`) 호출 |
| `isValidYoutubeUrl` / `getYoutubeVideoId` | `src/utils/youtubeUrl.ts:17, 50` | `rawUrl: string` → `boolean` / `string \| null` | 허용되지 않은 도메인이나 `http://` 링크가 들어감 | 새로 정규식을 만들지 않고 `isValidYoutubeUrl`과 `getYoutubeVideoId`를 그대로 `import`해 재사용 |
| `validateAudioFile` / `compressAudio` | `src/services/media/audioCompress.ts:67, 117` | `file: File \| Blob` → `AudioValidationResult` / `Promise<CompressionResult>` | 30MB 초과 또는 `.wav`/`.flac`이 비압축 상태로 Worker에 전송되면 `413`/`415`로 거절됨 | `validateAudioFile`과 `prepareUploadBatch`(`src/services/media/uploadBatch.ts:33`) 직접 재사용. 압축(`compressAudio`)은 WebCodecs가 있는 헤드리스 Chromium 컨텍스트에서 동일 함수를 실행하거나, 이미 30MB 이하 `.m4a`/`.mp3`/`.aac`일 때 `mediabunny` `Input.computeDuration()`으로 길이 추출 |
| `Worker POST /upload` & `DELETE /object/{key}` | `workers/media/index.js:96, 141` | Header: `X-Admin-Token`, `Content-Type`, `Content-Length` → `201 { key, size }` / `204` | `Content-Length` 누락 시 `411`, 허용 MIME 외 `415`, DB 저장 실패 후 `DELETE` 미호출 시 R2 고아 파일 발생 | Node.js `fetch`로 호출하고, `src/services/media/uploadQueue.ts:257-274`와 동일하게 DB 저장 실패 시 새 키 즉시 `DELETE`, 교체 성공 시 이전 키 `DELETE` |

---

## 3. 데이터 형식 및 제약 사전

| 대상 | 실제 형식 / 제약 | 확인 근거 (`파일:행`) |
|---|---|---|
| `schedules.date` | `text`, `'YYYY-MM-DD'` (KST 달력 날짜, 시간대 없음) | `supabase/migrations/20261119000000_schema_and_tables.sql:83` |
| `schedules.start_time` / `end_time` | `text`, `'HH:mm'` (24시간제 KST, 예: `'18:00'`, `'21:00'`) | `supabase/migrations/20261119000000_schema_and_tables.sql:84-85` |
| `schedules.target_parts` | `text[]`, RPC 페이로드에서는 JSON 배열 `["소프라노", "알토"]` | `src/services/backend/supabaseBackend.ts:264-273` |
| `performances.performance_date` | `text`, `''` 또는 `'YYYY-MM-DD'` (`^\d{4}-\d{2}-\d{2}$` 정규식 검사) | `supabase/migrations/20261123010000_v3_performances.sql:84` |
| `practice_tracks.source_type` | `text`, `'r2'` 또는 `'youtube'` (RPC 입력 키는 `source`) | `supabase/migrations/20261123000000_v3_media.sql:174` |
| `practice_tracks.duration_seconds` | `integer \| null`, RPC 입력 시 숫자 문자열(`^\d+$`) 또는 정수 | `supabase/migrations/20261123000000_v3_media.sql:181-189` |
| Worker `audio` 허용 MIME / 크기 | `audio/mp4`, `audio/x-m4a`, `audio/mpeg`, `audio/aac` / 최대 30MB (`31,457,280` bytes) | `workers/media/index.js:3, 6` |
| Worker `score` 허용 MIME / 크기 | `application/pdf` / 최대 20MB (`20,971,520` bytes) | `workers/media/index.js:4, 7` |
| R2 객체 키 형식 | `^\d{4}/(audio\|score)/[a-z0-9]{16}\.(m4a\|mp3\|aac\|pdf)$` | `workers/media/index.js:17` |

---

## 4. 핵심 규칙 및 경계 예시 (테스트 항목 직결)

### 규칙 R1: 기존 곡에 악보/메타데이터 저장 시 기존 필드 보존 및 R2 원자성
- `fn_save_practice_piece`는 `id` 충돌 시 전달되지 않은 필드를 빈 문자열로 덮어쓴다. 따라서 기존 곡 수정 또는 악보 업로드 시 반드시 최신 카탈로그에서 해당 곡을 조회해 기존 필드(`title`, `composer`, `arranger`, `scoreUrl`, `scoreStorageKey`, `scoreSizeBytes`, `notes`)를 병합해야 한다.
- **정상 예시**: 기존 곡 `{ id: 'piece_1', title: '축복하노라', composer: '신상우', notes: '셈여림 주의' }`에 악보 `{ scoreStorageKey: '2026/score/abc1234567890123.pdf', scoreSizeBytes: 500000 }` 업로드 → RPC 페이로드에 `composer: '신상우'`, `notes: '셈여림 주의'`가 그대로 포함되어 보존됨.
- **경계 예시 (틀리기 쉬운 경우)**: 기존 곡에 악보가 이미 있는 상태(`scoreStorageKey: '2026/score/old1234567890123.pdf'`)에서 새 악보(`'2026/score/new1234567890123.pdf'`)로 교체 업로드 → 새 키로 DB 저장이 성공한 뒤에만 이전 키 `'2026/score/old1234567890123.pdf'`에 대해 Worker `DELETE`를 호출함. 만약 DB 저장이 실패하면 새 키 `'2026/score/new1234567890123.pdf'`를 즉시 `DELETE`하고 기존 키는 보존함.

### 규칙 R2: 공연에 곡 연결 시 기존 곡 목록 보존
- `fn_set_performance_pieces`는 전달된 `pieceIds` 배열에 없는 기존 곡 연결을 모두 보관(해제) 처리한다.
- **정상 예시**: 공연 `perf_1`에 이미 `['piece_1', 'piece_2']`가 순서대로 연결되어 있을 때 `'piece_3'`을 추가 연결 → `pieceIds: ['piece_1', 'piece_2', 'piece_3']`으로 호출.
- **경계 예시 (틀리기 쉬운 경우)**: 이미 `perf_1`에 `'piece_2'`가 연결되어 있는데 다시 `'piece_2'` 연결을 요청 → 중복 추가하여 `fn_set_performance_pieces`의 `'중복된 곡이 있습니다.'` 오류(`20261123010000_v3_performances.sql:200`)를 내지 않고 기존 목록을 그대로 유지(No-op)함.

### 규칙 R3: 구글 드라이브 및 외부 URL 다운로드 검증 (비공개 HTML 오염 차단)
- 사용자가 Google Drive 공유 링크(`https://drive.google.com/file/d/{FILE_ID}/view...` 또는 `https://drive.google.com/open?id={FILE_ID}`)를 주면 다운로드 URL(`https://drive.google.com/uc?export=download&id={FILE_ID}`)로 변환해 다운로드하되, **비공개 파일일 때 반환되는 Google 로그인 HTML 페이지**를 미디어로 오인해 R2에 올리는 것을 차단한다.
- **정상 예시**: 공개 공유된 PDF 링크 `https://drive.google.com/file/d/1ABC.../view?usp=sharing` 입력 → 다운로드된 바이트의 첫 5바이트가 `%PDF-`(`0x25 0x50 0x44 0x46 0x2D`)임을 확인 후 Worker `/upload?kind=score`로 전송.
- **경계 예시 (틀리기 쉬운 경우)**: 권한이 '제한됨'인 Google Drive 링크 입력 → HTTP 200으로 `<!DOCTYPE html>...` 로그인 페이지가 내려옴 → Content-Type(`text/html`) 및 첫 바이트(`<!DOC` / `<html`) 검사에서 즉시 거부하고 `"구글 드라이브 파일이 비공개(제한됨) 상태여서 내려받을 수 없습니다. '링크가 있는 모든 사용자'로 공유 권한을 열어주세요."` 오류를 반환(R2 업로드 미실행).

### 규칙 R4: 일정 장소 프리셋 자동 매칭 및 대상 파트 정규화
- 일정 생성 시 `locationName`이 `config.locationPresets`에 있는 이름과 일치하면 해당 프리셋의 `id`(`locationId`), `latitude`(`targetLat`), `longitude`(`targetLon`), `radiusMeters`를 자동 채운다.
- **정상 예시**: 프리셋 `{ id: 'loc_1', name: '문콰이어 연습실', latitude: 37.5, longitude: 127.0, radiusMeters: 100 }`이 있을 때 `locationName: '문콰이어 연습실'`로 일정 생성 → 좌표와 반경이 자동 설정되어 QR/위치 출석이 가능해짐.
- **경계 예시 (틀리기 쉬운 경우)**: `targetParts`가 `['소프라노', '알토']`로 주어졌는데 `targetAudienceType`을 생략한 경우 → `targetParts.length > 0`이면 `targetAudienceType: 'PARTS'`로 자동 설정(그렇지 않고 `'ALL'`로 두면 파트 지정이 무시됨).

---

## 5. 끝에서 끝까지 손계산 추적 (End-to-End Walkthrough)

> **시나리오**: 사용자가 대화창에 `"https://drive.google.com/file/d/1xyz987/view 이 파일을 '축복하노라' 곡의 '소프라노 가이드' 파트음원으로 올려줘"`라고 요청 (현재 `'축복하노라'` 곡에 기존 트랙 1개 `orderIndex: 0`이 있는 상태)

1. **카탈로그 및 설정 조회**:
   - `fn_get_initial_snapshot()` → `config.mediaPublicBaseUrl = "https://media.moonchoir.workers.dev"`
   - `fn_get_practice_catalog(false, token)` → `pieces`에서 `title === '축복하노라'` 검색 → `{ id: 'piece_abc123', title: '축복하노라' }` 발견.
   - `tracks`에서 `pieceId === 'piece_abc123' && !isArchived` 필터 → 기존 트랙 1개(`orderIndex: 0`) 확인 → 새 트랙의 `orderIndex = 0 + 1 = 1`.
2. **링크 변환 및 다운로드 검증**:
   - 입력 URL `https://drive.google.com/file/d/1xyz987/view` → 파일 ID `1xyz987` 추출 → `https://drive.google.com/uc?export=download&id=1xyz987` 호출.
   - 내려받은 버퍼(예: `8,400,000` bytes WAV 파일): 첫 4바이트가 `RIFF`(`0x52 0x49 0x46 0x46`)임을 확인(HTML 아님).
3. **기존 압축기(`audioCompress.ts`) 실행**:
   - `compressAudio(blob)` 실행 → 64kbps AAC `.m4a`로 변환 결과: `size = 1,420,000` bytes (`audio/mp4`), `durationSeconds = 178`.
4. **Cloudflare Worker R2 업로드**:
   - `POST https://media.moonchoir.workers.dev/upload?kind=audio`
   - Headers: `X-Admin-Token: <token>`, `Content-Type: audio/mp4`, `Content-Length: 1420000`
   - Worker 응답: `201 Created`, `{ "key": "2026/audio/9f8e7d6c5b4a3210.m4a", "size": 1420000 }`
5. **Supabase DB 트랙 저장**:
   - `POST /rest/v1/rpc/fn_save_practice_track`
   - Body:
     ```json
     {
       "p_payload": {
         "adminToken": "<token>",
         "pieceId": "piece_abc123",
         "label": "소프라노 가이드",
         "kind": "파트음원",
         "source": "r2",
         "storageKey": "2026/audio/9f8e7d6c5b4a3210.m4a",
         "mimeType": "audio/mp4",
         "durationSeconds": 178,
         "sizeBytes": 1420000,
         "orderIndex": 1
       }
     }
     ```
   - DB 응답: `{ "success": true, "id": "track_7a6b5c4d3e2f", "message": "트랙이 저장되었습니다." }`
6. **단원 화면(`StudioTab` → `PieceDetail`) 반영 결과**:
   - `'축복하노라'` 곡의 음원 배지가 `음원 2`로 증가하고, 곡 상세에서 2번째 트랙으로 `소프라노 가이드 (2:58)`이 스트리밍 재생된다.

---

## 6. 단계별 티켓 분할 (Tickets Breakdown)

> 브랜치: `main`에서 `feat/moonchoir-mcp` 생성 후 진행.

### 티켓 MCP-1: Supabase RPC·Worker 클라이언트 및 개인정보 필터 어댑터
- **만들 파일**: `scripts/mcp/moonchoirClient.ts`, `scripts/mcp/moonchoirClient.test.ts` (각 400줄 이하)
- **할 일**:
  - 환경변수(`VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `MOONCHOIR_ADMIN_PIN` 또는 `MOONCHOIR_ADMIN_TOKEN`)를 읽어 `fn_verify_admin_pin`으로 관리자 세션 토큰을 발급·갱신하는 클라이언트 작성.
  - `getSanitizedSnapshot()`: `fn_get_initial_snapshot` 결과에서 `schedules`, `locations`, `programCards`, `config`만 반환하고 `members`, `logs`, `rsvpVotes`는 즉시 삭제.
  - 일정(`createSchedule`, `updateSchedule`, `deleteSchedule`) 및 연습실 카탈로그(`getPracticeCatalog`, `savePracticePiece`, `savePracticeTrack`, `savePerformance`, `setPerformancePieces`) 호출 메서드 구현.
- **테스트 (`npx vitest run scripts/mcp/moonchoirClient.test.ts`)**:
  - `getSanitizedSnapshot()`이 단원 개인정보(`members`, `logs`, `rsvpVotes`)를 절대 포함하지 않는지 검증.
  - `targetParts: ['소프라노']` 전달 시 `targetAudienceType`이 `'PARTS'`로 설정되고, 장소명이 프리셋과 일치할 때 위경도·반경이 매핑되는지 검증(R4).
  - 기존 곡 수정 시 `composer`, `arranger`, `notes`, `scoreStorageKey`가 유실되지 않고 보존되는지 검증(R1).
  - 공연에 곡 추가 시 기존 곡 배열이 유지되고 중복 곡 추가 시 에러 없이 유지되는지 검증(R2).

### 티켓 MCP-2: 파일·구글 드라이브 로더 및 미디어 압축·R2 업로드 파이프라인
- **만들 파일**: `scripts/mcp/mediaUploader.ts`, `scripts/mcp/mediaUploader.test.ts` (각 400줄 이하)
- **할 일**:
  - `loadMediaSource(source: string)`: 로컬 파일 경로면 `fs.readFile`로 읽고, `https://` URL이면(Google Drive `/file/d/{id}` 및 `/open?id={id}` 자동 변환 포함) `fetch`로 다운로드.
  - Magic Bytes / Content-Type 검사: 다운로드된 파일이 HTML(`<!DOCTYPE`, `<html`, `text/html`)이면 비공개 링크 안내 에러를 던져 R2 업로드를 차단(R3).
  - 음원 처리: `validateAudioFile`(`src/services/media/audioCompress.ts:67`) 재사용, 헤드리스 Chromium(또는 직접 업로드 가능 포맷일 때 `mediabunny` `Input.computeDuration()`)으로 `compressAudio`(`src/services/media/audioCompress.ts:117`)와 동일한 64kbps AAC `.m4a` 압축 및 `durationSeconds` 계산 수행.
  - R2 업로드 및 원자적 롤백: Worker `POST /upload?kind=audio|score` 업로드 후 DB RPC 저장. DB 저장 실패 시 새 R2 키 즉시 `DELETE`, 기존 파일 교체 성공 시 이전 R2 키 `DELETE`(R1).
- **테스트 (`npx vitest run scripts/mcp/mediaUploader.test.ts`)**:
  - Google Drive 공유 링크 3종(`/file/d/ID/view`, `/open?id=ID`, `/uc?id=ID`)이 다운로드 URL로 정확히 변환되는지 검증.
  - 비공개 Google Drive 링크(HTML 응답)일 때 R2 업로드를 호출하지 않고 명확한 한국어 안내 오류를 반환하는지 검증(R3).
  - DB 저장(`fn_save_practice_track` / `fn_save_practice_piece`) 실패 시 새로 업로드된 R2 키에 대해 `DELETE /object/{key}`가 호출되는지 검증(R1).

### 티켓 MCP-3: MCP stdio 서버 엔트리포인트 및 도구(Tools) 등록
- **만들 파일**: `scripts/mcp/server.ts`, `scripts/mcp/protocol.test.ts` (각 400줄 이하, `package.json` 무수정)
- **할 일**:
  - 외부 SDK 설치 없이 Node.js 내장 `node:readline` / `process.stdin` / `process.stdout` 기반 MCP JSON-RPC 2.0(`initialize`, `notifications/initialized`, `tools/list`, `tools/call`) 핸들러 구현.
  - 노출할 MCP Tools 7종:
    1. `list_schedules`: 날짜 범위별 일정 및 장소 프리셋 조회
    2. `save_schedule`: 일정 등록 또는 수정 (`id` 유무로 판별)
    3. `list_practice_catalog`: 공연·연습곡·음원·악보 현황 조회 및 검색
    4. `save_practice_piece`: 곡 생성/수정 및 공연(`performanceTitleOrId`) 자동 연결
    5. `add_youtube_track`: `isValidYoutubeUrl`(`src/utils/youtubeUrl.ts:17`) 검증 후 곡에 유튜브 참고영상 트랙 등록
    6. `preview_media_upload`: 로컬 파일/폴더 또는 URL 목록을 받아 매핑 계획표(대상 곡, 신규/교체 여부, 예상 트랙명·분류) 미리보기 반환
    7. `upload_practice_media`: 로컬 파일 경로 또는 URL(구글 드라이브 등)을 받아 압축 → R2 업로드 → DB 곡/트랙 연결 원스톱 실행
- **테스트 (`npx vitest run scripts/mcp/protocol.test.ts`)**:
  - `initialize` → `tools/list` → `tools/call` JSON-RPC 2.0 왕복 통신 단위 테스트.

---

## 7. 보내기 전 점검표 (`SPEC_WRITING.md`)

- [x] 지목한 모든 기존 함수·열에 `파일:행`이 있고, 이번 세션에서 직접 열었다
- [x] 변환하는 모든 text 날짜·숫자 열의 실제 형식을 확인했다 (`schedules.date` `YYYY-MM-DD`, `start_time` `HH:mm`, `duration_seconds` 숫자 문자열/정수)
- [x] 규칙마다 경계 예시(R1~R4)가 있고, 지시서 테스트에 들어갔다
- [x] 원천 → 화면 경로를 한 건 손으로 계산했다 (§5 손계산 추적)
- [x] 같은 판정을 두 군데서 하게 만드는 지시가 없다 (`isValidYoutubeUrl`, `validateAudioFile`, `compressAudio` 직접 재사용)
- [x] 외부 npm 패키지 무단 설치 없이(`package.json` 무수정) 구현 가능하도록 설계했다
