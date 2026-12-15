-- ==============================================================================
-- Plan 26 Phase 1 Verification Check (member_auth_p1_check.sql)
-- Runs inside a rolled-back transaction against the real schema and RPCs.
-- ==============================================================================
begin;

do $$
declare
  v_admin_token text := repeat('a', 64);
  v_super_token text := repeat('s', 64);
  v_res jsonb;
  v_res2 jsonb;
  v_invite_code text;
  v_invite_id text;
  v_invite_code2 text;
  v_invite_id2 text;
  v_claim_code text;
  v_member_token text;
  v_member_token2 text;
  v_new_member_id text;
  v_member record;
  v_used_count integer;
  v_cnt integer;
  v_snap jsonb;
  v_snap_member jsonb;
  v_aliases text[];
  v_tbl text;
  v_fn text;
  i integer;
begin
  -- --------------------------------------------------------------------------
  -- 1. Schema & Privilege checks
  -- --------------------------------------------------------------------------
  -- P0: members table must NOT contain pin_hash column
  if exists (
    select 1
      from information_schema.columns
     where table_schema = 'public'
       and table_name = 'members'
       and column_name in ('pin_hash', 'pin_set_at', 'pin_must_reset')
  ) then
    raise exception 'T1-P0 FAIL: members table must not contain credential columns';
  end if;

  foreach v_tbl in array array[
    'member_credentials',
    'member_sessions',
    'member_invite_codes',
    'member_claim_codes',
    'member_pin_reset_requests'
  ] loop
    if has_table_privilege('anon', v_tbl, 'select')
       or has_table_privilege('anon', v_tbl, 'insert')
       or has_table_privilege('authenticated', v_tbl, 'select')
       or has_table_privilege('authenticated', v_tbl, 'insert') then
      raise exception 'T1-PRIV FAIL: table % must not be accessible by anon/authenticated', v_tbl;
    end if;
  end loop;

  foreach v_fn in array array[
    'fn_member_token_hash(text)',
    'fn_is_valid_pin_format(text)',
    'fn_generate_random_code(text,integer)',
    'fn_issue_member_session(text)',
    'fn_check_member_token(text)',
    'fn_resolve_member_alias_ids(text)'
  ] loop
    if has_function_privilege('anon', v_fn, 'execute')
       or has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception 'T1-PRIV FAIL: helper % must not be executable by anon/authenticated', v_fn;
    end if;
  end loop;

  -- Seed admin and super tokens
  insert into admin_sessions (token_hash, tier, expires_at)
  values
    (fn_admin_token_hash(v_admin_token), 'admin', now() + interval '1 hour'),
    (fn_admin_token_hash(v_super_token), 'super', now() + interval '1 hour');

  -- Seed test members (existing unset, existing active, merged alias)
  insert into members (id, name, part, phone_last4, phone, role, status, joined_at, member_status, gender)
  values
    ('p26_mem_1', '홍길동', '테너', '1111', '010-1111-1111', 'MEMBER', 'ACTIVE', '2025-01-01', '정단원', '남성'),
    ('p26_mem_2', '김영희', '소프라노', '2222', '010-2222-2222', 'MEMBER', 'ACTIVE', '2025-02-01', '정단원', '여성'),
    ('p26_mem_3', '이철수', '베이스', '3333', '010-3333-3333', 'MEMBER', 'ACTIVE', '2025-03-01', '정단원', ''),
    ('p26_mem_merged', '홍길동구계정', '테너', '1111', '010-1111-1111', 'MEMBER', 'MERGED', '2024-01-01', '정단원', '');

  update members set merged_into_id = 'p26_mem_1' where id = 'p26_mem_merged';

  -- Alias resolution check
  v_aliases := fn_resolve_member_alias_ids('p26_mem_1');
  if not ('p26_mem_1' = any(v_aliases) and 'p26_mem_merged' = any(v_aliases)) then
    raise exception 'T1-ALIAS FAIL: expected canonical + merged alias, got %', v_aliases;
  end if;

  -- --------------------------------------------------------------------------
  -- 2. Super vs regular admin tier separation (all 6 super RPCs)
  -- --------------------------------------------------------------------------
  v_res := fn_super_create_invite_code(jsonb_build_object('adminToken', v_admin_token));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T1-TIER FAIL: regular admin must not create invite code: %', v_res;
  end if;

  v_res := fn_super_list_invite_codes(jsonb_build_object('adminToken', v_admin_token));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T1-TIER FAIL: regular admin must not list invite codes: %', v_res;
  end if;

  v_res := fn_super_revoke_invite_code(jsonb_build_object('adminToken', v_admin_token, 'id', 'inv_dummy'));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T1-TIER FAIL: regular admin must not revoke invite code: %', v_res;
  end if;

  v_res := fn_super_list_pin_status(jsonb_build_object('adminToken', v_admin_token));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T1-TIER FAIL: regular admin must not list pin status: %', v_res;
  end if;

  v_res := fn_super_reset_member_pin(jsonb_build_object('adminToken', v_admin_token, 'memberId', 'p26_mem_1'));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T1-TIER FAIL: regular admin must not reset member pin: %', v_res;
  end if;

  v_res := fn_super_issue_claim_code(jsonb_build_object('adminToken', v_admin_token, 'memberId', 'p26_mem_1'));
  if v_res->>'code' <> 'ADMIN_AUTH_REQUIRED' then
    raise exception 'T1-TIER FAIL: regular admin must not issue claim code: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- 3. Invite code creation (inviteCode key), duplicate non-consumption, exhaust, revoke
  -- --------------------------------------------------------------------------
  v_res := fn_super_create_invite_code(jsonb_build_object(
    'adminToken', v_super_token,
    'maxUses', 1,
    'expiresInDays', 7,
    'defaultMemberStatus', '준단원',
    'note', '신입 테스트'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-INV FAIL: super create invite failed: %', v_res;
  end if;
  v_invite_code := v_res->>'inviteCode';
  v_invite_id := v_res->'invite'->>'id';
  if v_res ? 'code' then
    raise exception 'T1-INV FAIL: success response must use inviteCode, not code: %', v_res;
  end if;
  if length(v_invite_code) <> 8 or v_invite_code ~ '[0O1I]' then
    raise exception 'T1-INV FAIL: invalid generated invite code format: %', v_invite_code;
  end if;

  -- Existing member tries signup with invite -> NAME_TAKEN (Plan 26c R6-1) and used_count stays 0
  v_res := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite_code,
    'name', '홍길동',
    'phone', '010-1111-1111',
    'part', '테너',
    'pin', '123456',
    'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, true) is not false or v_res->>'code' <> 'NAME_TAKEN' then
    raise exception 'T1-INV FAIL: existing member should get NAME_TAKEN, got %', v_res;
  end if;
  select used_count into v_used_count from member_invite_codes where id = v_invite_id;
  if v_used_count <> 0 then
    raise exception 'T1-INV FAIL: invite code must not be consumed on NAME_TAKEN (used_count=%)', v_used_count;
  end if;

  -- New member signs up with invite -> succeeds and consumes 1-time code
  v_res := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite_code,
    'name', '박새봄',
    'phone', '010-9876-5432',
    'part', '알토',
    'gender', '여성',
    'pin', '482910',
    'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-INV FAIL: valid signup failed: %', v_res;
  end if;
  v_new_member_id := v_res->'member'->>'id';
  if v_res->'member'->>'memberStatus' <> '준단원' or v_res->'member'->>'gender' <> '여성' then
    raise exception 'T1-INV FAIL: unexpected new member payload: %', v_res;
  end if;
  if coalesce(v_res->>'token', '') = '' then
    raise exception 'T1-INV FAIL: signup must issue session token';
  end if;
  select used_count into v_used_count from member_invite_codes where id = v_invite_id;
  if v_used_count <> 1 then
    raise exception 'T1-INV FAIL: expected used_count=1, got %', v_used_count;
  end if;

  -- Second use of 1-time invite code fails with INVITE_EXHAUSTED
  v_res := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite_code,
    'name', '최신입',
    'phone', '010-7777-8888',
    'part', '소프라노',
    'pin', '112233',
    'privacyAgreed', true
  ));
  if v_res->>'code' <> 'INVITE_EXHAUSTED' then
    raise exception 'T1-INV FAIL: 2nd use must fail with INVITE_EXHAUSTED, got %', v_res;
  end if;

  -- Revoke test
  v_res := fn_super_create_invite_code(jsonb_build_object('adminToken', v_super_token, 'maxUses', 5));
  v_invite_code2 := v_res->>'inviteCode';
  v_invite_id2 := v_res->'invite'->>'id';
  v_res := fn_super_revoke_invite_code(jsonb_build_object('adminToken', v_super_token, 'id', v_invite_id2));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-INV FAIL: revoke failed: %', v_res;
  end if;
  v_res := fn_member_signup_with_invite(jsonb_build_object(
    'inviteCode', v_invite_code2,
    'name', '최신입',
    'phone', '010-7777-8888',
    'part', '소프라노',
    'pin', '112233',
    'privacyAgreed', true
  ));
  if v_res->>'code' <> 'INVITE_REVOKED' then
    raise exception 'T1-INV FAIL: revoked code must fail with INVITE_REVOKED, got %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- 4. fn_member_claim_pin (privacy required, open mode, already set, code_only)
  -- --------------------------------------------------------------------------
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '홍길동',
    'phone', '010-1111-1111',
    'pin', '246810',
    'privacyAgreed', false
  ));
  if v_res->>'code' <> 'PRIVACY_REQUIRED' then
    raise exception 'T1-CLAIM FAIL: privacyAgreed=false must fail: %', v_res;
  end if;

  insert into app_config (key, value) values ('memberClaimMode', 'open')
  on conflict (key) do update set value = excluded.value;

  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '홍길동',
    'phone', '010-1111-1111',
    'pin', '246810',
    'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-CLAIM FAIL: open mode claim failed: %', v_res;
  end if;
  v_member_token := v_res->>'token';

  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '홍길동',
    'phone', '010-1111-1111',
    'pin', '999999',
    'privacyAgreed', true
  ));
  if v_res->>'code' <> 'PIN_ALREADY_SET' then
    raise exception 'T1-CLAIM FAIL: already-set member must fail with PIN_ALREADY_SET: %', v_res;
  end if;

  insert into app_config (key, value) values ('memberClaimMode', 'code_only')
  on conflict (key) do update set value = excluded.value;

  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희',
    'phone', '010-2222-2222',
    'pin', '135790',
    'privacyAgreed', true
  ));
  if v_res->>'code' <> 'CLAIM_CODE_REQUIRED' then
    raise exception 'T1-CLAIM FAIL: code_only without code must fail: %', v_res;
  end if;

  v_res := fn_super_issue_claim_code(jsonb_build_object('adminToken', v_super_token, 'memberId', 'p26_mem_2'));
  v_claim_code := v_res->>'claimCode';

  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희',
    'phone', '010-2222-2222',
    'pin', '135790',
    'claimCode', '000000',
    'privacyAgreed', true
  ));
  if v_res->>'code' <> 'CLAIM_CODE_INVALID' then
    raise exception 'T1-CLAIM FAIL: wrong claim code must fail: %', v_res;
  end if;

  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희',
    'phone', '010-2222-2222',
    'pin', '135790',
    'claimCode', v_claim_code,
    'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-CLAIM FAIL: valid code_only claim failed: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- 5. fn_member_login (success, MERGED rejection, 5-failure lock -> reset unlocks immediately)
  -- --------------------------------------------------------------------------
  v_res := fn_member_login(jsonb_build_object('name', '홍길동', 'phone', '01011111111', 'pin', '246810'));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-LOGIN FAIL: valid login failed: %', v_res;
  end if;
  v_member_token2 := v_res->>'token';

  v_res := fn_member_login(jsonb_build_object('name', '홍길동구계정', 'phone', '010-1111-1111', 'pin', '246810'));
  if coalesce((v_res->>'success')::boolean, true) is not false then
    raise exception 'T1-LOGIN FAIL: merged member must not log in: %', v_res;
  end if;

  -- 5 failures lock p26_mem_2
  for i in 1 .. 5 loop
    v_res := fn_member_login(jsonb_build_object('name', '김영희', 'phone', '010-2222-2222', 'pin', '000000'));
    if coalesce((v_res->>'success')::boolean, true) is not false then
      raise exception 'T1-LOGIN FAIL: wrong PIN must fail on attempt %', i;
    end if;
  end loop;
  v_res := fn_member_login(jsonb_build_object('name', '김영희', 'phone', '010-2222-2222', 'pin', '135790'));
  if v_res->>'code' <> 'PIN_LOCKED' then
    raise exception 'T1-LOGIN FAIL: 6th attempt must be PIN_LOCKED, got %', v_res;
  end if;

  -- P1: super reset clears auth_failures lockout -> claim -> immediate login succeeds
  v_res := fn_super_reset_member_pin(jsonb_build_object(
    'adminToken', v_super_token,
    'memberId', 'p26_mem_2',
    'note', '잠금 해제 초기화'
  ));
  v_claim_code := v_res->>'claimCode';
  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '김영희',
    'phone', '010-2222-2222',
    'pin', '246802',
    'claimCode', v_claim_code,
    'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-LOCK-RESET FAIL: claim after locked reset failed: %', v_res;
  end if;
  v_res := fn_member_login(jsonb_build_object('name', '김영희', 'phone', '010-2222-2222', 'pin', '246802'));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-LOCK-RESET FAIL: login right after reset+claim must succeed: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- 6. fn_member_update_profile (no token, unset PIN, duplicate, bad dates, valid)
  -- --------------------------------------------------------------------------
  v_res := fn_member_update_profile(jsonb_build_object('name', '무토큰'));
  if v_res->>'code' <> 'MEMBER_AUTH_REQUIRED' then
    raise exception 'T1-PROFILE FAIL: missing token must fail: %', v_res;
  end if;

  v_res2 := fn_issue_member_session('p26_mem_3');
  v_res := fn_member_update_profile(jsonb_build_object(
    'memberToken', v_res2->>'token',
    'gender', '남성'
  ));
  if v_res->>'code' <> 'PIN_REQUIRED' then
    raise exception 'T1-PROFILE FAIL: unset PIN must be blocked: %', v_res;
  end if;

  v_res := fn_member_update_profile(jsonb_build_object(
    'memberToken', v_member_token2,
    'name', '김영희',
    'phone', '010-2222-2222'
  ));
  if v_res->>'code' <> 'DUPLICATE_MEMBER' then
    raise exception 'T1-PROFILE FAIL: duplicate name+phone must fail: %', v_res;
  end if;

  -- Invalid date format & impossible calendar dates rejected
  v_res := fn_member_update_profile(jsonb_build_object('memberToken', v_member_token2, 'joinedAt', '2026/12/13'));
  if v_res->>'code' <> 'INVALID_DATE' then
    raise exception 'T1-PROFILE FAIL: slash joinedAt must fail: %', v_res;
  end if;
  v_res := fn_member_update_profile(jsonb_build_object('memberToken', v_member_token2, 'joinedAt', '2026-99-99'));
  if v_res->>'code' <> 'INVALID_DATE' then
    raise exception 'T1-PROFILE FAIL: 2026-99-99 must fail: %', v_res;
  end if;
  v_res := fn_member_update_profile(jsonb_build_object('memberToken', v_member_token2, 'joinedAt', '2026-02-30'));
  if v_res->>'code' <> 'INVALID_DATE' then
    raise exception 'T1-PROFILE FAIL: 2026-02-30 must fail: %', v_res;
  end if;

  -- Valid profile update + PIN change
  v_res := fn_member_update_profile(jsonb_build_object(
    'memberToken', v_member_token2,
    'phone', '010-5555-6789',
    'gender', '기타',
    'joinedAt', '2025-01-15',
    'currentPin', '246810',
    'newPin', '604829'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-PROFILE FAIL: valid profile update failed: %', v_res;
  end if;
  select * into v_member from members where id = 'p26_mem_1';
  if v_member.phone_last4 <> '6789' or v_member.gender <> '기타' or v_member.joined_at <> '2025-01-15' then
    raise exception 'T1-PROFILE FAIL: unexpected updated member row: %', to_jsonb(v_member);
  end if;
  if fn_check_member_token(v_member_token) is not null then
    raise exception 'T1-PROFILE FAIL: other sessions should be cleared on PIN change';
  end if;
  if fn_check_member_token(v_member_token2) <> 'p26_mem_1' then
    raise exception 'T1-PROFILE FAIL: current session should remain valid on PIN change';
  end if;

  -- --------------------------------------------------------------------------
  -- 7. PIN reset request -> super reset -> claim -> login -> logout
  -- --------------------------------------------------------------------------
  v_res := fn_member_request_pin_reset(jsonb_build_object('name', '홍길동', 'phone', '010-5555-6789'));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-RESET FAIL: reset request failed: %', v_res;
  end if;

  v_res := fn_super_list_pin_status(jsonb_build_object('adminToken', v_super_token));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-RESET FAIL: list pin status failed: %', v_res;
  end if;
  if v_res::text like '%pin_hash%' or v_res::text like '%pinHash%' then
    raise exception 'T1-RESET FAIL: pin_hash leaked in pin status response';
  end if;

  v_res := fn_super_reset_member_pin(jsonb_build_object(
    'adminToken', v_super_token,
    'memberId', 'p26_mem_1',
    'note', '본인 확인 완료'
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-RESET FAIL: super reset failed: %', v_res;
  end if;
  v_claim_code := v_res->>'claimCode';

  select count(*) into v_cnt from member_sessions where member_id = 'p26_mem_1';
  if v_cnt <> 0 then
    raise exception 'T1-RESET FAIL: sessions must be deleted on reset';
  end if;
  v_res := fn_member_login(jsonb_build_object('name', '홍길동', 'phone', '010-5555-6789', 'pin', '654321'));
  if v_res->>'code' <> 'PIN_RESET_REQUIRED' then
    raise exception 'T1-RESET FAIL: login after reset must return PIN_RESET_REQUIRED, got %', v_res;
  end if;

  v_res := fn_member_claim_pin(jsonb_build_object(
    'name', '홍길동',
    'phone', '010-5555-6789',
    'pin', '778899',
    'claimCode', v_claim_code,
    'privacyAgreed', true
  ));
  if coalesce((v_res->>'success')::boolean, false) is not true then
    raise exception 'T1-RESET FAIL: re-claim with reset code failed: %', v_res;
  end if;
  v_member_token := v_res->>'token';

  v_res := fn_member_session_check(jsonb_build_object('memberToken', v_member_token));
  if coalesce((v_res->>'valid')::boolean, false) is not true then
    raise exception 'T1-SESSION FAIL: session check should be valid: %', v_res;
  end if;
  v_res := fn_member_logout(jsonb_build_object('memberToken', v_member_token));
  v_res := fn_member_session_check(jsonb_build_object('memberToken', v_member_token));
  if coalesce((v_res->>'valid')::boolean, true) is not false then
    raise exception 'T1-SESSION FAIL: session check after logout must be invalid: %', v_res;
  end if;

  -- --------------------------------------------------------------------------
  -- 8. fn_get_initial_snapshot (hasPin/gender included, pin_hash NEVER exposed)
  -- --------------------------------------------------------------------------
  v_snap := fn_get_initial_snapshot();
  if v_snap::text like '%pin_hash%' or v_snap::text like '%pinHash%' then
    raise exception 'T1-SNAP FAIL: pin_hash leaked in fn_get_initial_snapshot';
  end if;

  select elem into v_snap_member
    from jsonb_array_elements(v_snap->'data'->'members') as elem
   where elem->>'id' = 'p26_mem_1'
   limit 1;

  if v_snap_member is null
     or (v_snap_member->>'hasPin')::boolean is not true
     or v_snap_member->>'gender' <> '기타'
     or (v_snap_member->>'pinMustReset')::boolean is not false
     or coalesce(v_snap_member->>'privacyAgreedAt', '') = '' then
    raise exception 'T1-SNAP FAIL: unexpected snapshot member fields: %', v_snap_member;
  end if;
end
$$;

rollback;
