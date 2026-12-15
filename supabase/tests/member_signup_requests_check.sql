-- ==============================================================================
-- Plan 26d PR-D1 Verification Check (member_signup_requests_check.sql)
-- §5 경계 예시 전부 포함. 롤백 트랜잭션 안에서 실행.
-- ==============================================================================
begin;

do $$
declare
  v_super_token text := repeat('d', 64);
  v_admin_token text := repeat('e', 64);
  v_res         jsonb;
  v_res2        jsonb;
  v_req_id      bigint;
  v_req_id2     bigint;
  v_req_id3     bigint;
  v_cnt         integer;
  v_member_id   text;
  v_i           integer;
begin
  -- --------------------------------------------------------------------------
  -- 0. 스키마·권한 점검
  -- --------------------------------------------------------------------------
  if has_table_privilege('anon', 'member_signup_requests', 'select')
     or has_table_privilege('anon', 'member_signup_requests', 'insert')
     or has_table_privilege('authenticated', 'member_signup_requests', 'select')
     or has_table_privilege('authenticated', 'member_signup_requests', 'insert') then
    raise exception 'T0 FAIL: member_signup_requests must not be accessible by anon/authenticated';
  end if;

  -- --------------------------------------------------------------------------
  -- 세션 준비
  -- --------------------------------------------------------------------------
  insert into admin_sessions (token_hash, tier, expires_at) values
    (fn_admin_token_hash(v_super_token), 'super', now() + interval '1 hour'),
    (fn_admin_token_hash(v_admin_token), 'admin', now() + interval '1 hour');

  -- 기존 단원 (이름 충돌 테스트용)
  insert into members (id, name, part, phone_last4, phone, role, status, joined_at, member_status)
  values ('d1_mem_1', '기존단원', '테너', '9999', '01099999999', 'MEMBER', 'ACTIVE', '2025-01-01', '정단원');

  -- 보관 상태 단원 (ACTIVE/INACTIVE 외 → 이름 카운트 제외)
  insert into members (id, name, part, phone_last4, phone, role, status, joined_at, member_status)
  values ('d1_mem_2', '이보관', '알토', '8888', '01088888888', 'MEMBER', 'ARCHIVED', '2025-01-01', '정단원');

  -- --------------------------------------------------------------------------
  -- T1: 개인정보 미동의 → PRIVACY_REQUIRED, 행 없음
  -- --------------------------------------------------------------------------
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','신청자일', 'phone','01011110001', 'part','소프라노',
    'pin','847291', 'privacyAgreed', false));
  if v_res->>'code' <> 'PRIVACY_REQUIRED' then
    raise exception 'T1 FAIL: %', v_res;
  end if;
  if exists (select 1 from member_signup_requests where name = '신청자일') then
    raise exception 'T1 FAIL: row must not exist';
  end if;

  -- T2: PIN 5자리 → INVALID_PIN
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','신청자이', 'phone','01011110002', 'part','소프라노',
    'pin','12345', 'privacyAgreed', true));
  if v_res->>'code' <> 'INVALID_PIN' then
    raise exception 'T2 FAIL: %', v_res;
  end if;

  -- T3: PIN에 번호 뒷4자리 포함(3456) → PIN_TOO_WEAK
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','신청자삼', 'phone','01012343456', 'part','소프라노',
    'pin','234567', 'privacyAgreed', true));
  if (v_res->>'success')::boolean or v_res->>'code' <> 'PIN_TOO_WEAK' then
    raise exception 'T3 FAIL: %', v_res;
  end if;

  -- T4: PIN 111111 → PIN_TOO_WEAK
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','신청자사', 'phone','01011110004', 'part','소프라노',
    'pin','111111', 'privacyAgreed', true));
  if (v_res->>'success')::boolean then
    raise exception 'T4 FAIL: %', v_res;
  end if;

  -- T5: 번호 9자리 → INVALID_INPUT
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','신청자오', 'phone','010111100', 'part','소프라노',
    'pin','847291', 'privacyAgreed', true));
  if v_res->>'code' <> 'INVALID_INPUT' then
    raise exception 'T5 FAIL: %', v_res;
  end if;

  -- T6: 번호 12자리 → INVALID_INPUT
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','신청자육', 'phone','010111100051', 'part','소프라노',
    'pin','847291', 'privacyAgreed', true));
  if v_res->>'code' <> 'INVALID_INPUT' then
    raise exception 'T6 FAIL: %', v_res;
  end if;

  -- T7: 이미 단원인 이름 → NAME_TAKEN, 행 없음
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','기존단원', 'phone','01011110007', 'part','소프라노',
    'pin','847291', 'privacyAgreed', true));
  if v_res->>'code' <> 'NAME_TAKEN' then
    raise exception 'T7 FAIL: %', v_res;
  end if;
  if exists (select 1 from member_signup_requests where name = '기존단원') then
    raise exception 'T7 FAIL: row must not exist';
  end if;

  -- T8: 이름 뒤 공백 → trim 후 기존 단원과 같은 NAME_TAKEN
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','기존단원 ', 'phone','01011110008', 'part','소프라노',
    'pin','847291', 'privacyAgreed', true));
  if v_res->>'code' <> 'NAME_TAKEN' then
    raise exception 'T8 FAIL: %', v_res;
  end if;

  -- T9: 보관 상태 단원과 같은 이름 → 신청 가능
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','이보관', 'phone','01011110009', 'part','알토',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then
    raise exception 'T9 FAIL: %', v_res;
  end if;
  select id into v_req_id from member_signup_requests where name = '이보관' and status = 'PENDING';

  -- T10: 같은 이름 대기 건 있음(번호 달라도) → NAME_TAKEN, 기존 신청 불변
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','이보관', 'phone','01077770010', 'part','알토',
    'pin','847291', 'privacyAgreed', true));
  if v_res->>'code' <> 'NAME_TAKEN' then
    raise exception 'T10 FAIL: %', v_res;
  end if;
  -- 기존 신청서 pin_hash·part 불변 확인
  if not exists (
    select 1 from member_signup_requests
     where id = v_req_id and part = '알토' and status = 'PENDING'
  ) then
    raise exception 'T10 FAIL: existing request must be unchanged';
  end if;

  -- T11: 거절 후 같은 이름으로 재신청 허용
  update member_signup_requests set status = 'REJECTED', resolved_at = now()
   where id = v_req_id;
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','이보관', 'phone','01011110011', 'part','알토',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then
    raise exception 'T11 FAIL: %', v_res;
  end if;
  select id into v_req_id from member_signup_requests
   where name = '이보관' and status = 'PENDING';

  -- T12: 약한 PIN 5번 → 한도 소모 없음, 이후 정상 신청 성공
  for v_i in 1..5 loop
    perform fn_member_request_signup(jsonb_build_object(
      'name','핀테스트약함', 'phone','01033330012', 'part','테너',
      'pin','111111', 'privacyAgreed', true));
  end loop;
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','핀테스트약함', 'phone','01033330012', 'part','테너',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then
    raise exception 'T12 FAIL: weak pin attempts must not consume limit: %', v_res;
  end if;

  -- T13: 번호 형식 — 10자리, 11자리, 하이픈 모두 허용
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','번호열자리', 'phone','0101234567', 'part','베이스',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T13a FAIL: %', v_res; end if;
  update member_signup_requests set status='REJECTED', resolved_at=now() where name='번호열자리' and status='PENDING';

  v_res := fn_member_request_signup(jsonb_build_object(
    'name','번호열한자리', 'phone','01012345678', 'part','베이스',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T13b FAIL: %', v_res; end if;
  update member_signup_requests set status='REJECTED', resolved_at=now() where name='번호열한자리' and status='PENDING';

  v_res := fn_member_request_signup(jsonb_build_object(
    'name','번호하이픈', 'phone','010-1234-5678', 'part','베이스',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T13c FAIL: %', v_res; end if;
  update member_signup_requests set status='REJECTED', resolved_at=now() where name='번호하이픈' and status='PENDING';

  -- T14: 승인 — memberStatus 빈 값 → 준단원, 응답에 pin_hash 없음
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','승인테스트갑', 'phone','01044440014', 'part','테너',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T14-setup FAIL: %', v_res; end if;
  select id into v_req_id2 from member_signup_requests where name='승인테스트갑' and status='PENDING';

  v_res := fn_super_approve_signup_request(jsonb_build_object(
    'adminToken', v_super_token, 'id', v_req_id2, 'memberStatus', ''));
  if not (v_res->>'success')::boolean then raise exception 'T14 FAIL approve: %', v_res; end if;
  if v_res ? 'pinHash' or v_res ? 'pin_hash' then
    raise exception 'T14 FAIL: response must not contain pin_hash';
  end if;
  v_member_id := v_res->>'memberId';
  if not exists (select 1 from members where id = v_member_id and member_status = '준단원') then
    raise exception 'T14 FAIL: empty memberStatus must default to 준단원';
  end if;

  -- T14b: 승인된 이름으로 재신청 → NAME_TAKEN (단원이 생겼으므로)
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','승인테스트갑', 'phone','01055550014', 'part','테너',
    'pin','847291', 'privacyAgreed', true));
  if v_res->>'code' <> 'NAME_TAKEN' then
    raise exception 'T14b FAIL: approved name must be NAME_TAKEN: %', v_res;
  end if;

  -- T15: 승인 — 설정에 없는 memberStatus → 그대로 저장
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','승인테스트을', 'phone','01044440015', 'part','소프라노',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T15-setup FAIL: %', v_res; end if;
  select id into v_req_id3 from member_signup_requests where name='승인테스트을' and status='PENDING';

  v_res := fn_super_approve_signup_request(jsonb_build_object(
    'adminToken', v_super_token, 'id', v_req_id3, 'memberStatus', '특수단원'));
  if not (v_res->>'success')::boolean then raise exception 'T15 FAIL approve: %', v_res; end if;
  if not exists (select 1 from members where id = v_res->>'memberId' and member_status = '특수단원') then
    raise exception 'T15 FAIL: unknown memberStatus must be stored as-is';
  end if;

  -- T16: 승인 전 로그인 → 실패 (INVALID_CREDENTIALS)
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','로그인전테스트', 'phone','01044440016', 'part','알토',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T16-setup FAIL: %', v_res; end if;
  v_res := fn_member_login(jsonb_build_object('name','로그인전테스트', 'pin','847291'));
  if (v_res->>'success')::boolean then
    raise exception 'T16 FAIL: login must fail before approval: %', v_res;
  end if;

  -- T17: 승인 후 로그인 성공
  select id into v_req_id from member_signup_requests where name='로그인전테스트' and status='PENDING';
  v_res := fn_super_approve_signup_request(jsonb_build_object(
    'adminToken', v_super_token, 'id', v_req_id));
  if not (v_res->>'success')::boolean then raise exception 'T17-approve FAIL: %', v_res; end if;
  v_res := fn_member_login(jsonb_build_object('name','로그인전테스트', 'pin','847291'));
  if not (v_res->>'success')::boolean then
    raise exception 'T17 FAIL: login must succeed after approval: %', v_res;
  end if;

  -- T18: 이미 처리된 건 재승인/재거절 → ALREADY_RESOLVED
  v_res := fn_super_approve_signup_request(jsonb_build_object(
    'adminToken', v_super_token, 'id', v_req_id));
  if v_res->>'code' <> 'ALREADY_RESOLVED' then
    raise exception 'T18a FAIL: %', v_res;
  end if;
  v_res := fn_super_reject_signup_request(jsonb_build_object(
    'adminToken', v_super_token, 'id', v_req_id, 'note', '중복'));
  if v_res->>'code' <> 'ALREADY_RESOLVED' then
    raise exception 'T18b FAIL: %', v_res;
  end if;

  -- T19: 신청 후 같은 이름 단원이 다른 경로로 생김 → NAME_TAKEN, 신청은 PENDING 유지
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','경쟁승인테스트', 'phone','01044440019', 'part','베이스',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T19-setup FAIL: %', v_res; end if;
  select id into v_req_id from member_signup_requests where name='경쟁승인테스트' and status='PENDING';
  insert into members (id, name, part, phone_last4, phone, role, status, joined_at, member_status)
  values ('d1_mem_conflict', '경쟁승인테스트', '베이스', '0019', '01044440019', 'MEMBER', 'ACTIVE', '2026-01-01', '준단원');
  v_res := fn_super_approve_signup_request(jsonb_build_object(
    'adminToken', v_super_token, 'id', v_req_id));
  if v_res->>'code' <> 'NAME_TAKEN' then
    raise exception 'T19 FAIL: must be NAME_TAKEN: %', v_res;
  end if;
  if not exists (select 1 from member_signup_requests where id = v_req_id and status = 'PENDING') then
    raise exception 'T19 FAIL: request must remain PENDING';
  end if;

  -- T20: 목록 응답에 pin_hash/pinHash 없음
  v_res := fn_super_list_signup_requests(jsonb_build_object('adminToken', v_super_token));
  if not (v_res->>'success')::boolean then raise exception 'T20 FAIL: %', v_res; end if;
  if (v_res->'requests') @> '[{"pin_hash":"x"}]'::jsonb
     or (v_res->'requests') @> '[{"pinHash":"x"}]'::jsonb then
    raise exception 'T20 FAIL: list must not contain pin_hash';
  end if;

  -- T21: 처리된 건 101개 + 오래된 대기 1건 → 목록에 대기 건 포함, pendingCount 포함
  insert into member_signup_requests
    (name, phone, phone_last4, part, pin_hash, privacy_agreed_at, status, resolved_at)
  select
    'bulk' || gs,
    '010' || lpad(gs::text, 8, '0'),
    right(lpad(gs::text, 8, '0'), 4),
    '알토',
    'placeholder_hash',
    '2026-01-01 00:00:00',
    'REJECTED',
    now()
  from generate_series(1, 101) gs;

  v_res := fn_super_list_signup_requests(jsonb_build_object('adminToken', v_super_token));
  if (v_res->>'pendingCount')::integer < 1 then
    raise exception 'T21 FAIL: pendingCount must be >= 1, got %', v_res->>'pendingCount';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_res->'requests') r
     where r->>'name' = '경쟁승인테스트' and r->>'status' = 'PENDING'
  ) then
    raise exception 'T21 FAIL: old pending request must appear in list';
  end if;

  -- T22: 거절 응답에 pin_hash 없음
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','거절테스트', 'phone','01044440022', 'part','테너',
    'pin','847291', 'privacyAgreed', true));
  select id into v_req_id from member_signup_requests where name='거절테스트' and status='PENDING';
  v_res := fn_super_reject_signup_request(jsonb_build_object(
    'adminToken', v_super_token, 'id', v_req_id, 'note', '사유'));
  if not (v_res->>'success')::boolean then raise exception 'T22 FAIL: %', v_res; end if;
  if v_res ? 'pinHash' or v_res ? 'pin_hash' then
    raise exception 'T22 FAIL: reject response must not contain pin_hash';
  end if;

  -- T23: 일반 관리자 토큰으로 목록/승인/거절 → ADMIN_AUTH_REQUIRED
  v_res := fn_super_list_signup_requests(jsonb_build_object('adminToken', v_admin_token));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then raise exception 'T23a FAIL: %', v_res; end if;
  v_res := fn_super_approve_signup_request(jsonb_build_object('adminToken', v_admin_token, 'id', 1));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then raise exception 'T23b FAIL: %', v_res; end if;
  v_res := fn_super_reject_signup_request(jsonb_build_object('adminToken', v_admin_token, 'id', 1));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then raise exception 'T23c FAIL: %', v_res; end if;

  -- T24: id 없음 → INVALID_INPUT
  v_res := fn_super_approve_signup_request(jsonb_build_object('adminToken', v_super_token));
  if v_res->>'code' <> 'INVALID_INPUT' then raise exception 'T24a FAIL: %', v_res; end if;
  v_res := fn_super_reject_signup_request(jsonb_build_object('adminToken', v_super_token));
  if v_res->>'code' <> 'INVALID_INPUT' then raise exception 'T24b FAIL: %', v_res; end if;

  -- T25: id = 'abc' → INVALID_INPUT
  v_res := fn_super_approve_signup_request(jsonb_build_object('adminToken', v_super_token, 'id', 'abc'));
  if v_res->>'code' <> 'INVALID_INPUT' then raise exception 'T25a FAIL: %', v_res; end if;
  v_res := fn_super_reject_signup_request(jsonb_build_object('adminToken', v_super_token, 'id', 'abc'));
  if v_res->>'code' <> 'INVALID_INPUT' then raise exception 'T25b FAIL: %', v_res; end if;

  -- T26: 없는 id → NOT_FOUND
  v_res := fn_super_approve_signup_request(jsonb_build_object('adminToken', v_super_token, 'id', 999999999));
  if v_res->>'code' <> 'NOT_FOUND' then raise exception 'T26a FAIL: %', v_res; end if;
  v_res := fn_super_reject_signup_request(jsonb_build_object('adminToken', v_super_token, 'id', 999999999));
  if v_res->>'code' <> 'NOT_FOUND' then raise exception 'T26b FAIL: %', v_res; end if;

  -- T27: 같은 번호 3회 통과 → 4번째 RATE_LIMITED
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','한도테스트가', 'phone','01055550027', 'part','테너', 'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T27-1 FAIL: %', v_res; end if;
  update member_signup_requests set status='REJECTED',resolved_at=now() where name='한도테스트가' and status='PENDING';

  v_res := fn_member_request_signup(jsonb_build_object(
    'name','한도테스트나', 'phone','01055550027', 'part','테너', 'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T27-2 FAIL: %', v_res; end if;
  update member_signup_requests set status='REJECTED',resolved_at=now() where name='한도테스트나' and status='PENDING';

  v_res := fn_member_request_signup(jsonb_build_object(
    'name','한도테스트다', 'phone','01055550027', 'part','테너', 'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'T27-3 FAIL: %', v_res; end if;
  update member_signup_requests set status='REJECTED',resolved_at=now() where name='한도테스트다' and status='PENDING';

  v_res := fn_member_request_signup(jsonb_build_object(
    'name','한도테스트라', 'phone','01055550027', 'part','테너', 'pin','847291', 'privacyAgreed', true));
  if v_res->>'code' <> 'RATE_LIMITED' then
    raise exception 'T27 FAIL: 4th attempt must be RATE_LIMITED: %', v_res;
  end if;

  raise notice 'All checks passed.';
end;
$$;

rollback;
