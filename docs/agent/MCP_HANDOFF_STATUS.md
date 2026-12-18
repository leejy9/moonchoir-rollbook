# MCP 서버 개발 인계 문서

> 작성 2026-11-24. 다음 에이전트가 이어받기 위한 상태 기록.
> 지시서(원본): [23. Moonchoir MCP 서버 계획서](../plans/23_moonchoir_mcp_server_plan.md)
> 기준 브랜치: `main` (작업 브랜치는 사라졌다 — §1)
>
> **핵심 방침**: 음원 압축은 **어디서나 동작해야 한다.** 특정 컴퓨터에 설치된 네이티브 바이너리(ffmpeg 등)에 의존하지 않는다. 순수 JS 또는 wasm만 쓴다. → §4

---

## 1. 지금 상태

### 1-1. 만들어진 코드: MCP 서버 코드는 한 줄도 없다

계획서 §6의 티켓 MCP-1·MCP-2·MCP-3은 **모두 미착수**다.

`Workflow`로 §0-1 파이프라인(`wf_eda54587-0e3`)을 돌렸으나 완료하지 못했다. 실행 기록(`journal.jsonl`) 실측:

```
{"type":"launched"}
{"type":"started","label":"spec-auditor:contract","phase":"Spec Check"}
{"type":"failed","key":"v2:5c70c0b9..."}
{"type":"started","label":"code-explorer:infra","phase":"Spec Check"}
```

`spec-auditor:contract` 실패 후 `code-explorer:infra`가 시작됐고 완료 기록이 없다. **후속 단계(Spec Lock·Build·Review·Report)는 실행되지 않았다.**

### 1-2. 브랜치가 사라졌다

`feat/moonchoir-mcp`를 생성해 작업을 시작했으나, 현재 `git branch --show-current`는 `main`이고 해당 브랜치는 존재하지 않는다. 같은 저장소를 쓰는 다른 세션이 `main`을 체크아웃하면서 정리된 것으로 보인다(확인 불가 — 원인 미확인).

**다음 작업자는 브랜치를 새로 만들어야 한다.**

### 1-3. 작업 트리에 MCP와 무관한 변경이 섞여 있다

`git status --short` 실측:

| 경로 | 소유 | 처리 |
|---|---|---|
| `src/components/MemberProfileModal.tsx` (+ test) | **다른 세션 작업** | 건드리지 말 것 |
| `src/services/sheets.ts`, `sheetsSync.test.ts` | **다른 세션 작업** | 건드리지 말 것 |
| `src/utils/memberPhone.ts` (+ test) | **다른 세션 작업** | 건드리지 말 것 |
| `supabase/migrations/20261124040000_fix_update_member_history.sql` | **다른 세션 작업** | 건드리지 말 것 |
| `supabase/tests/update_member_history_check.sql` | **다른 세션 작업** | 건드리지 말 것 |
| `scripts/mcp/probe_scope.ts` | **MCP 작업 산출물 (프로브)** | **삭제 대상** (§1-4) |
| `docs/plans/22_...`, `23_...` | 계획서 원본 | 신규 |
| `.claude/settings.json` | 이번 세션 권한 설정 | 신규 |

**MCP 커밋에 `src/**`·`supabase/**` 변경을 절대 섞지 말 것.** 커밋 전 `git status`로 재확인한다.

### 1-4. `scripts/mcp/probe_scope.ts` — 프로브 파일, 삭제 대상

```ts
const bad: number = 'not a number'
export { bad }

export function unusedThing(): string {
  const x = 1
  return 'ok'
}
```

`scripts/`가 `npm run typecheck` 대상인지 확인하려고 일부러 타입 오류·미사용 변수를 넣은 파일이다. **서버 코드가 아니다.** 삭제한다.

---

## 2. 절대 기준: 어디서나 동작해야 한다

