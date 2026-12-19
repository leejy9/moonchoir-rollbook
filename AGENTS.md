# Moonchoir Rollbook — Agent Constitution & System Harness

> 관련 문서: [기획 배경](docs/PRODUCT_BACKGROUND.md) 프로젝트 탄생 배경 및 목표 · [구조 복구 기록](docs/ARCHITECTURE_RECOVERY.md) 현재 코드 상태

## 0. 비판적 파트너십 (Critical Partnership)
- 상위 워크스페이스 규칙([critical_partnership.md](file:///Users/grasshop/Desktop/Antigravity/.agents/rules/critical_partnership.md))을 준수한다.
- 무조건적인 칭찬과 맹목적 동조를 절대 금지한다.
- 사용자의 아이디어나 아키텍처 제안에 대해 컴퓨팅 비용, 데이터 오염 위험, 유지보수 마찰, 엣지 케이스를 먼저 검토하고 담백하게 피드백한다.

## 1. 도메인 불변식 (Core Data Invariants)
- **Append-Only 원천 로그 분리 (Event Sourcing)**:
  - QR/PIN으로 기록되는 출석 체크는 반드시 "원천 타임스탬프 로그(Raw Check-in Log)" 형태로 추가(Append)만 수행한다.
  - 원천 로그는 과거 기록을 덮어쓰거나(In-place update) 삭제하지 않는다.
  - 출석/지각/결석/공가 판정 및 통계 대시보드는 원천 로그를 바탕으로 계산되는 '투영 뷰(Projection View)'로 동작해야 하며, 통계 로직이 바뀌더라도 원천 데이터는 영구히 보존되어야 한다.
- **스키마 하위 호환성 (Schema Evolution & Backward Compatibility)**:
  - 새로운 속성이나 열(Column)이 추가되어도, 기존 데이터 행/열을 '이상치'나 '구버전'으로 간주하여 필터링하거나 임의 삭제하지 않는다.
  - 필드가 누락된 과거 레코드는 안전한 기본값(Fallback)을 적용하는 어댑터를 통해 온전히 로드한다.
  - 구글 시트 컬럼은 순서(Index)가 아닌 고유 헤더 키(Header Key) 기반으로 안전하게 파싱한다.
- **동적 메타데이터 보존 (Configurable Taxonomy)**:
  - 파트(소프라노, 알토, 테너, 베이스, 선생님, 객원 등), 출결 상태(출석, 지각, 결석, 병가, 공가 등), 일정 구분(정기연습, 추가연습, 연주, 녹음 등)은 코드 내 하드코딩된 enum으로 닫아두지 않는다.
  - 관리자가 설정에서 자유롭게 추가/수정할 수 있어야 하며, "기타(직접입력)" 같은 예외 문자열이 들어와도 파싱 에러 없이 원문 그대로 보존해야 한다.

## 2. 행동 경계선 (Boundaries)
- **NEVER**:
  - 구글 시트의 기존 탭(Tab)이나 1행 헤더를 스크립트로 임의 삭제/덮어쓰기 금지.
  - 사전 승인 없이 거대한 서드파티 라이브러리 `npm install` 금지 (경량/브라우저 표준 우선).
  - 인증 시크릿(Google Service Account Key, API Key 등)을 깃이나 클라이언트에 직접 노출 금지.
  - `package-lock.json` 수동 편집 금지.
- **ALWAYS**:
  - 구글 시트 API 통신 로직은 UI 컴포넌트와 분리된 단일 어댑터(`services/sheets.ts`)를 통해서만 호출.
  - 모바일 터치 타깃 최소 44px 이상 유지 (합창 연습 현장에서 스마트폰으로 손쉽게 출석 체크 및 대시보드 열람 보장).
  - **최소 변경 원칙 (포니테일, 2026-12-19 사용자 확정)**: 코드베이스에 이미 있는 헬퍼·컴포넌트·패턴을 먼저 쓰고, 지시서에 없는 기능·옵션·추상화·의존성은 만들지 않는다. 기능을 줄이는 대신 호출부·테스트·픽스처 등 변경이 닿는 곳은 빠짐없이 고친다. 검증·보안·접근성·에러 처리는 줄이지 않는다. 한계가 있는 지름길에는 `shortcut: <한계>, <언제 고칠지>` 주석을 남긴다. 보고 마지막에 "건너뛴 것·확인 못 한 것"을 한두 줄로 적는다.
  - 작업 완료 보고 전 반드시 결정론적 센서(Green Bar: `npm run typecheck`, `npm run lint`, `npm test`) 통과할 것.
  - 기능·DB(마이그레이션)·배포·설정값을 바꾸면 **같은 PR에서 `docs/CHANGELOG.md`(맨 위 "현재 상태"와 오늘 날짜 항목)도 갱신**할 것. 변경 이력의 기준은 이 파일 하나이며, 새 진행 노트·작업 목록 문서를 따로 만들지 않는다 (2026-12-15 사용자 확정).
- **운영 DB(Supabase) 변경 규칙 (2026-11-21 사용자 확정)**:
  - 운영 DB에 적용되는 SQL은 **저장소에 커밋된 `supabase/migrations/*.sql` 파일 원본만** 허용한다. 채팅으로 재구성하거나 요약한 SQL을 운영에 넣지 않는다.
  - 개발 에이전트는 마이그레이션 파일을 작성·커밋만 하고, **운영 DB에 직접 실행하거나 사용자에게 실행을 요청하지 않는다.**
  - 운영 적용과 적용 전후 검증은 리뷰어(Claude, Supabase 커넥터)가 담당한다.
- **ASK FIRST**:
  - 구글 시트의 원천 스키마(새로운 필수 열 추가 등) 구조를 변경할 때는 사용자에게 사전 확인.

- **반복 실수 방지 (2026-11-22):**
  - 작업 전 `.agents/rules/recurring-mistakes.md`를 읽는다.
  - 보고 전 `.agents/workflows/report-ready.md`(`/report-ready`)를 실행한다.
  - PR은 GitHub CI(`.github/workflows/ci.yml`: Green Bar, 빈 PostgreSQL에서 DB 변경·검증 스크립트 실행, 반복 실수 검사)가 초록불이어야 한다.
  - 실수 기록은 `docs/agent/LESSONS.md`에 쌓는다.
  - 리뷰어가 명세·지시서를 쓸 때는 `docs/agent/SPEC_WRITING.md`의 순서와 점검표를 따른다(2026-11-23).
  - 명세 작성: 리뷰어는 `.claude/skills/spec-writer` 스킬로 쓰고 `.claude/agents/spec-auditor`로 독립 검토를 받는다. 개발 에이전트는 티켓 시작 전 `.agents/workflows/spec-check.md`(`/spec-check`)로 지시서를 코드에 대 보고, 어긋나면 시작하지 않고 보고한다.
  - 데이터 관계·계산 검토: 배포 전이나 스키마·계산 로직을 바꾼 뒤 `.claude/skills/data-integrity-review` 절차로 연결부(병합 id, 시간대, 보관 상태, 단일 원천, 서버↔화면 계약)를 점검한다. v3 계획은 `docs/plans/18_v3_data_integrity_review.md`(2026-11-23).

## 3. 기술 스택 & 결정론적 명령어 (Tech Stack & Exact Commands)
- **Frontend Core**: Vite + React 19 + TypeScript
- **Styling**: Vanilla CSS (모바일 우선 반응형 설계)
- **QR Engine**: `qrcode.react` (클라이언트 사이드 동적 SVG 렌더링)
- **Location Verification**: Browser Native Geolocation (`src/utils/geo.ts` - Haversine 공식 기반)
- **Backend/Storage**: Google Sheets (Google Apps Script Web App 연동)

### Exact CLI Commands
- 개발 서버 실행: `npm run dev`
- 정적 타입 체크: `npm run typecheck`
- 린터 검사: `npm run lint`
- 전체 단위 테스트: `npm test`
- 단일 테스트 격리 실행: `npm test -- -t "<테스트명>"`
- 프로덕션 빌드: `npm run build`

## 4. 디렉터리 레이아웃 (Repository Layout)
```
Moonchoir_rollbook/
├── AGENTS.md               # 에이전트 헌법 및 시스템 하네스 (SSOT)
├── src/
│   ├── components/         # 모바일 반응형 UI 컴포넌트 (QR 모달, 키패드, 대시보드)
│   ├── services/           # 구글 시트 API 어댑터 (sheets.ts)
│   ├── types/              # 도메인 모델 및 데이터 계약 인터페이스 (rollbook.ts)
│   ├── utils/              # 하버사인 거리 계산(geo.ts), 날짜/시간 포맷터
│   ├── App.tsx             # 루트 앱
│   └── main.tsx            # 엔트리포인트
├── package.json
└── tsconfig.json
```

## 5. 기능/데이터 추가 시 4단계 레시피 (Feature Recipe)
1. `types/`: 데이터 스키마 및 인터페이스 정의
2. `services/`: 시트 파서 및 데이터 어댑터 작성 (하위 호환성 기본값 검증)
3. `ui/`: 모바일 터치 친화적 컴포넌트 구현
4. `verify`: 단일 단위 테스트(`npm test -- -t "..."`) 및 `typecheck` 통과 후 완료 보고

## 6. 구조 복구 작업 시 필수 참고 문서
- 데이터 저장, Google Sheets 동기화, 회원 병합, 출석 기록을 조사하거나 수정하기 전 [구조 복구 기록](docs/ARCHITECTURE_RECOVERY.md)을 읽는다.
- 해당 기록은 확인된 현재 동작과 사용자 합의 사항을 구분한다. 새 사실이나 결정이 확인되면 함께 갱신한다.
- 단원 UX v3(홈·연습실·내 활동·운영진 연습곡) 작업은 [v3 명세](docs/MEMBER_UX_V3_SPEC.md)와 [v3 개발 지시서](docs/plans/17_v3_implementation_guide.md)를 먼저 읽고, 지시서의 티켓 순서와 §2 반복 실수 방지 규칙을 따른다. v3와 다른 부분이 없는 내용은 [v2 명세](docs/MEMBER_UX_AUDIO_SPEC.md)와 [v2 지시서](docs/plans/16_member_ux_studio_implementation_guide.md)를 따른다.
- PRD는 원하는 제품 동작을 정의하고, 구조 복구 기록은 현재 코드와의 차이 및 변경 근거를 기록한다. 둘이 다르면 임의로 추정하지 말고 차이를 사용자와 확인한다.
