-- ==============================================================================
-- Moonchoir Rollbook — Plan 26b T3, T4, T5 Verification
-- (supabase/tests/member_auth_hardening_check.sql)
--
-- 롤백 트랜잭션으로 실행.
-- - T3: R2-1 ~ R2-6, 코드 5회 폐기 기존 동작
-- - T4: §4-C 예시표 13행 전부, R3-1 ~ R3-4, 순서 3종(claim/signup/update_profile)
-- - T5(26c T1): 20261215020000_member_claim_code_only.sql 삭제로 롤백 트랜잭션에서 code_only 직접 설정
-- ==============================================================================
begin;

-- ------------------------------------------------------------------------------
-- 1. 내부 헬퍼 권한 차단 확인
-- ------------------------------------------------------------------------------
do $$
begin
  if has_function_privilege('anon', 'fn_pin_policy_violation(text, text)', 'execute')
     or has_function_privilege('authenticated', 'fn_pin_policy_violation(text, text)', 'execute')
     or has_function_privilege('anon', 'fn_pin_policy_error(text)', 'execute')
     or has_function_privilege('authenticated', 'fn_pin_policy_error(text)', 'execute') then
    raise exception 'T4-PRIV FAIL: PIN policy helpers must be revoked from anon/authenticated';
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- 2. T4: §4-C 예시표 전 행 검증 (fn_pin_policy_violation)
-- ------------------------------------------------------------------------------
do $$
declare
  v_got text;
begin
  -- 통과
  if fn_pin_policy_violation('135790', '2222') is not null then
    raise exception 'T4-EX1 FAIL: 135790/2222 must pass';
  end if;
  -- ALL_SAME (P1이 P3보다 먼저)
  v_got := fn_pin_policy_violation('000000', '2222');
  if v_got <> 'ALL_SAME' then
    raise exception 'T4-EX2 FAIL: expected ALL_SAME, got %', v_got;
  end if;
  -- SEQUENTIAL 오름
  v_got := fn_pin_policy_violation('123456', '2222');
  if v_got <> 'SEQUENTIAL' then
    raise exception 'T4-EX3 FAIL: expected SEQUENTIAL, got %', v_got;
  end if;
  -- SEQUENTIAL 내림
  v_got := fn_pin_policy_violation('654321', '2222');
  if v_got <> 'SEQUENTIAL' then
    raise exception 'T4-EX4 FAIL: expected SEQUENTIAL, got %', v_got;
  end if;
  -- SEQUENTIAL 0 시작 오름
  v_got := fn_pin_policy_violation('012345', '2222');
  if v_got <> 'SEQUENTIAL' then
    raise exception 'T4-EX5 FAIL: expected SEQUENTIAL, got %', v_got;
  end if;
  -- 9->0 통과
  if fn_pin_policy_violation('789012', '2222') is not null then
    raise exception 'T4-EX6 FAIL: 789012/2222 must pass';
  end if;
  -- 0->9 통과
  if fn_pin_policy_violation('321098', '2222') is not null then
    raise exception 'T4-EX7 FAIL: 321098/2222 must pass';
  end if;
  -- REPEATED_BLOCK ababab
  v_got := fn_pin_policy_violation('121212', '2222');
  if v_got <> 'REPEATED_BLOCK' then
    raise exception 'T4-EX8 FAIL: expected REPEATED_BLOCK, got %', v_got;
  end if;
  -- REPEATED_BLOCK abcabc
  v_got := fn_pin_policy_violation('123123', '2222');
  if v_got <> 'REPEATED_BLOCK' then
    raise exception 'T4-EX9 FAIL: expected REPEATED_BLOCK, got %', v_got;
  end if;
  -- CONTAINS_PHONE_LAST4 뒤
  v_got := fn_pin_policy_violation('372222', '2222');
  if v_got <> 'CONTAINS_PHONE_LAST4' then
    raise exception 'T4-EX10 FAIL: expected CONTAINS_PHONE_LAST4, got %', v_got;
  end if;
  -- CONTAINS_PHONE_LAST4 앞
  v_got := fn_pin_policy_violation('222219', '2222');
  if v_got <> 'CONTAINS_PHONE_LAST4' then
    raise exception 'T4-EX11 FAIL: expected CONTAINS_PHONE_LAST4, got %', v_got;
  end if;
  -- P4 건너뜀 (빈 값 / 0000 / ---- / 12)
  if fn_pin_policy_violation('135790', '') is not null
     or fn_pin_policy_violation('135790', '0000') is not null
     or fn_pin_policy_violation('135790', '----') is not null
     or fn_pin_policy_violation('135790', '12') is not null then
    raise exception 'T4-EX12 FAIL: invalid/unset p_last4 must skip P4';
  end if;
  -- 901234 / 1234 -> P2 아님, P4 걸림
  v_got := fn_pin_policy_violation('901234', '1234');
  if v_got <> 'CONTAINS_PHONE_LAST4' then
    raise exception 'T4-EX13 FAIL: expected CONTAINS_PHONE_LAST4, got %', v_got;
  end if;