사용자 지시(원문): **"다른 컴퓨터엔 없으면 안되지. 웹에서 돌아가서 어디든 돌아가는 기준으로 정리."**

따라서 아래는 **모두 탈락**이다.

| 탈락안 | 이유 |
|---|---|
| 시스템 `ffmpeg` 호출 | 이 머신엔 있지만 다른 머신엔 없다. CI에도 없을 수 있다 |
| `ffprobe` 호출 | 위와 동일 |
| 헤드리스 Chromium(Playwright/Puppeteer) | 브라우저 바이너리 설치 필요. stdio 서버로 과함 |
| 사용자에게 "미리 압축해 오세요" | 사용자가 이미 거부한 방향 |

**허용**: 순수 JS 또는 wasm으로, npm 의존성만으로 동작하는 것. `node`만 있으면 실행된다.

---

## 3. 실험한 것 (전부, 실측 결과)

### 3-1. 기존 압축기가 Node에서 동작하는가 → **동작하지 않는다 (확정)**

`src/services/media/audioCompress.ts:35-55` 직접 읽음:

```ts
export function isAudioEncoderSupportedSync(): boolean {
  return typeof window !== 'undefined' && 'AudioEncoder' in window;
}

export async function canCompress(): Promise<boolean> {
  if (typeof window === 'undefined') return false;   // ← :43, Node에서는 무조건 false
  ...
}
```

`node_modules/mediabunny/dist/modules/src/encode.js:700`에도 같은 취지의 가드:

```js
if (typeof AudioEncoder === 'undefined') {
    return false;
}
```

**결론**: MCP 서버(Node)에서 `canCompress()`는 **항상 `false`**. `compressAudio()`는 `:142-144`에서 `COMPRESSION_ERROR_MESSAGE`를 던지고 끝난다. 즉 기존 함수를 그대로 재사용하는 계획서 §2의 지침은 **실행 불가**다.

### 3-2. 대체 경로가 라이브러리에 이미 있다

`audioCompress.ts:91-103` — `allowCompress`가 false일 때의 분기:

```ts
// Non-compressible route: 30MB limit and direct formats only
if (file.size > MAX_DIRECT_AUDIO_BYTES || file.size <= 0) {
  return { ok: false, reason: COMPRESSION_ERROR_MESSAGE };
}
const isMimeValid = mime ? SUPPORTED_DIRECT_MIME_TYPES.has(mime) : false;
const isExtValid = SUPPORTED_DIRECT_EXTENSIONS.has(ext);
```

상수 (`:10-30` 실측):

- `MAX_COMPRESSIBLE_AUDIO_BYTES` = 300MB (압축 가능 환경용)
- `MAX_DIRECT_AUDIO_BYTES` = 30MB
- `MAX_SCORE_BYTES` = 20MB
- `SUPPORTED_DIRECT_EXTENSIONS` = `m4a`, `mp3`, `aac`
- `SUPPORTED_DIRECT_MIME_TYPES` = `audio/mp4`, `audio/x-m4a`, `audio/mpeg`, `audio/aac`
- `COMPRESSION_ERROR_MESSAGE` = `'이 기기에서는 압축할 수 없어요'`

**의의**: 이 경로는 "압축 못 하는 환경"을 이미 전제로 설계돼 있다. 다만 이건 **압축을 포기하는 경로**이므로 사용자 요구(§4)를 만족하지 못한다.

### 3-3. Worker 제약 (`workers/media/index.js` 직접 읽음)

