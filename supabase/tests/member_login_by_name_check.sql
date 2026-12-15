-- ==============================================================================
-- Moonchoir Rollbook — Plan 26c T1 Verification
-- (supabase/tests/member_login_by_name_check.sql)
--
-- 롤백 트랜잭션으로 실행.
-- - 내부 헬퍼 fn_member_name_count 권한 차단
-- - R4-1 ~ R4-4: 이름+PIN 로그인 (공백/전화 무시, 통일 문구, 동명이인 2명·ACTIVE+INACTIVE·ACTIVE+MERGED, 잠금·초기화 순서)
-- - R5-1 ~ R5-4: 열린 모드 claim 시도 제한(claim_name:<trim(이름)> 5회/15분), IDENTITY_MISMATCH 동일 문구, 성공 시 정리
-- - R6-1 ~ R6-2: 가입 NAME_TAKEN 통일(번호 같음/다름, INACTIVE 포함, used_count 0), 개명 NAME_TAKEN(DUPLICATE_MEMBER 뒤)
-- - R7-1: session_check 본인 phone 반환 + 다른 공개 RPC 응답 키에 phone 없음
-- - R8-1: fn_update_member__body gender 저장 (빈 값·공백·키 없음은 기존 값 유지)
-- ==============================================================================
begin;

do $$
declare
  v_super_token text := 'p26c_t1_super_token_32chars_min_ok';
  v_res jsonb;
  v_res_a jsonb;
  v_res_b jsonb;
  v_tok text;
  v_invite text;
  v_code text;
  v_used_count integer;
  v_cnt integer;
  v_gender text;