end $$;

-- ------------------------------------------------------------------------------
-- 3. T5 파일 \ir 적용 → 코드 전용 모드 동작 검증 + T3/T4 시나리오
-- ------------------------------------------------------------------------------
insert into app_config (key, value) values ('memberClaimMode', 'code_only')
on conflict (key) do update set value = excluded.value;

do $$
declare
  v_super_token text := 'p26b_h_super_token_32chars_min_ok';
  v_res jsonb;
  v_res_a jsonb;
  v_res_b jsonb;
  v_res_c jsonb;
  v_code text;
  v_code_pin_set text;
  v_invite_code text;
  v_member_token text;
  v_used_count integer;
  v_used_at timestamptz;
  v_failed_attempts integer;
  v_cnt integer;
begin
  insert into admin_sessions (token_hash, tier, expires_at)
  values (fn_admin_token_hash(v_super_token), 'super', now() + interval '1 hour');

  insert into app_config (key, value) values ('memberAuthEnforced', 'false')
  on conflict (key) do update set value = excluded.value;

  -- 테스트 단원 시드
  insert into members (id, name, part, phone, phone_last4, status) values
    ('p26b_h1', '김영희', '소프라노', '010-2222-2222', '2222', 'ACTIVE'),
    ('p26b_h2', '이미핀', '테너', '010-3333-3333', '3333', 'ACTIVE'),
    ('p26b_h3', '리셋단원', '알토', '010-4444-4444', '4444', 'ACTIVE'),
    ('p26b_h4', '레거시핀', '베이스', '010-6666-6666', '6666', 'ACTIVE'),
    ('p26b_h5', '뒷자리만', '테너', '', '5555', 'ACTIVE');

  -- p26b_h2: 이미 PIN 있음 (초기화 아님)
  insert into member_credentials (member_id, pin_hash, pin_set_at, pin_must_reset)
  values ('p26b_h2', crypt('135790', gen_salt('bf', 10)), '2026-12-01 10:00:00', false);

  -- p26b_h3: pin_must_reset = true
  insert into member_credentials (member_id, pin_hash, pin_set_at, pin_must_reset)
  values ('p26b_h3', '', '', true);

  -- p26b_h4: 예전에 약한 PIN(654321)으로 만든 계정 (R3-4 로그인 허용 확인)
  insert into member_credentials (member_id, pin_hash, pin_set_at, pin_must_reset)
  values ('p26b_h4', crypt('654321', gen_salt('bf', 10)), '2026-12-01 10:00:00', false);

  -- T5 + R2-1: 없는 번호/있는 번호 + 코드 없음 → 동일한 CLAIM_CODE_REQUIRED
  v_res_a := fn_member_claim_pin(jsonb_build_object(
    'name', '없는사람', 'phone', '010-9999-9999', 'pin', '135790', 'privacyAgreed', true
  ));
  v_res_b := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희', 'phone', '010-2222-2222', 'pin', '135790', 'privacyAgreed', true
  ));
  if v_res_a->>'code' <> 'CLAIM_CODE_REQUIRED' or v_res_a <> v_res_b then
    raise exception 'R2-1(no code) FAIL: a=% b=%', v_res_a, v_res_b;
  end if;

  -- R2-1: 유효 코드 + 이미 PIN이 있는 단원(초기화 아님) → PIN_ALREADY_SET (기존 PIN 미덮어쓰기)
  v_res := fn_super_issue_claim_code(jsonb_build_object('adminToken', v_super_token, 'memberId', 'p26b_h2'));
  v_code_pin_set := v_res->>'claimCode';
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '이미핀', 'phone', '010-3333-3333', 'pin', '246802', 'claimCode', v_code_pin_set, 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'PIN_ALREADY_SET' then
    raise exception 'R2-1(already set) FAIL: expected PIN_ALREADY_SET, got %', v_res;
  end if;

  -- R2-2: 없는 번호+코드 / 있는 번호+틀린 코드 / 있는 번호+만료 코드 → 글자까지 같은 응답
  v_res := fn_super_issue_claim_code(jsonb_build_object('adminToken', v_super_token, 'memberId', 'p26b_h1'));
  v_code := v_res->>'claimCode';

  v_res_a := fn_member_claim_pin(jsonb_build_object(
    'name', '없는사람', 'phone', '010-8888-0001', 'pin', '135790', 'claimCode', '123456', 'privacyAgreed', true
  ));
  v_res_b := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희', 'phone', '010-2222-2222', 'pin', '135790', 'claimCode', '000000', 'privacyAgreed', true
  ));
  -- 만료 코드 시드 (p26b_h3)
  insert into member_claim_codes (member_id, code_hash, expires_at)
  values ('p26b_h3', fn_member_token_hash('111222'), now() - interval '1 minute');
  v_res_c := fn_member_claim_pin(jsonb_build_object(
    'name', '리셋단원', 'phone', '010-4444-4444', 'pin', '135790', 'claimCode', '111222', 'privacyAgreed', true
  ));

  if v_res_a->>'code' <> 'CLAIM_CODE_INVALID'
     or v_res_a->>'message' <> '인증 코드가 일치하지 않거나 만료되었습니다. 운영진에게 새 코드를 요청해 주세요.'
     or v_res_a <> v_res_b or v_res_b <> v_res_c then
    raise exception 'R2-2 FAIL: responses differ: a=% b=% c=%', v_res_a, v_res_b, v_res_c;
  end if;

  -- R2-3: 4회 실패 후 5번째 성공 (p26b_h1은 위에서 이미 1회 실패 → 3회 추가해 총 4회)
  for i in 1..3 loop
    v_res := fn_member_claim_pin(jsonb_build_object(
      'name', '김영희', 'phone', '010-2222-2222', 'pin', '135790', 'claimCode', '000000', 'privacyAgreed', true
    ));
    if v_res->>'code' <> 'CLAIM_CODE_INVALID' then
      raise exception 'R2-3(4fail) FAIL on %: %', i, v_res;
    end if;
  end loop;

  -- R3-1, R3-2, R3-3(claim): 약한 PIN 10번 시도해도 잠금에 기여 안 하고 코드 미소모
  for i in 1..10 loop
    v_res := fn_member_claim_pin(jsonb_build_object(
      'name', '김영희', 'phone', '010-2222-2222', 'pin', '222219', 'claimCode', v_code, 'privacyAgreed', true
    ));
    if v_res->>'code' <> 'PIN_TOO_WEAK'
       or v_res->>'message' <> '전화번호 뒷자리가 들어간 PIN은 사용할 수 없습니다.' then
      raise exception 'R3-1/R3-2(P4) FAIL on %: %', i, v_res;
    end if;
  end loop;
  -- P1~P3 문구 확인
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희', 'phone', '010-2222-2222', 'pin', '123456', 'claimCode', v_code, 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'PIN_TOO_WEAK'
     or v_res->>'message' <> '너무 쉬운 PIN은 사용할 수 없습니다. 다른 번호를 입력해 주세요.' then
    raise exception 'R3-1(P1-P3) FAIL: %', v_res;
  end if;
  -- 코드 미소모 확인
  select used_at into v_used_at from member_claim_codes where member_id = 'p26b_h1' order by created_at desc limit 1;
  if v_used_at is not null then
    raise exception 'R3-3(claim) FAIL: claim code must not be consumed on PIN_TOO_WEAK';
  end if;

  -- 이제 올바른 PIN으로 5번째 성공!
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희', 'phone', '010-2222-2222', 'pin', '135790', 'claimCode', v_code, 'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'R2-3/R3-2(success after 4 fail + 10 weak) FAIL: %', v_res;
  end if;
  v_member_token := v_res->>'token';

  -- R2-3: 5회 실패 후 올바른 코드 → RATE_LIMITED + 잠긴 상태에서 코드 없이 호출해도 RATE_LIMITED
  v_res := fn_super_issue_claim_code(jsonb_build_object('adminToken', v_super_token, 'memberId', 'p26b_h3'));
  v_code := v_res->>'claimCode';
  -- p26b_h3은 위 R2-2에서 1회 실패 기록이 이미 있으므로 정리 후 정확히 5회 테스트
  delete from auth_failures where kind = 'claim_code:01044444444';
  for i in 1..5 loop
    v_res := fn_member_claim_pin(jsonb_build_object(
      'name', '리셋단원', 'phone', '010-4444-4444', 'pin', '135790', 'claimCode', '999999', 'privacyAgreed', true
    ));
    if v_res->>'code' <> 'CLAIM_CODE_INVALID' then
      raise exception 'R2-3(5fail) FAIL on %: %', i, v_res;
    end if;
  end loop;
  -- 코드 자체도 5회 실패로 폐기 확인
  select failed_attempts into v_failed_attempts from member_claim_codes where member_id = 'p26b_h3' and code_hash = fn_member_token_hash(v_code) order by id desc limit 1;
  if v_failed_attempts < 5 then
    raise exception 'T3-CODE-EXPIRE FAIL: expected failed_attempts>=5, got %', v_failed_attempts;
  end if;
  -- 5회 실패 후 잠금 상태에서 올바른 코드 → RATE_LIMITED
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '리셋단원', 'phone', '010-4444-4444', 'pin', '135790', 'claimCode', v_code, 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'RATE_LIMITED' then
    raise exception 'R2-3(locked with code) FAIL: %', v_res;
  end if;
  -- 잠금 상태에서 코드 없이 호출해도 RATE_LIMITED (4번이 5번보다 앞)
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '리셋단원', 'phone', '010-4444-4444', 'pin', '135790', 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'RATE_LIMITED' then
    raise exception 'R2-3(locked without code) FAIL: %', v_res;
  end if;

  -- R2-4 & R2-5: open 모드 (Plan 26c R5-2: 없는 사람 → IDENTITY_MISMATCH)
  update app_config set value = 'open' where key = 'memberClaimMode';
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '없는사람', 'phone', '010-9999-9999', 'pin', '135790', 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'IDENTITY_MISMATCH' then
    raise exception 'R2-4/R5-2 FAIL: open + nonexistent must return IDENTITY_MISMATCH, got %', v_res;
  end if;
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '리셋단원', 'phone', '010-4444-4444', 'pin', '135790', 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'CLAIM_CODE_REQUIRED' then
    raise exception 'R2-5 FAIL: open + pin_must_reset + no code must return CLAIM_CODE_REQUIRED, got %', v_res;
  end if;

  -- R3-3(signup): 약한 PIN + 올바른 초대 코드 → PIN_TOO_WEAK, used_count 그대로 0
  v_res := fn_super_create_invite_code(jsonb_build_object('adminToken', v_super_token, 'maxUses', 1));
  v_invite_code := v_res->>'inviteCode';
  v_res := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite_code, 'name', '신입약한핀', 'phone', '010-7777-8888',
    'part', '소프라노', 'pin', '123456', 'privacyAgreed', true
  ));
  if v_res->>'code' <> 'PIN_TOO_WEAK' then
    raise exception 'R3-3(signup) FAIL: expected PIN_TOO_WEAK, got %', v_res;
  end if;
  select used_count into v_used_count from member_invite_codes where code_hash = fn_member_token_hash(v_invite_code);
  if v_used_count <> 0 then
    raise exception 'R3-3(signup) FAIL: invite used_count must remain 0, got %', v_used_count;
  end if;

  -- R3-3(update_profile): 현재 PIN 틀림 → CURRENT_PIN_MISMATCH가 PIN_TOO_WEAK보다 먼저
  v_res := fn_member_update_profile(jsonb_build_object(
    'memberToken', v_member_token, 'currentPin', '999999', 'newPin', '123456'
  ));
  if v_res->>'code' <> 'CURRENT_PIN_MISMATCH' then
    raise exception 'R3-3(update_profile order) FAIL: expected CURRENT_PIN_MISMATCH, got %', v_res;
  end if;
  -- 현재 PIN 맞고 새 PIN이 약하면 PIN_TOO_WEAK (기존 phone_last4=2222 포함)
  v_res := fn_member_update_profile(jsonb_build_object(
    'memberToken', v_member_token, 'currentPin', '135790', 'newPin', '372222'
  ));
  if v_res->>'code' <> 'PIN_TOO_WEAK'
     or v_res->>'message' <> '전화번호 뒷자리가 들어간 PIN은 사용할 수 없습니다.' then
    raise exception 'R3-3(update_profile P4) FAIL: %', v_res;
  end if;

  -- R3-4: 예전에 654321로 만든 PIN으로 로그인 가능
  v_res := fn_member_login(jsonb_build_object(
    'name', '레거시핀', 'phone', '010-6666-6666', 'pin', '654321'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'R3-4 FAIL: legacy weak PIN login must succeed: %', v_res;
  end if;

  -- R2-6: fn_bind_existing_member 시도 제한
  -- 단원 없음은 실패 기록하지 않음
  perform fn_bind_existing_member(jsonb_build_object('memberId', 'nonexistent_bind_id', 'phone', '010-0000-0000', 'deviceId', 'd1'));
  select count(*) into v_cnt from auth_failures where kind = 'bind:nonexistent_bind_id';
  if v_cnt <> 0 then
    raise exception 'R2-6(not found) FAIL: missing member must not record auth_failures';
  end if;

  -- 4회 틀린 뒤 5번째 맞음 → 성공 + 기록 삭제
  for i in 1..4 loop
    v_res := fn_bind_existing_member(jsonb_build_object('memberId', 'p26b_h1', 'phone', '010-2222-2220', 'deviceId', 'd1'));
    if v_res->>'message' <> '전화번호가 등록된 정보와 일치하지 않습니다.' then
      raise exception 'R2-6(mismatch msg1) FAIL: %', v_res;
    end if;
  end loop;
  v_res := fn_bind_existing_member(jsonb_build_object('memberId', 'p26b_h1', 'phone', '010-2222-2222', 'deviceId', 'd1'));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'R2-6(5th ok) FAIL: %', v_res;
  end if;
  select count(*) into v_cnt from auth_failures where kind = 'bind:p26b_h1';
  if v_cnt <> 0 then
    raise exception 'R2-6(clear on success) FAIL: bind failures must be cleared on success';
  end if;

  -- 뒷자리만 있는 단원 불일치 문구 유지 + 5회 틀린 뒤 맞는 번호 → RATE_LIMITED
  for i in 1..5 loop
    v_res := fn_bind_existing_member(jsonb_build_object('memberId', 'p26b_h5', 'phone', '010-1234-9999', 'deviceId', 'd1'));
    if v_res->>'message' <> '전화번호 뒷자리가 일치하지 않습니다.' then
      raise exception 'R2-6(mismatch msg2) FAIL: %', v_res;
    end if;
  end loop;
  v_res := fn_bind_existing_member(jsonb_build_object('memberId', 'p26b_h5', 'phone', '010-1234-5555', 'deviceId', 'd1'));
  if v_res->>'code' <> 'RATE_LIMITED'
     or v_res->>'message' <> '시도가 너무 많습니다. 15분 후 다시 시도해 주세요.' then
    raise exception 'R2-6(locked) FAIL: %', v_res;
  end if;
end $$;

rollback;