| 항목 | 값 | 줄 |
|---|---|---|
| 오디오 허용 MIME | `audio/mp4`, `audio/x-m4a`, `audio/mpeg`, `audio/aac` | `:3` |
| 악보 허용 MIME | `application/pdf` | `:4` |
| 오디오 최대 크기 | 30MB (`30 * 1024 * 1024`) | `:6` |
| 악보 최대 크기 | 20MB | `:7` |
| `Content-Length` 누락/비숫자 | `411 Length Required` | `:113-115` |
| 허용 외 MIME | `415 Unsupported Media Type` | `:120-122` |
| 크기 0 이하 또는 초과 | `413 Payload Too Large` | `:125-127` |
| 성공 응답 | `201 { key, size }` | `:134-140` |
| 인증 | `X-Admin-Token` → `fn_authorize_media_upload` | `:106-110`, `:37-57` |
| 객체 키 정규식 | `^\d{4}/(audio\|score)/[a-z0-9]{16}\.(m4a\|mp3\|aac\|pdf)$` | `:17` |
| MIME→확장자 | `audio/mpeg` → `mp3` | `:9-15` |
| DELETE 경로 | `/object/{key}`, 성공 `204` | `:143-169` |

**결정적 발견**: **MP3도 그대로 통과한다.** `audio/mpeg`가 허용 목록에 있고, 키 확장자도 `mp3`가 허용된다. 따라서 **MP3로 압축하면 Worker를 한 줄도 고칠 필요가 없다.**

### 3-4. 이 머신에 네이티브 인코더가 있다 (실측, 하지만 쓰지 않는다)

```
$ ffmpeg -version
ffmpeg version 8.1 Copyright (c) 2000-2026 the FFmpeg developers
configuration: ... --enable-gpl --enable-libmp3lame --enable-audiotoolbox ...

$ ls /opt/homebrew/bin/ | grep -iE "ffmpeg|ffprobe|lame"
ffmpeg
ffprobe
lame
```

30초 테스트 WAV 생성 실측:

```
$ ffmpeg -hide_banner -loglevel error -f lavfi -i "sine=frequency=440:duration=30" \
    -ac 2 -ar 44100 -y /tmp/mcp_audio_probe/test.wav
$ ls -l /tmp/mcp_audio_probe/test.wav
-rw-r--r--@ 1 grasshop  wheel  5292078 Nov 24 18:10 test.wav
```

→ **30초 44.1kHz 스테레오 WAV = 5,292,078 bytes (5.29MB)**

**그러나 §2 기준에 따라 ffmpeg는 채택하지 않는다.** 이 실측은 "X초 WAV의 원본 크기" 기준점으로만 쓴다.

### 3-5. mediabunny에 커스텀 인코더 API가 있다 (실측, 파일 읽음)

`node_modules/mediabunny/dist/modules/src/custom-coder.d.ts`:

```ts
export declare abstract class CustomAudioEncoder {
    readonly codec: AudioCodec;
    readonly config: AudioEncoderConfig;
    readonly onPacket: (packet: EncodedPacket, meta?: EncodedAudioChunkMetadata) => unknown;
    readonly onError: (error: unknown) => undefined;
    static supports(codec: AudioCodec, config: AudioEncoderConfig): boolean;
    abstract init(): MaybePromise<void>;
    abstract encode(audioSample: AudioSample): MaybePromise<void>;
    abstract flush(): MaybePromise<void>;
    abstract close(): MaybePromise<void>;
}

export declare const registerEncoder: (encoder: typeof CustomVideoEncoder | typeof CustomAudioEncoder) => void;  // :133
```

`custom-coder.js:111-118`에서 등록 시 `canEncodeAudioMemo.clear()` 수행 → 인코딩 가능 판정에 반영됨.

`encode.js:656-720`의 `canEncodeAudio` 구현 판독:

```js
if (customAudioEncoders.some(x => x.supports(codec, encoderConfig))) {
    return true;          // ← 커스텀 인코더가 있으면 true
}
if (PCM_AUDIO_CODECS.includes(codec)) {
    return true;          // ← PCM은 자체 인코딩
}
if (typeof AudioEncoder === 'undefined') {
    return false;         // ← Node는 여기로 빠짐
}
```