begin
  -- 0. 내부 헬퍼 fn_member_name_count 권한 차단 확인
  if has_function_privilege('anon', 'fn_member_name_count(text, text)', 'execute')
     or has_function_privilege('authenticated', 'fn_member_name_count(text, text)', 'execute') then
    raise exception 'T1-PRIV FAIL: fn_member_name_count must be revoked from anon/authenticated';
  end if;

  insert into admin_sessions (token_hash, tier, expires_at)
  values (fn_admin_token_hash(v_super_token), 'super', now() + interval '1 hour');

  insert into app_config (key, value) values ('memberClaimMode', 'open')
  on conflict (key) do update set value = excluded.value;

  -- 단원 시드
  insert into members (id, name, part, phone, phone_last4, status, gender) values
    ('p26c_1', '홍길동씨', '테너', '010-1111-1111', '1111', 'ACTIVE', '남성'),
    ('p26c_2', '김영희씨', '소프라노', '010-2222-2222', '2222', 'ACTIVE', ''),
    ('p26c_3', '박민수씨', '베이스', '010-3333-3333', '3333', 'INACTIVE', ''),
    ('p26c_4', '동명이인A', '알토', '010-4444-1111', '1111', 'ACTIVE', ''),
    ('p26c_5', '동명이인A', '알토', '010-4444-2222', '2222', 'ACTIVE', ''),
    ('p26c_6', '동명이인B', '테너', '010-5555-1111', '1111', 'ACTIVE', ''),
    ('p26c_7', '동명이인B', '테너', '010-5555-2222', '2222', 'INACTIVE', ''),
    ('p26c_8', '병합생존', '소프라노', '010-6666-1111', '1111', 'ACTIVE', ''),
    ('p26c_9', '병합생존', '소프라노', '010-6666-2222', '2222', 'MERGED', ''),
    ('p26c_10', '초기화대상', '베이스', '010-7777-1111', '1111', 'ACTIVE', ''),
    ('p26c_11', '미설정단원', '알토', '010-8888-1111', '1111', 'ACTIVE', '');

  insert into member_credentials (member_id, pin_hash, pin_set_at, pin_must_reset) values
    ('p26c_1', crypt('135790', gen_salt('bf', 10)), '2026-12-15 10:00:00', false),
    ('p26c_4', crypt('135790', gen_salt('bf', 10)), '2026-12-15 10:00:00', false),
    ('p26c_5', crypt('246810', gen_salt('bf', 10)), '2026-12-15 10:00:00', false),
    ('p26c_6', crypt('135790', gen_salt('bf', 10)), '2026-12-15 10:00:00', false),
    ('p26c_8', crypt('135790', gen_salt('bf', 10)), '2026-12-15 10:00:00', false),
    ('p26c_10', '', '', true);

  -- --------------------------------------------------------------------------
  -- R4-1: 이름+PIN만 로그인, 앞뒤 공백·전화 무시
  -- --------------------------------------------------------------------------
  v_res := fn_member_login(jsonb_build_object('name', '홍길동씨', 'pin', '135790'));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'R4-1(name only) FAIL: %', v_res;
  end if;
  -- R7-1: 로그인 응답 키에 phone 없음
  if (v_res->'member') ? 'phone' then
    raise exception 'R7-1(login) FAIL: login response must not include phone key: %', v_res;
  end if;

  v_res := fn_member_login(jsonb_build_object('name', ' 홍길동씨 ', 'phone', '010-9999-9999', 'pin', '135790'));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'R4-1(whitespace+ignored phone) FAIL: %', v_res;
  end if;
  v_tok := v_res->>'token';

  -- --------------------------------------------------------------------------
  -- R4-2: 입력 위반·없는 이름·틀린 PIN·PIN 미설정 → 모두 같은 INVALID_CREDENTIALS 문구
  -- --------------------------------------------------------------------------
  v_res_a := fn_member_login(jsonb_build_object('name', '', 'pin', '135790'));
  v_res_b := fn_member_login(jsonb_build_object('name', '없는단원명', 'pin', '135790'));
  if v_res_a->>'code' <> 'INVALID_CREDENTIALS'
     or v_res_a->>'message' <> '이름 또는 PIN이 일치하지 않습니다.'
     or v_res_a <> v_res_b then
    raise exception 'R4-2(input/missing) FAIL: a=% b=%', v_res_a, v_res_b;
  end if;

  v_res_b := fn_member_login(jsonb_build_object('name', '홍길동씨', 'pin', '246810'));
  if v_res_b <> v_res_a then
    raise exception 'R4-2(wrong pin) FAIL: %', v_res_b;
  end if;

  v_res_b := fn_member_login(jsonb_build_object('name', '미설정단원', 'pin', '135790'));
  if v_res_b <> v_res_a then
    raise exception 'R4-2(unset pin) FAIL: %', v_res_b;
  end if;

  -- --------------------------------------------------------------------------
  -- R4-3: 동명이인 2명 이상(ACTIVE+ACTIVE, ACTIVE+INACTIVE) → 잠금/초기화보다 먼저 R4-2
  --       ACTIVE+MERGED → 개수 1이라 ACTIVE 성공
  -- --------------------------------------------------------------------------
  -- p26c_4에 5회 실패를 먼저 시드해도 동명이인 2명이면 PIN_LOCKED가 새지 않아야 함
  for i in 1..5 loop
    perform fn_auth_record_failure('member:p26c_4');
  end loop;
  v_res := fn_member_login(jsonb_build_object('name', '동명이인A', 'pin', '135790'));
  if v_res <> v_res_a then
    raise exception 'R4-3(2 ACTIVE + locked) FAIL: expected R4-2, got %', v_res;
  end if;
  v_res := fn_member_login(jsonb_build_object('name', '동명이인A', 'pin', '246810'));
  if v_res <> v_res_a then
    raise exception 'R4-3(2 ACTIVE second) FAIL: expected R4-2, got %', v_res;
  end if;

  v_res := fn_member_login(jsonb_build_object('name', '동명이인B', 'pin', '135790'));
  if v_res <> v_res_a then
    raise exception 'R4-3(ACTIVE+INACTIVE) FAIL: expected R4-2, got %', v_res;
  end if;

  v_res := fn_member_login(jsonb_build_object('name', '병합생존', 'pin', '135790'));
  if coalesce((v_res->>'success')::boolean, false) is not true or v_res->'member'->>'id' <> 'p26c_8' then
    raise exception 'R4-3(ACTIVE+MERGED) FAIL: expected p26c_8 success, got %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- R4-4: 개수 1일 때 잠금(5회) 및 PIN_RESET_REQUIRED
  -- --------------------------------------------------------------------------
  for i in 1..5 loop
    perform fn_member_login(jsonb_build_object('name', '병합생존', 'pin', '999999'));
  end loop;
  v_res := fn_member_login(jsonb_build_object('name', '병합생존', 'pin', '135790'));
  if v_res->>'code' <> 'PIN_LOCKED' then
    raise exception 'R4-4(locked) FAIL: %', v_res;
  end if;

  v_res := fn_member_login(jsonb_build_object('name', '초기화대상', 'pin', '135790'));
  if v_res->>'code' <> 'PIN_RESET_REQUIRED' then
    raise exception 'R4-4(reset required) FAIL: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- R5-1 ~ R5-4: 열린 모드 claim 시도 제한(claim_name:<trim(이름)>) + IDENTITY_MISMATCH
  -- --------------------------------------------------------------------------
  v_res_a := fn_member_claim_pin(jsonb_build_object(
    'name', '없는이름claim', 'phone', '010-9999-9999', 'pin', '246810', 'privacyAgreed', true
  ));
  v_res_b := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희씨', 'phone', '010-2222-2220', 'pin', '246810', 'privacyAgreed', true
  ));
  if v_res_a->>'code' <> 'IDENTITY_MISMATCH'
     or v_res_a->>'message' <> '이름 또는 전화번호가 맞지 않습니다.'
     or v_res_a <> v_res_b then
    raise exception 'R5-2 FAIL: a=% b=%', v_res_a, v_res_b;
  end if;

  -- 3회 추가 실패 (김영희씨 총 4회) 후 5번째 성공 + 실패 기록 정리
  for i in 1..3 loop
    perform fn_member_claim_pin(jsonb_build_object(
      'name', '김영희씨', 'phone', '010-2222-2220', 'pin', '246810', 'privacyAgreed', true
    ));
  end loop;
  -- PIN_TOO_WEAK는 실패로 기록하지 않음 (R5-3)
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희씨', 'phone', '010-2222-2222', 'pin', '123456', 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'PIN_TOO_WEAK' then
    raise exception 'R5-3(weak pin) FAIL: %', v_res;
  end if;
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희씨', 'phone', '010-2222-2222', 'pin', '246810', 'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'R5-1(5th success) FAIL: %', v_res;
  end if;
  if (v_res->'member') ? 'phone' then
    raise exception 'R7-1(claim) FAIL: claim response must not include phone key: %', v_res;
  end if;
  select count(*) into v_cnt from auth_failures where kind = 'claim_name:김영희씨';
  if v_cnt <> 0 then
    raise exception 'R5-3(clear) FAIL: claim_name failures must be cleared on success (cnt=%)', v_cnt;
  end if;

  -- 5회 실패 후 올바른 번호도 RATE_LIMITED
  for i in 1..5 loop
    perform fn_member_claim_pin(jsonb_build_object(
      'name', '미설정단원', 'phone', '010-8888-0000', 'pin', '246810', 'privacyAgreed', true
    ));
  end loop;
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '미설정단원', 'phone', '010-8888-1111', 'pin', '246810', 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'RATE_LIMITED'
     or v_res->>'message' <> '시도가 너무 많습니다. 15분 후 다시 시도해 주세요.' then
    raise exception 'R5-1(locked) FAIL: %', v_res;
  end if;

  -- R5-4: 초기화된 단원 + 올바른 코드 → 성공
  v_res := fn_super_issue_claim_code(jsonb_build_object('adminToken', v_super_token, 'memberId', 'p26c_10'));
  v_code := v_res->>'claimCode';
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '초기화대상', 'phone', '010-7777-1111', 'pin', '246810', 'claimCode', v_code, 'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'R5-4 FAIL: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- R6-1: 회원가입 NAME_TAKEN 통일 (같은 번호/다른 번호/INACTIVE 모두 동일, used_count 0)
  -- --------------------------------------------------------------------------
  v_res := fn_super_create_invite_code(jsonb_build_object('adminToken', v_super_token, 'maxUses', 1));
  v_invite := v_res->>'inviteCode';

  v_res_a := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite, 'name', '홍길동씨', 'phone', '010-1111-1111',
    'part', '테너', 'pin', '246810', 'privacyAgreed', true
  ));
  v_res_b := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite, 'name', '홍길동씨', 'phone', '010-9999-8888',
    'part', '테너', 'pin', '246810', 'privacyAgreed', true
  ));
  if v_res_a->>'code' <> 'NAME_TAKEN'
     or v_res_a->>'message' <> '같은 이름의 단원이 이미 있습니다. 운영진에게 문의해 주세요.'
     or (v_res_a ? 'existingMemberId')
     or v_res_a <> v_res_b then
    raise exception 'R6-1(same/diff phone) FAIL: a=% b=%', v_res_a, v_res_b;
  end if;

  v_res := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite, 'name', '박민수씨', 'phone', '010-9999-7777',
    'part', '베이스', 'pin', '246810', 'privacyAgreed', true
  ));
  if v_res <> v_res_a then
    raise exception 'R6-1(INACTIVE) FAIL: %', v_res;
  end if;

  select used_count into v_used_count from member_invite_codes where code_hash = fn_member_token_hash(v_invite);
  if v_used_count <> 0 then
    raise exception 'R6-1(used_count) FAIL: expected 0, got %', v_used_count;
  end if;

  -- 정상 가입 시 응답에 phone 키 없음 (R7-1)
  v_res := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite, 'name', '완전새이름', 'phone', '010-9090-1212',
    'part', '소프라노', 'pin', '246810', 'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true or (v_res->'member') ? 'phone' then
    raise exception 'R6-1/R7-1(signup ok) FAIL: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- R6-2: update_profile 이름 그대로 성공, 같은 이름+같은 번호 DUPLICATE_MEMBER, 같은 이름+다른 번호 NAME_TAKEN
  -- --------------------------------------------------------------------------
  v_res := fn_member_update_profile(jsonb_build_object('memberToken', v_tok, 'name', '홍길동씨', 'gender', '남성'));
  if coalesce((v_res->>'success')::boolean, false) is not true or (v_res->'member') ? 'phone' then
    raise exception 'R6-2(keep name) FAIL: %', v_res;
  end if;

  v_res := fn_member_update_profile(jsonb_build_object('memberToken', v_tok, 'name', '김영희씨', 'phone', '010-2222-2222'));
  if v_res->>'code' <> 'DUPLICATE_MEMBER' then
    raise exception 'R6-2(same name+phone -> DUPLICATE_MEMBER) FAIL: %', v_res;
  end if;

  v_res := fn_member_update_profile(jsonb_build_object('memberToken', v_tok, 'name', '김영희씨'));
  if v_res->>'code' <> 'NAME_TAKEN'
     or v_res->>'message' <> '같은 이름의 단원이 이미 있습니다. 운영진에게 문의해 주세요.' then
    raise exception 'R6-2(same name+diff phone -> NAME_TAKEN) FAIL: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- R7-1: fn_member_session_check 본인 phone 반환, 잘못된 토큰은 MEMBER_AUTH_REQUIRED(phone 없음)
  -- --------------------------------------------------------------------------
  v_res := fn_member_session_check(jsonb_build_object('memberToken', v_tok));
  if coalesce((v_res->>'success')::boolean, false) is not true
     or v_res->'member'->>'phone' <> '010-1111-1111' then
    raise exception 'R7-1(valid session) FAIL: %', v_res;
  end if;

  v_res := fn_member_session_check(jsonb_build_object('memberToken', 'invalid_token_xyz'));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' or (v_res ? 'member') then
    raise exception 'R7-1(invalid session) FAIL: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- R8-1: fn_update_member__body gender 저장 (빈 값·공백·키 없음은 기존 값 유지)
  -- --------------------------------------------------------------------------
  perform fn_update_member__body(jsonb_build_object('id', 'p26c_2', 'gender', '여성'));
  select gender into v_gender from members where id = 'p26c_2';
  if v_gender <> '여성' then
    raise exception 'R8-1(save) FAIL: expected 여성, got %', v_gender;
  end if;

  perform fn_update_member__body(jsonb_build_object('id', 'p26c_2', 'gender', ''));
  select gender into v_gender from members where id = 'p26c_2';
  if v_gender <> '여성' then
    raise exception 'R8-1(empty) FAIL: empty string overwrote gender=%', v_gender;
  end if;

  perform fn_update_member__body(jsonb_build_object('id', 'p26c_2', 'gender', '   '));
  select gender into v_gender from members where id = 'p26c_2';
  if v_gender <> '여성' then
    raise exception 'R8-1(whitespace) FAIL: whitespace overwrote gender=%', v_gender;
  end if;

  perform fn_update_member__body(jsonb_build_object('id', 'p26c_2', 'part', '알토'));
  select gender into v_gender from members where id = 'p26c_2';
  if v_gender <> '여성' then
    raise exception 'R8-1(omitted) FAIL: omitted key overwrote gender=%', v_gender;
  end if;
end $$;

rollback;
