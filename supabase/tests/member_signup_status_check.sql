-- ==============================================================================
-- 가입 신청 상태 조회(fn_member_signup_status) 검증. 롤백 트랜잭션 안에서 실행.
-- ==============================================================================
begin;

do $$
declare
  v_super_token text := repeat('f', 64);
  v_res         jsonb;
  v_id          bigint;
  v_i           integer;
begin
  insert into admin_sessions (token_hash, tier, expires_at) values
    (fn_admin_token_hash(v_super_token), 'super', now() + interval '1 hour');

  -- 대기 중 신청
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','상태확인자', 'phone','01077770001', 'part','알토',
    'pin','847291', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'S0 FAIL: %', v_res; end if;
  select id into v_id from member_signup_requests where name = '상태확인자';

  -- S1: 맞는 이름+비밀번호 → PENDING
  v_res := fn_member_signup_status('{"name":"상태확인자","pin":"847291"}'::jsonb);
  if not (v_res->>'success')::boolean or v_res->>'status' <> 'PENDING' then
    raise exception 'S1 FAIL: %', v_res;
  end if;
  if v_res::text like '%pin_hash%' or v_res::text like '%pinHash%' or v_res::text like '%$2%' then
    raise exception 'S1 FAIL: response must not expose pin hash: %', v_res;
  end if;

  -- S2: 틀린 비밀번호 → NOT_FOUND (신청 존재 여부를 알려 주지 않는다)
  v_res := fn_member_signup_status('{"name":"상태확인자","pin":"111222"}'::jsonb);
  if (v_res->>'success')::boolean or v_res->>'code' <> 'NOT_FOUND' then
    raise exception 'S2 FAIL: %', v_res;
  end if;

  -- S3: 없는 이름 → 같은 NOT_FOUND
  v_res := fn_member_signup_status('{"name":"없는사람","pin":"847291"}'::jsonb);
  if (v_res->>'success')::boolean or v_res->>'code' <> 'NOT_FOUND' then
    raise exception 'S3 FAIL: %', v_res;
  end if;

  -- S4: 비밀번호 형식 오류·빈 이름 → NOT_FOUND
  v_res := fn_member_signup_status('{"name":"상태확인자","pin":"12"}'::jsonb);
  if v_res->>'code' <> 'NOT_FOUND' then raise exception 'S4a FAIL: %', v_res; end if;
  v_res := fn_member_signup_status('{"name":"","pin":"847291"}'::jsonb);
  if v_res->>'code' <> 'NOT_FOUND' then raise exception 'S4b FAIL: %', v_res; end if;

  -- S5: 거절 후 → REJECTED + 사유
  v_res := fn_super_reject_signup_request(jsonb_build_object('adminToken', v_super_token, 'id', v_id, 'note', '중복 신청'));
  if not (v_res->>'success')::boolean then raise exception 'S5-reject FAIL: %', v_res; end if;
  v_res := fn_member_signup_status('{"name":"상태확인자","pin":"847291"}'::jsonb);
  if not (v_res->>'success')::boolean or v_res->>'status' <> 'REJECTED' or v_res->>'note' <> '중복 신청' then
    raise exception 'S5 FAIL: %', v_res;
  end if;

  -- S6: 같은 이름으로 다시 신청(다른 비밀번호) → 최근 신청 기준, 이전 비밀번호로는 이전 건(REJECTED)
  v_res := fn_member_request_signup(jsonb_build_object(
    'name','상태확인자', 'phone','01077770001', 'part','알토',
    'pin','361842', 'privacyAgreed', true));
  if not (v_res->>'success')::boolean then raise exception 'S6-setup FAIL: %', v_res; end if;
  v_res := fn_member_signup_status('{"name":"상태확인자","pin":"361842"}'::jsonb);
  if v_res->>'status' <> 'PENDING' then raise exception 'S6a FAIL: %', v_res; end if;
  v_res := fn_member_signup_status('{"name":"상태확인자","pin":"847291"}'::jsonb);
  if v_res->>'status' <> 'REJECTED' then raise exception 'S6b FAIL: %', v_res; end if;

  -- S7: 틀린 조회 5회 뒤 → RATE_LIMITED
  for v_i in 1..5 loop
    perform fn_member_signup_status('{"name":"반복조회","pin":"847291"}'::jsonb);
  end loop;
  v_res := fn_member_signup_status('{"name":"반복조회","pin":"847291"}'::jsonb);
  if v_res->>'code' <> 'RATE_LIMITED' then raise exception 'S7 FAIL: %', v_res; end if;

  -- S8: anon이 함수는 실행할 수 있고 테이블은 읽을 수 없다
  if not has_function_privilege('anon', 'fn_member_signup_status(jsonb)', 'execute') then
    raise exception 'S8 FAIL: anon must execute fn_member_signup_status';
  end if;
  if has_table_privilege('anon', 'member_signup_requests', 'select') then
    raise exception 'S8 FAIL: anon must not select member_signup_requests';
  end if;

  raise notice 'member_signup_status_check: all passed';
end;
$$;

rollback;