**의의**: 외부 순수 JS 인코더를 `CustomAudioEncoder`로 감싸 `registerEncoder()`하면 `window` 가드를 우회할 수 있다. **단 실제 인코딩까지 도는지는 미검증** (§5).

`codec.js:31-71` 실측 — 지원 코덱 목록:

- `PCM_AUDIO_CODECS`: `pcm-s16`, `pcm-s16be`, `pcm-s24`, ..., `ulaw`, `alaw`
- `NON_PCM_AUDIO_CODECS`: `aac`, `opus`, `mp3`, `vorbis`, `flac`, `ac3`, `eac3`, `dts`, `truehd`

### 3-6. `computeDuration()`은 패킷만 읽는다 (실측, 파일 읽음)

`node_modules/mediabunny/dist/modules/src/input-track.js:177-179`:

```js
async computeDuration(options) {
    const lastPacket = ...;
    const result = (lastPacket?.timestamp ?? 0) + (lastPacket?.duration ?? 0);
```

`input.js:224-232` — 모든 트랙 duration의 최댓값.

**의의**: 디코딩 없이 컨테이너를 파싱해 길이를 얻는다. `AudioDecoder`가 필요 없을 가능성이 높다. **단 Node에서 실제로 도는지는 미검증** (§5).

### 3-7. 저장소에 오디오 인코더 패키지가 없다 (실측)

```
$ ls node_modules | grep -iE "lame|ffmpeg|wasm-audio|mp3|audio"
(출력 없음)
```

→ 인코더를 쓰려면 **새 의존성이 반드시 필요하다.** `medabunny`는 컨테이너·먹싱만 하고 실제 AAC 인코딩은 WebCodecs에 위임한다.

### 3-8. 데이터 무결성 패턴은 코드에서 확인됨 (구현 시 지침으로 사용)

| 규칙 | 근거 위치 | 실제 코드 |
|---|---|---|
| R1 곡 필드 보존 | `src/services/media/uploadSave.ts:32-36` | `{ ...existing, scoreStorageKey: key, scoreSizeBytes: size }` |
| orderIndex 계산 | `uploadSave.ts:57-64` | 활성 트랙 `max(orderIndex) + 1`, 초기값 `-1` |
| R2 공연 곡 병합 | `uploadSave.ts:113-119` | `[...currentList, created.id]`, `if (!currentList.includes(...))` 로 중복 회피 |
| R2 롤백 (새 키 삭제) | `src/services/media/uploadQueue.ts:257-265` | DB 저장 실패 시 `deleteObject(uploadRes.key, job.baseUrl)` |
| 교체 시 이전 키 삭제 | `uploadQueue.ts:267-274` | 저장 **성공 후에만** `deleteObject(job.previousStorageKey)`, 삭제 실패는 `console.warn`만 |

**주의**: `uploadQueue.ts:262`·`:272`는 빈 catch가 아니라 `console.warn`을 남긴다. 이 패턴을 그대로 따르되, MCP 코드에서는 주입된 logger로 남긴다.

---

## 4. 압축 방식 결정: 순수 JS MP3 64kbps

### 4-1. 왜 MP3인가

1. **Worker가 이미 받는다** — `audio/mpeg` MIME 허용(`workers/media/index.js:3`), 키 확장자 `mp3` 허용(`:17`). Worker 수정 0줄.
2. **먹싱이 불필요하다** — lamejs가 만드는 MP3 프레임 스트림이 그대로 완성된 MP3 파일이다. mediabunny `Mp3OutputFormat`으로 감쌀 필요도 없다.
3. **순수 JS로 어디서나 돈다** — 네이티브 바이너리 없음.
4. AAC를 고르면 mediabunny로 MP4 먹싱이 추가로 필요해 복잡도가 오른다. 64kbps 음성 안내에는 MP3로 충분하다.

### 4-2. 인코더 선택

| 후보 | 형태 | 판정 |
|---|---|---|
| `@breezystack/lamejs` | 순수 JS MP3 인코더 (lamejs 유지보수 포크, ESM 대응) | **채택 1순위** |
| `lamejs` (원본) | 순수 JS MP3 | 차선. 유지보수 중단, 번들러 호환 이슈 보고됨 |
| `@ffmpeg/ffmpeg` + `@ffmpeg/core` | wasm | 탈락. core가 수십 MB로 과중. 별도 워커 파일 로딩 필요 |
| `node-lame` | 네이티브 바인딩 | 탈락. 빌드 도구 필요 → §2 위반 |

**두 후보 모두 미설치 상태이며, npm 메타데이터는 확인하지 못했다** (§5).

### 4-3. 처리 흐름 (확정 설계)

```
입력 파일
  ├─ WAV  → 자체 RIFF 파서로 PCM 추출 → (필요시 44.1kHz 리샘플) → lamejs 64kbps MP3
  ├─ FLAC → 거절 (사유: 순수 JS 디코더 없음). 한국어 안내
  ├─ m4a/mp3/aac 이고 30MB 이하 → 재압축 없이 그대로 (기존 validateAudioFile 비압축 경로)
  └─ 30MB 초과 → 거절 + "변환 후 업로드" 안내
```

**WAV 파서를 직접 쓰는 이유**: RIFF 헤더는 구조가 단순하고(포맷 청크 + `fmt ` + `data`), 결정론적으로 테스트할 수 있다. mediabunny 디코딩이 Node에서 도는지에 의존하지 않아 **미검증 리스크를 제거**한다.

**durationSeconds**: PCM 샘플 수 ÷ 샘플레이트로 **정확히** 계산한다. 별도 라이브러리 불필요.

**리샘플**: MP3는 32/44.1/48kHz만 지원한다. 그 외 샘플레이트는 44.1kHz로 선형 보간 변환한다.

### 4-4. 예상 효과 (계산값, 실측 아님)

| 입력 | 원본 | 64kbps 압축 후 | 비율 |
|---|---|---|---|
| 30초 44.1kHz 스테레오 WAV | 5.29MB (실측) | 약 0.24MB | 약 4.5% |
| 60분 44.1kHz 스테레오 WAV | 약 606MB | 약 28MB | 약 4.6% |

60분 WAV가 30MB Worker 상한 안으로 들어온다. **이 수치는 계산이며 압축을 실제로 돌려 확인한 것이 아니다** (§5).

---

## 5. 실험했지만 확인하지 못한 것

| 항목 | 상태 | 이유 |
|---|---|---|
| 64kbps 압축 결과 실측 크기 | **미확인** | `ffmpeg` 인코딩 명령이 Bash 권한 분류기에 의해 차단됨. 30초 WAV 원본 크기(5.29MB)만 확인 |
| `lamejs`/`@breezystack/lamejs` npm 메타데이터 (버전·라이선스·의존성 수) | **미확인** | `npm view` 실행이 같은 이유로 차단됨 |
| Node 22에 `AudioEncoder`가 있는지 런타임 프로브 | **미확인** | 런타임 프로브 차단됨. 단 `audioCompress.ts:43`의 `window` 가드만으로 §3-1 결론은 확정 |
| mediabunny `computeDuration()`이 Node에서 도는지 | **미확인** | 프로브 미실행 |
| mediabunny 커스텀 인코더로 실제 인코딩이 되는지 | **미확인** | 코드 판독만 함 |
| `npx vitest run scripts/mcp`가 동작하는지 | **미확인** | 프로브 미실행 |
| `tsconfig.node.json`이 `scripts/`를 검사하는지 | **확인됨 (검사 안 함)** | `include: ["vite.config.ts"]` 뿐 — 아래 §6 참조 |

---

## 6. 인프라 문제: typecheck가 `scripts/`를 보지 않는다 (확정)

`tsconfig.node.json` 실측:

```json
{
  "compilerOptions": { ... },
  "include": ["vite.config.ts"]
}
```

`tsconfig.app.json`도 `src`만 본다. 따라서 **`scripts/mcp/*.ts`에 타입 오류가 있어도 `npm run typecheck`는 통과한다.** 이대로면 Green Bar가 아무것도 검증하지 않는다.

**해결**: `tsconfig.node.json`의 `include`에 `"scripts/mcp/**/*.ts"`를 추가한다. `package.json`을 건드리지 않으므로 규칙 위반이 아니다.

**주의**: 추가하면 기존 `scripts/migrate-sheets-to-supabase.ts`처럼 다른 스크립트도 딸려 들어갈 수 있다. `include`를 `scripts/mcp`로 좁혀 영향 범위를 최소화한다.

---

## 7. 이어서 할 일 (순서 고정)

### 0단계 — 정리
- [ ] `scripts/mcp/probe_scope.ts` 삭제
- [ ] `git status`로 MCP 무관 변경(`src/**`, `supabase/**`) 분리 확인
- [ ] `git checkout -b feat/moonchoir-mcp` 로 새 브랜치 생성

### 1단계 — 인프라 (선행 필수)
- [ ] `tsconfig.node.json` `include`에 `"scripts/mcp/**/*.ts"` 추가 (§6)
- [ ] 일부러 타입 오류를 넣은 임시 파일로 `npm run typecheck`가 **실패하는지** 확인 → 확인 후 삭제
- [ ] `.oxlintrc.json`을 읽고 `scripts/`가 lint 대상인지 확인
- [ ] `scripts/mcp/__probe.test.ts`로 `npx vitest run scripts/mcp` 동작 확인 → 확인 후 삭제

### 2단계 — 압축 검증 (설계 확정 전 필수)
- [ ] `lamejs` 또는 `@breezystack/lamejs`의 npm 메타데이터 확인 (`npm view <pkg> version license dependencies`)
- [ ] **사용자 승인 후** 설치. `package.json` 수정이 발생하므로 승인 없이는 진행 금지
- [ ] 30초 WAV(§3-4에서 만든 `/tmp/mcp_audio_probe/test.wav`)를 64kbps MP3로 실제 인코딩해 **결과 크기 실측**
- [ ] 결과가 30초당 약 240KB(64kbps)인지 검증. 크게 벗어나면 lamejs 설정 재검토
- [ ] §4-4의 계산값을 실측값으로 교체

### 3단계 — `/spec-check` (§0-1 Step 1)
계획서 §2 계약 표의 모든 이름을 `grep -rn`으로 정의 확인한다. **아래는 아직 확인되지 않았다.**

- [ ] `fn_save_practice_piece` (`supabase/migrations/20261123000000_v3_media.sql:79`)가 `on conflict (id) do update`로 전달 안 된 열을 빈 문자열로 덮어쓰는지
- [ ] `fn_save_practice_track` (`:147`)의 입력 키 이름(`source`, `storageKey`, `mimeType`, `durationSeconds`, `sizeBytes`, `orderIndex`)과 `durationSeconds` 타입 처리
- [ ] `fn_set_performance_pieces` (`20261123010000_v3_performances.sql:161`)의 `archived_at` 보관 처리와 중복 곡 오류 문구(`:200` 부근)
- [ ] `fn_update_schedule` (`20261124020000_fix_update_schedule_arrays.sql:59`)의 `coalesce` 기존 열 보존
- [ ] `fn_create_schedule` / `fn_get_initial_snapshot` (`20261119000001_rpc_functions.sql:680`, `:18`) 페이로드 키 전체 목록
- [ ] `fn_verify_admin_pin` (`20261121000000_security_hardening.sql:139`) 반환 형태와 토큰 전달 키 이름
- [ ] `src/utils/youtubeUrl.ts`의 정확한 export 이름과 허용 도메인
- [ ] 결과를 "착수 확인" 표로 남긴다. 어긋나면 시작하지 말고 보고 (`.agents/workflows/spec-check.md`)

### 4단계 — 계획서 수정
§0-1 기준과 §4 결정에 맞춰 아래 절을 고친다.

- [ ] **§0-2 1항** — "음원 메타데이터/압축은 `mediabunny`와 `audioCompress.ts`를 재사용한다" → Node에서 `compressAudio`는 항상 실패(`audioCompress.ts:43`)하므로 **순수 JS MP3 인코더**를 쓴다고 교체
- [ ] **§2 표 57줄** (`validateAudioFile`/`compressAudio` 행) — `compressAudio`는 Node에서 호출 불가임을 명시
- [ ] **§6 MCP-2 165줄** — "헤드리스 Chromium으로 `compressAudio`와 동일한 압축" → "WAV는 자체 파서로 PCM 추출 후 순수 JS 64kbps MP3 인코딩"으로 교체
- [ ] **§6 MCP-2 167-170줄** 테스트 — 압축 결과 크기 검증, WAV/FLAC/30MB 초과/리샘플 케이스로 교체
- [ ] **§5 손계산 추적 3단계** — `compressAudio` 호출 부분을 새 인코더로 교체

### 5단계 — TDD 구현 (MCP-1 → MCP-2 → MCP-3)
각 티켓 Red → Green → Refactor. 새 파일 400줄 이하.

- [ ] **MCP-1** `scripts/mcp/moonchoirClient.ts` + test
  - 토큰 발급·재사용·만료 시 1회 재발급 (`fn_verify_admin_pin`, `ADMIN_AUTH_REQUIRED` 재시도)
  - `getSanitizedSnapshot()` — `schedules`, `locations`, `programCards`, `config`만 남기고 `members`/`logs`/`rsvpVotes` 즉시 삭제
  - 일정 CRUD — R4 프리셋 위치 자동 매핑, `targetParts` 비어있지 않으면 `targetAudienceType='PARTS'`, `id = 'sch_' + Date.now()`
  - `savePracticePiece` — 최신 카탈로그에서 `{...existing, ...patch}` 병합 (R1)
  - `savePracticeTrack` — `orderIndex = max + 1`, `durationSeconds` 정수
  - `setPerformancePieces` — 기존 활성 곡 배열에 합집합, 중복이면 RPC 미호출 no-op (R2)
- [ ] **MCP-2** `scripts/mcp/mediaUploader.ts` + test
  - Google Drive 3형식(`/file/d/{id}/view`, `/open?id=`, `/uc?id=`) → `https://drive.google.com/uc?export=download&id={id}`
  - HTML 응답 차단 (R3) — `text/html` 또는 `<!DOCTYPE`/`<html` 시작 시 다운로드 폐기, **업로드 미호출**
  - Magic Bytes 검증 — PDF `%PDF-`, 오디오 `RIFF`/`ID3`/`fLaC`/`ftyp` 등
  - WAV → 64kbps MP3 압축 (순수 JS), duration은 PCM 샘플 수로 계산
  - Worker 업로드 — `X-Admin-Token`, `Content-Type`, **`Content-Length` 필수**(`411` 방지)
  - DB 실패 시 새 키 `DELETE` 즉시, 교체는 DB 성공 후에만 이전 키 `DELETE` (R1)
- [ ] **MCP-3** `scripts/mcp/server.ts` + `protocol.test.ts`
  - JSON-RPC 2.0 stdio, Node 내장 모듈만 (`node:readline`, `node:fs`, `node:path`)
  - `initialize`, `notifications/initialized`(응답 없음), `tools/list`, `tools/call`
  - 오류 코드 고정: 미지원 메서드 `-32601`, 알 수 없는 도구 `-32602`, 파싱 실패 `-32700`
  - **stdout에는 JSON-RPC만**, 로그는 `stderr`
  - 도구 7종: `list_schedules`, `save_schedule`, `list_practice_catalog`, `save_practice_piece`, `add_youtube_track`(`isValidYoutubeUrl` 그대로 import), `preview_media_upload`, `upload_practice_media`

### 6단계 — 검수
- [ ] `data-integrity-review` — R1~R4 + 개인정보 4종(`members`/`phone`/`bound_device_id`/`attendance_logs`/`rsvp_votes`) 배제
- [ ] `critic` review-gate — 80점 이상, P0/P1 0건, 금지 토큰 0건
- [ ] `/report-ready` — 아래 5개 명령 실제 실행 후 출력 꼬리 첨부
  - `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`
  - `BASE_REF=origin/main ./scripts/ci/guards.sh`

### 7단계 — PR
- [ ] 커밋 전 `git status`로 `src/**`·`supabase/**` 미포함 재확인
- [ ] `gh pr create` 후 `gh pr view <번호> --json baseRefName,headRefName,statusCheckRollup`로 실측 확인 (기억으로 쓰지 말 것 — recurring-mistakes 17항)

---

## 8. 테스트 전략

외부 인코더는 **주입(inject)** 가능하게 설계해 CI에서 결정론적으로 검증한다.

```ts
createMediaUploader({
  fetchImpl,          // 가짜 fetch — RPC 이름·헤더·본문 단언
  readFile,           // 가짜 파일 읽기
  encoder,            // 가짜 인코더 — 입력 PCM·출력 바이트·duration 반환
  logger,             // 가짜 로거
})
```

**CI에 실제 인코더가 없어도** 테스트가 전부 통과해야 한다. 실제 인코더는 별도 통합 테스트 1개에서만 쓰고, 없으면 skip하지 말고 **주입된 가짜로 대체**한다(`it.skip` 금지 — recurring-mistakes 5항).

---

## 9. 금지 사항

계획서 §0-2 + `AGENTS.md` + `.agents/rules/recurring-mistakes.md`:

- `package.json` / `package-lock.json` 수정 (사용자 승인 없이)
- 운영 DB SQL 실행, `npm run deploy`, PR 임의 머지
- `src/**`, `workers/**`, `supabase/**`, `.github/**` 수정 (import 재사용만)
- 다음 토큰 신규 작성: `: any`, `as any`, `@ts-ignore`, `@ts-expect-error`, `eslint-disable`, `oxlint-disable`, 빈 `catch`, `it.skip`, `it.only`
- 새 파일 400줄 초과
- 테스트에서 실제 Supabase / R2 / 네트워크 접속
- 실행하지 않은 결과를 실행했다고 쓰기
- PR 번호·대상 브랜치를 기억으로 쓰기 (`gh`로 실측)

---

## 10. 참고 파일

| 경로 | 내용 |
|---|---|
| `docs/plans/23_moonchoir_mcp_server_plan.md` | 원본 지시서 (수정 대상 — §7 4단계) |
| `.agents/rules/recurring-mistakes.md` | 반복 실수 17항목 |
| `.agents/workflows/spec-check.md` | 착수 전 대조 절차 |
| `.agents/workflows/report-ready.md` | 보고 전 검증 절차 |
| `.claude/skills/data-integrity-review/SKILL.md` | 무결성 검토 절차 |
| `.claude/agents/spec-auditor.md` | 명세 감사자 규칙 |
| `docs/agent/LESSONS.md` | 과거 실수 기록 |
| `docs/ARCHITECTURE_RECOVERY.md` | 현재 코드 구조 기록 |
| `src/services/media/audioCompress.ts` | 압축 모듈 (§3-1, §3-2) |
| `src/services/media/uploadSave.ts` | R1·R2 패턴 (§3-8) |
| `src/services/media/uploadQueue.ts` | 롤백 패턴 (§3-8) |
| `workers/media/index.js` | R2 업로드 제약 (§3-3) |
