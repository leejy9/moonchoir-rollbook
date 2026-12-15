-- ==============================================================================
-- Moonchoir Rollbook — Plan 26c T1: Name-Based Login, Open-Mode Claim Limit,
-- Name Uniqueness, Session Own Phone, Admin Gender Save
-- (20261216000000_member_login_by_name.sql)
--
-- 1. fn_member_name_count(p_name, p_exclude_id) — 내부 전용 이름 개수 판정 단일 원천
-- 2. fn_member_login — 이름+PIN 로그인 (복사 원본: 20261213000000_member_auth_p1.sql:208-310)
-- 3. fn_member_claim_pin — 열린 모드 시도 제한·동일 문구 (복사 원본: 20261215010000_member_auth_hardening.sql:86-368)
-- 4. fn_member_signup_with_invite — NAME_TAKEN 통일 (복사 원본: 20261215010000_member_auth_hardening.sql:370-554)
-- 5. fn_member_update_profile — 개명 시 NAME_TAKEN (복사 원본: 20261215010000_member_auth_hardening.sql:556-771)
-- 6. fn_member_session_check — 본인 phone 포함 (복사 원본: 20261213000000_member_auth_p1.sql:919-980)
-- 7. fn_update_member__body — gender 저장 (복사 원본: 20261215000000_members_phone_lockdown.sql:244-356)
--
-- Idempotent: 두 번 실행해도 안전하다.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. fn_member_name_count (내부 전용)
-- ------------------------------------------------------------------------------
create or replace function fn_member_name_count(p_name text, p_exclude_id text default null)
returns integer
language sql
stable
set search_path = public as $$
  select count(*)::integer
    from members
   where trim(name) = trim(coalesce(p_name, ''))
     and status in ('ACTIVE', 'INACTIVE')
     and (p_exclude_id is null or id <> p_exclude_id);
$$;

revoke all on function fn_member_name_count(text, text) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 2. fn_member_login
-- 복사 원본: supabase/migrations/20261213000000_member_auth_p1.sql:208-310
-- (revoke/grant 원본: 같은 파일 :982-983)
-- ------------------------------------------------------------------------------
create or replace function fn_member_login(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_pin text := trim(coalesce(p_payload->>'pin', ''));
  v_member record;
  v_session jsonb;
begin
  if v_name = '' or not fn_is_valid_pin_format(v_pin) then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_CREDENTIALS',
      'message', '이름 또는 PIN이 일치하지 않습니다.'
    );
  end if;

  if fn_member_name_count(v_name) <> 1 then
    perform fn_auth_record_failure('member:unknown');
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_CREDENTIALS',
      'message', '이름 또는 PIN이 일치하지 않습니다.'
    );
  end if;

  select m.id,
         m.name,
         m.part,
         m.phone_last4,
         m.gender,
         m.joined_at,
         m.member_status,
         m.privacy_agreed_at,
         coalesce(mc.pin_hash, '') as pin_hash,
         coalesce(mc.pin_must_reset, false) as pin_must_reset
    into v_member
    from members m
    left join member_credentials mc on mc.member_id = m.id
   where m.status in ('ACTIVE', 'INACTIVE')
     and trim(m.name) = v_name
   limit 1;

  if not found then
    perform fn_auth_record_failure('member:unknown');
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_CREDENTIALS',
      'message', '이름 또는 PIN이 일치하지 않습니다.'
    );
  end if;

  if fn_auth_is_locked('member:' || v_member.id, 5) then
    return jsonb_build_object(
      'success', false,
      'code', 'PIN_LOCKED',
      'message', 'PIN 입력 횟수를 초과했습니다. 15분 후 다시 시도해 주세요.'
    );
  end if;

  if v_member.pin_must_reset then
    return jsonb_build_object(
      'success', false,
      'code', 'PIN_RESET_REQUIRED',
      'message', '운영진에 의해 PIN 초기화가 필요합니다. 새 PIN을 설정해 주세요.'
    );
  end if;

  if v_member.pin_hash = '' then
    perform fn_auth_record_failure('member:' || v_member.id);
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_CREDENTIALS',
      'message', '이름 또는 PIN이 일치하지 않습니다.'
    );
  end if;

  if crypt(v_pin, v_member.pin_hash) <> v_member.pin_hash then
    perform fn_auth_record_failure('member:' || v_member.id);
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_CREDENTIALS',
      'message', '이름 또는 PIN이 일치하지 않습니다.'
    );
  end if;

  delete from auth_failures where kind = 'member:' || v_member.id;
  v_session := fn_issue_member_session(v_member.id);

  return jsonb_build_object(
    'success', true,
    'token', v_session->>'token',
    'expiresAt', v_session->>'expiresAt',
    'member', jsonb_build_object(
      'id', v_member.id,
      'name', v_member.name,
      'part', v_member.part,
      'phoneLast4', v_member.phone_last4,
      'gender', coalesce(v_member.gender, ''),
      'joinedAt', coalesce(v_member.joined_at, ''),
      'memberStatus', coalesce(v_member.member_status, '정단원'),
      'hasPin', true,
      'pinMustReset', false,
      'privacyAgreedAt', coalesce(v_member.privacy_agreed_at, '')
    )
  );
end;
$$;

revoke all on function fn_member_login(jsonb) from public;
grant execute on function fn_member_login(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. fn_member_claim_pin
-- 복사 원본: supabase/migrations/20261215010000_member_auth_hardening.sql:86-368
-- 변경: 열린 모드 분기(:236-320)만 R5-1~R5-3 적용, 코드 전용 분기 그대로
-- ------------------------------------------------------------------------------
create or replace function fn_member_claim_pin(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_phone_digits text := regexp_replace(coalesce(p_payload->>'phone', ''), '[^0-9]', '', 'g');
  v_pin text := trim(coalesce(p_payload->>'pin', ''));
  v_claim_code text := trim(coalesce(p_payload->>'claimCode', ''));
  v_privacy_agreed boolean := coalesce((p_payload->>'privacyAgreed')::boolean, false);
  v_claim_mode text;
  v_member record;
  v_cred record;
  v_has_pin boolean;
  v_must_reset boolean;
  v_code_row record;
  v_pin_err jsonb;
  v_now_kst text;
  v_session jsonb;
begin
  -- 1. 동의 확인
  if v_privacy_agreed is not true then
    return jsonb_build_object(
      'success', false,
      'code', 'PRIVACY_REQUIRED',
      'message', '개인정보 수집·이용에 동의해 주세요.'
    );
  end if;

  -- 2. PIN 형식 확인
  if not fn_is_valid_pin_format(v_pin) then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_PIN',
      'message', 'PIN은 6자리 숫자로 입력해 주세요.'
    );
  end if;

  -- 3. 이름·전화 비어 있음 확인
  if v_name = '' or v_phone_digits = '' then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_INPUT',
      'message', '이름과 전화번호를 정확히 입력해 주세요.'
    );
  end if;

  select coalesce(nullif(trim(value), ''), 'open')
    into v_claim_mode
    from app_config
   where key = 'memberClaimMode';
  v_claim_mode := coalesce(v_claim_mode, 'open');

  if v_claim_mode = 'code_only' then
    -- 4. 잠금 확인 (claim_code:<전화 숫자>, 15분 5회)
    if fn_auth_is_locked('claim_code:' || v_phone_digits, 5) then
      return jsonb_build_object(
        'success', false,
        'code', 'RATE_LIMITED',
        'message', '시도가 너무 많습니다. 15분 후 다시 시도해 주세요.'
      );
    end if;

    -- 5. 코드 비어 있음 (단원 유무와 무관하게 동일 응답)
    if v_claim_code = '' then
      return jsonb_build_object(
        'success', false,
        'code', 'CLAIM_CODE_REQUIRED',
        'message', '운영진에게 받은 일회용 인증 코드를 입력해 주세요.'
      );
    end if;

    -- 6. 단원 조회 + 유효 코드 행 조회 + 코드 일치 (세 실패 모두 글자까지 동일한 응답)
    select * into v_member
      from members
     where status in ('ACTIVE', 'INACTIVE')
       and trim(name) = v_name
       and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone_digits
     limit 1
     for update;

    if not found then
      perform fn_auth_record_failure('claim_code:' || v_phone_digits);
      return jsonb_build_object(
        'success', false,
        'code', 'CLAIM_CODE_INVALID',
        'message', '인증 코드가 일치하지 않거나 만료되었습니다. 운영진에게 새 코드를 요청해 주세요.'
      );
    end if;

    select * into v_code_row
      from member_claim_codes
     where member_id = v_member.id
       and used_at is null
       and expires_at > now()
       and failed_attempts < 5
     order by created_at desc
     limit 1
     for update;

    if not found then
      perform fn_auth_record_failure('claim_code:' || v_phone_digits);
      return jsonb_build_object(
        'success', false,
        'code', 'CLAIM_CODE_INVALID',
        'message', '인증 코드가 일치하지 않거나 만료되었습니다. 운영진에게 새 코드를 요청해 주세요.'
      );
    end if;

    if v_code_row.code_hash <> fn_member_token_hash(v_claim_code) then
      update member_claim_codes
         set failed_attempts = failed_attempts + 1
       where id = v_code_row.id;
      perform fn_auth_record_failure('claim_code:' || v_phone_digits);
      return jsonb_build_object(
        'success', false,
        'code', 'CLAIM_CODE_INVALID',
        'message', '인증 코드가 일치하지 않거나 만료되었습니다. 운영진에게 새 코드를 요청해 주세요.'
      );
    end if;

    -- 7. (코드가 유효함) 이미 PIN이 있고 초기화 상태가 아니면 거부 (코드 미소모)
    select * into v_cred
      from member_credentials
     where member_id = v_member.id
     for update;

    v_has_pin := found and coalesce(v_cred.pin_hash, '') <> '';
    v_must_reset := found and coalesce(v_cred.pin_must_reset, false);

    if v_has_pin and not v_must_reset then
      return jsonb_build_object(
        'success', false,
        'code', 'PIN_ALREADY_SET',
        'message', '이미 PIN이 설정되어 있습니다. 잊으셨다면 PIN 초기화를 요청해 주세요.'
      );
    end if;

    -- 8. PIN 규칙 검사 (코드 미소모, 실패 미기록)
    v_pin_err := fn_pin_policy_error(fn_pin_policy_violation(v_pin, right(v_phone_digits, 4)));
    if v_pin_err is not null then
      return v_pin_err;
    end if;

    -- 9. 코드 사용 처리 + 실패 기록 정리
    update member_claim_codes
       set used_at = now()
     where id = v_code_row.id;
    delete from auth_failures where kind = 'claim_code:' || v_phone_digits;
  else
    -- open 모드: R5-1 잠금 확인(claim_name:<trim(이름)>, 15분 5회) -> R5-2 동일 문구 IDENTITY_MISMATCH
    if fn_auth_is_locked('claim_name:' || v_name, 5) then
      return jsonb_build_object(
        'success', false,
        'code', 'RATE_LIMITED',
        'message', '시도가 너무 많습니다. 15분 후 다시 시도해 주세요.'
      );
    end if;

    select * into v_member
      from members
     where status in ('ACTIVE', 'INACTIVE')
       and trim(name) = v_name
       and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone_digits
     limit 1
     for update;

    if not found then
      perform fn_auth_record_failure('claim_name:' || v_name);
      return jsonb_build_object(
        'success', false,
        'code', 'IDENTITY_MISMATCH',
        'message', '이름 또는 전화번호가 맞지 않습니다.'
      );
    end if;

    select * into v_cred
      from member_credentials
     where member_id = v_member.id
     for update;

    v_has_pin := found and coalesce(v_cred.pin_hash, '') <> '';
    v_must_reset := found and coalesce(v_cred.pin_must_reset, false);

    if v_has_pin and not v_must_reset then
      return jsonb_build_object(
        'success', false,
        'code', 'PIN_ALREADY_SET',
        'message', '이미 PIN이 설정되어 있습니다. 잊으셨다면 PIN 초기화를 요청해 주세요.'
      );
    end if;

    if v_must_reset then
      if v_claim_code = '' then
        return jsonb_build_object(
          'success', false,
          'code', 'CLAIM_CODE_REQUIRED',
          'message', '운영진에게 받은 일회용 인증 코드를 입력해 주세요.'
        );
      end if;

      select * into v_code_row
        from member_claim_codes
       where member_id = v_member.id
         and used_at is null
         and expires_at > now()
         and failed_attempts < 5
       order by created_at desc
       limit 1
       for update;

      if not found then
        return jsonb_build_object(
          'success', false,
          'code', 'CLAIM_CODE_INVALID',
          'message', '유효한 인증 코드가 없거나 만료되었습니다. 운영진에게 새 코드를 요청해 주세요.'
        );
      end if;

      if v_code_row.code_hash <> fn_member_token_hash(v_claim_code) then
        update member_claim_codes
           set failed_attempts = failed_attempts + 1
         where id = v_code_row.id;
        return jsonb_build_object(
          'success', false,
          'code', 'CLAIM_CODE_INVALID',
          'message', '인증 코드가 일치하지 않습니다.'
        );
      end if;
    end if;

    -- PIN 규칙 검사 (코드 사용 처리 및 저장 직전, 실패 미기록)
    v_pin_err := fn_pin_policy_error(fn_pin_policy_violation(v_pin, right(v_phone_digits, 4)));
    if v_pin_err is not null then
      return v_pin_err;
    end if;

    if v_must_reset then
      update member_claim_codes
         set used_at = now()
       where id = v_code_row.id;
    end if;

    -- R5-3: 성공 시 해당 이름의 실패 기록 정리
    delete from auth_failures where kind = 'claim_name:' || v_name;
  end if;

  v_now_kst := fn_get_kst_now_string();

  insert into member_credentials (member_id, pin_hash, pin_set_at, pin_must_reset, updated_at)
  values (v_member.id, crypt(v_pin, gen_salt('bf', 10)), v_now_kst, false, now())
  on conflict (member_id) do update
     set pin_hash = excluded.pin_hash,
         pin_set_at = excluded.pin_set_at,
         pin_must_reset = false,
         updated_at = now();

  update members
     set privacy_agreed_at = coalesce(nullif(trim(privacy_agreed_at), ''), v_now_kst),
         updated_at = now()
   where id = v_member.id
  returning * into v_member;

  delete from auth_failures where kind = 'member:' || v_member.id;
  delete from member_sessions where member_id = v_member.id;
  v_session := fn_issue_member_session(v_member.id);

  return jsonb_build_object(
    'success', true,
    'token', v_session->>'token',
    'expiresAt', v_session->>'expiresAt',
    'member', jsonb_build_object(
      'id', v_member.id,
      'name', v_member.name,
      'part', v_member.part,
      'phoneLast4', v_member.phone_last4,
      'gender', coalesce(v_member.gender, ''),
      'joinedAt', coalesce(v_member.joined_at, ''),
      'memberStatus', coalesce(v_member.member_status, '정단원'),
      'hasPin', true,
      'pinMustReset', false,
      'privacyAgreedAt', coalesce(v_member.privacy_agreed_at, '')
    )
  );
end;
$$;

revoke all on function fn_member_claim_pin(jsonb) from public;
grant execute on function fn_member_claim_pin(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 4. fn_member_signup_with_invite
-- 복사 원본: supabase/migrations/20261215010000_member_auth_hardening.sql:370-554
-- 변경: R6-1 같은 이름이면 번호 무관하게 NAME_TAKEN 통일 (ALREADY_MEMBER·existingMemberId 제거)
-- ------------------------------------------------------------------------------
create or replace function fn_member_signup_with_invite(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_invite_code text := upper(regexp_replace(trim(coalesce(p_payload->>'inviteCode', '')), '\s+', '', 'g'));
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_phone text := trim(coalesce(p_payload->>'phone', ''));
  v_phone_digits text := regexp_replace(coalesce(p_payload->>'phone', ''), '[^0-9]', '', 'g');
  v_part text := trim(coalesce(p_payload->>'part', ''));
  v_gender text := trim(coalesce(p_payload->>'gender', ''));
  v_pin text := trim(coalesce(p_payload->>'pin', ''));
  v_privacy_agreed boolean := coalesce((p_payload->>'privacyAgreed')::boolean, false);
  v_invite record;
  v_member_id text;
  v_phone_last4 text;
  v_pin_err jsonb;
  v_now_kst text;
  v_joined_at text;
  v_member_status text;
  v_session jsonb;
begin
  if fn_auth_is_locked('invite_code', 5) then
    return jsonb_build_object(
      'success', false,
      'code', 'INVITE_LOCKED',
      'message', '초대 코드 입력 횟수를 초과했습니다. 15분 후 다시 시도해 주세요.'
    );
  end if;

  if v_privacy_agreed is not true then
    return jsonb_build_object(
      'success', false,
      'code', 'PRIVACY_REQUIRED',
      'message', '개인정보 수집·이용에 동의해 주세요.'
    );
  end if;

  if not fn_is_valid_pin_format(v_pin) then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_PIN',
      'message', 'PIN은 6자리 숫자로 입력해 주세요.'
    );
  end if;

  if v_name = '' or length(v_phone_digits) < 10 or length(v_phone_digits) > 11 or v_part = '' then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_INPUT',
      'message', '이름, 전화번호(10~11자리), 파트를 정확히 입력해 주세요.'
    );
  end if;

  if v_invite_code = '' then
    perform fn_auth_record_failure('invite_code');
    return jsonb_build_object(
      'success', false,
      'code', 'INVITE_INVALID',
      'message', '유효하지 않은 초대 코드입니다.'
    );
  end if;

  select * into v_invite
    from member_invite_codes
   where code_hash = fn_member_token_hash(v_invite_code)
   for update;

  if not found then
    perform fn_auth_record_failure('invite_code');
    return jsonb_build_object(
      'success', false,
      'code', 'INVITE_INVALID',
      'message', '유효하지 않은 초대 코드입니다.'
    );
  end if;

  if v_invite.revoked_at is not null then
    return jsonb_build_object(
      'success', false,
      'code', 'INVITE_REVOKED',
      'message', '폐기된 초대 코드입니다.'
    );
  end if;

  if v_invite.expires_at is not null and v_invite.expires_at <= now() then
    return jsonb_build_object(
      'success', false,
      'code', 'INVITE_EXPIRED',
      'message', '만료된 초대 코드입니다.'
    );
  end if;

  if v_invite.used_count >= v_invite.max_uses then
    return jsonb_build_object(
      'success', false,
      'code', 'INVITE_EXHAUSTED',
      'message', '사용 횟수가 소진된 초대 코드입니다.'
    );
  end if;

  -- R6-1: 같은 이름(ACTIVE/INACTIVE)이면 번호 무관하게 NAME_TAKEN (초대 코드 미소모)
  if fn_member_name_count(v_name) >= 1 then
    return jsonb_build_object(
      'success', false,
      'code', 'NAME_TAKEN',
      'message', '같은 이름의 단원이 이미 있습니다. 운영진에게 문의해 주세요.'
    );
  end if;

  -- R3-3: PIN policy check BEFORE consuming invite code (no failure recorded)
  v_pin_err := fn_pin_policy_error(fn_pin_policy_violation(v_pin, right(v_phone_digits, 4)));
  if v_pin_err is not null then
    return v_pin_err;
  end if;

  update member_invite_codes
     set used_count = used_count + 1
   where id = v_invite.id
     and used_count < max_uses;

  if not found then
    return jsonb_build_object(
      'success', false,
      'code', 'INVITE_EXHAUSTED',
      'message', '사용 횟수가 소진된 초대 코드입니다.'
    );
  end if;

  v_now_kst := fn_get_kst_now_string();
  v_joined_at := substr(v_now_kst, 1, 10);
  v_phone_last4 := right(v_phone_digits, 4);
  v_member_status := coalesce(nullif(trim(v_invite.default_member_status), ''), '준단원');
  v_member_id := 'mem_' || to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDDHH24MISS') || '_' || substr(encode(gen_random_bytes(4), 'hex'), 1, 6);

  insert into members (
    id, name, part, phone_last4, phone, role, status, joined_at, member_status,
    gender, privacy_agreed_at
  ) values (
    v_member_id, v_name, v_part, v_phone_last4, v_phone, 'MEMBER', 'ACTIVE', v_joined_at, v_member_status,
    v_gender, v_now_kst
  );

  insert into member_credentials (member_id, pin_hash, pin_set_at, pin_must_reset, updated_at)
  values (v_member_id, crypt(v_pin, gen_salt('bf', 10)), v_now_kst, false, now());

  v_session := fn_issue_member_session(v_member_id);

  return jsonb_build_object(
    'success', true,
    'token', v_session->>'token',
    'expiresAt', v_session->>'expiresAt',
    'member', jsonb_build_object(
      'id', v_member_id,
      'name', v_name,
      'part', v_part,
      'phoneLast4', v_phone_last4,
      'gender', v_gender,
      'joinedAt', v_joined_at,
      'memberStatus', v_member_status,
      'hasPin', true,
      'pinMustReset', false,
      'privacyAgreedAt', v_now_kst
    )
  );
end;
$$;

revoke all on function fn_member_signup_with_invite(jsonb) from public;
grant execute on function fn_member_signup_with_invite(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 5. fn_member_update_profile
-- 복사 원본: supabase/migrations/20261215010000_member_auth_hardening.sql:556-771
-- 변경: R6-2 이름 변경 시 DUPLICATE_MEMBER 검사 다음에 fn_member_name_count 검사 추가
-- ------------------------------------------------------------------------------
create or replace function fn_member_update_profile(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_token text := p_payload->>'memberToken';
  v_member_id text;
  v_member record;
  v_cred record;
  v_next_name text;
  v_next_phone text;
  v_next_phone_digits text;
  v_next_phone_last4 text;
  v_next_gender text;
  v_next_joined_at text;
  v_current_pin text := trim(coalesce(p_payload->>'currentPin', ''));
  v_new_pin text := trim(coalesce(p_payload->>'newPin', ''));
  v_pin_err jsonb;
  v_now_kst text;
begin
  v_member_id := fn_check_member_token(v_token);
  if v_member_id is null then
    return jsonb_build_object(
      'success', false,
      'code', 'MEMBER_AUTH_REQUIRED',
      'message', '다시 로그인해 주세요.'
    );
  end if;

  select * into v_member
    from members
   where id = v_member_id
     and status in ('ACTIVE', 'INACTIVE')
   for update;

  if not found then
    return jsonb_build_object(
      'success', false,
      'code', 'MEMBER_AUTH_REQUIRED',
      'message', '다시 로그인해 주세요.'
    );
  end if;

  select * into v_cred
    from member_credentials
   where member_id = v_member.id
   for update;

  if not found or coalesce(v_cred.pin_hash, '') = '' or coalesce(v_cred.pin_must_reset, false) then
    return jsonb_build_object(
      'success', false,
      'code', 'PIN_REQUIRED',
      'message', 'PIN을 먼저 설정해 주세요.'
    );
  end if;

  if p_payload ? 'name' then
    v_next_name := trim(coalesce(p_payload->>'name', ''));
    if v_next_name = '' then
      return jsonb_build_object(
        'success', false,
        'code', 'INVALID_INPUT',
        'message', '이름을 입력해 주세요.'
      );
    end if;
  else
    v_next_name := v_member.name;
  end if;

  if p_payload ? 'phone' then
    v_next_phone := trim(coalesce(p_payload->>'phone', ''));
    v_next_phone_digits := regexp_replace(v_next_phone, '[^0-9]', '', 'g');
    if length(v_next_phone_digits) < 10 or length(v_next_phone_digits) > 11 then
      return jsonb_build_object(
        'success', false,
        'code', 'INVALID_PHONE',
        'message', '전화번호 10~11자리를 정확히 입력해 주세요.'
      );
    end if;
    v_next_phone_last4 := right(v_next_phone_digits, 4);
  else
    v_next_phone := v_member.phone;
    v_next_phone_digits := regexp_replace(coalesce(v_member.phone, ''), '[^0-9]', '', 'g');
    v_next_phone_last4 := v_member.phone_last4;
  end if;

  if p_payload ? 'gender' then
    v_next_gender := trim(coalesce(p_payload->>'gender', ''));
  else
    v_next_gender := coalesce(v_member.gender, '');
  end if;

  if p_payload ? 'joinedAt' then
    v_next_joined_at := trim(coalesce(p_payload->>'joinedAt', ''));
    if v_next_joined_at <> '' then
      if v_next_joined_at !~ '^\d{4}-\d{2}-\d{2}$' then
        return jsonb_build_object(
          'success', false,
          'code', 'INVALID_DATE',
          'message', '입단일자는 YYYY-MM-DD 형식으로 입력해 주세요.'
        );
      end if;
      begin
        perform v_next_joined_at::date;
      exception
        when datetime_field_overflow or invalid_datetime_format then
          return jsonb_build_object(
            'success', false,
            'code', 'INVALID_DATE',
            'message', '올바른 입단일자(YYYY-MM-DD)를 입력해 주세요.'
          );
      end;
    end if;
  else
    v_next_joined_at := coalesce(v_member.joined_at, '');
  end if;

  if v_next_name <> trim(v_member.name)
     or v_next_phone_digits <> regexp_replace(coalesce(v_member.phone, ''), '[^0-9]', '', 'g') then
    if exists (
      select 1
        from members
       where id <> v_member.id
         and status in ('ACTIVE', 'INACTIVE')
         and trim(name) = v_next_name
         and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_next_phone_digits
    ) then
      return jsonb_build_object(
        'success', false,
        'code', 'DUPLICATE_MEMBER',
        'message', '이미 같은 이름과 전화번호로 등록된 단원이 있습니다.'
      );
    end if;
  end if;

  -- R6-2: 이름을 바꿀 때 기존 DUPLICATE_MEMBER 검사 다음에 같은 이름 거절
  if v_next_name <> trim(v_member.name) and fn_member_name_count(v_next_name, v_member.id) >= 1 then
    return jsonb_build_object(
      'success', false,
      'code', 'NAME_TAKEN',
      'message', '같은 이름의 단원이 이미 있습니다. 운영진에게 문의해 주세요.'
    );
  end if;

  if v_new_pin <> '' then
    if fn_auth_is_locked('member:' || v_member.id, 5) then
      return jsonb_build_object(
        'success', false,
        'code', 'PIN_LOCKED',
        'message', 'PIN 입력 횟수를 초과했습니다. 15분 후 다시 시도해 주세요.'
      );
    end if;

    if not fn_is_valid_pin_format(v_new_pin) then
      return jsonb_build_object(
        'success', false,
        'code', 'INVALID_PIN',
        'message', '새 PIN은 6자리 숫자로 입력해 주세요.'
      );
    end if;

    if v_current_pin = '' or crypt(v_current_pin, v_cred.pin_hash) <> v_cred.pin_hash then
      perform fn_auth_record_failure('member:' || v_member.id);
      return jsonb_build_object(
        'success', false,
        'code', 'CURRENT_PIN_MISMATCH',
        'message', '현재 PIN이 일치하지 않습니다.'
      );
    end if;

    -- R3-3: PIN policy check AFTER currentPin verification, BEFORE saving (no failure recorded)
    v_pin_err := fn_pin_policy_error(fn_pin_policy_violation(v_new_pin, v_next_phone_last4));
    if v_pin_err is not null then
      return v_pin_err;
    end if;

    v_now_kst := fn_get_kst_now_string();

    update member_credentials
       set pin_hash = crypt(v_new_pin, gen_salt('bf', 10)),
           pin_set_at = v_now_kst,
           updated_at = now()
     where member_id = v_member.id;

    delete from member_sessions
     where member_id = v_member.id
       and token_hash <> fn_member_token_hash(v_token);
  end if;

  update members
     set name = v_next_name,
         phone = v_next_phone,
         phone_last4 = v_next_phone_last4,
         gender = v_next_gender,
         joined_at = v_next_joined_at,
         updated_at = now()
   where id = v_member.id
  returning * into v_member;

  return jsonb_build_object(
    'success', true,
    'member', jsonb_build_object(
      'id', v_member.id,
      'name', v_member.name,
      'part', v_member.part,
      'phoneLast4', v_member.phone_last4,
      'gender', coalesce(v_member.gender, ''),
      'joinedAt', coalesce(v_member.joined_at, ''),
      'memberStatus', coalesce(v_member.member_status, '정단원'),
      'hasPin', true,
      'pinMustReset', false,
      'privacyAgreedAt', coalesce(v_member.privacy_agreed_at, '')
    )
  );
end;
$$;

revoke all on function fn_member_update_profile(jsonb) from public;
grant execute on function fn_member_update_profile(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 6. fn_member_session_check
-- 복사 원본: supabase/migrations/20261213000000_member_auth_p1.sql:919-980
-- (revoke/grant 원본: 같은 파일 :1000-1001)
-- 변경: R7-1 본인 phone 포함
-- ------------------------------------------------------------------------------
create or replace function fn_member_session_check(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_member_id text;
  v_member record;
begin
  v_member_id := fn_check_member_token(p_payload->>'memberToken');
  if v_member_id is null then
    return jsonb_build_object(
      'success', false,
      'valid', false,
      'code', 'MEMBER_AUTH_REQUIRED',
      'message', '다시 로그인해 주세요.'
    );
  end if;

  select m.id,
         m.name,
         m.part,
         m.phone,
         m.phone_last4,
         m.gender,
         m.joined_at,
         m.member_status,
         m.privacy_agreed_at,
         (coalesce(mc.pin_hash, '') <> '') as has_pin,
         coalesce(mc.pin_must_reset, false) as pin_must_reset
    into v_member
    from members m
    left join member_credentials mc on mc.member_id = m.id
   where m.id = v_member_id
     and m.status in ('ACTIVE', 'INACTIVE');

  if not found then
    return jsonb_build_object(
      'success', false,
      'valid', false,
      'code', 'MEMBER_AUTH_REQUIRED',
      'message', '다시 로그인해 주세요.'
    );
  end if;

  return jsonb_build_object(
    'success', true,
    'valid', true,
    'member', jsonb_build_object(
      'id', v_member.id,
      'name', v_member.name,
      'part', v_member.part,
      'phone', coalesce(v_member.phone, ''),
      'phoneLast4', v_member.phone_last4,
      'gender', coalesce(v_member.gender, ''),
      'joinedAt', coalesce(v_member.joined_at, ''),
      'memberStatus', coalesce(v_member.member_status, '정단원'),
      'hasPin', v_member.has_pin,
      'pinMustReset', v_member.pin_must_reset,
      'privacyAgreedAt', coalesce(v_member.privacy_agreed_at, '')
    )
  );
end;
$$;

revoke all on function fn_member_session_check(jsonb) from public;
grant execute on function fn_member_session_check(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 7. fn_update_member__body
-- 복사 원본: supabase/migrations/20261215000000_members_phone_lockdown.sql:244-356
-- 변경: R8-1 gender 저장 (빈 값·공백·키 없음은 기존 값 유지)
-- ------------------------------------------------------------------------------
create or replace function fn_update_member__body(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_member_id text := p_payload->>'id';
  v_current_status text;
  v_new_status text;
  v_histories jsonb;
  v_history jsonb;
  v_hist_id text;
  v_hist_start text;
  v_hist_end text;
  v_hist_status text;
  v_hist_part text;
  v_hist_reason text;
  v_prev_day text;
  v_today text := to_char(now() at time zone 'Asia/Seoul', 'YYYY-MM-DD');
begin
  select member_status into v_current_status from members where id = v_member_id;
  if not found then
    return jsonb_build_object('success', false, 'message', '단원 정보를 찾을 수 없습니다.');
  end if;

  -- 1. Master row
  update members
     set name = coalesce(p_payload->>'name', name),
         part = coalesce(p_payload->>'part', part),
         phone_last4 = coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), phone_last4),
         phone = coalesce(nullif(trim(p_payload->>'phone'), ''), phone),
         gender = coalesce(nullif(trim(p_payload->>'gender'), ''), gender),
         role = coalesce(p_payload->>'role', role),
         status = coalesce(p_payload->>'status', status),
         joined_at = coalesce(p_payload->>'joinedAt', joined_at),
         member_status = coalesce(p_payload->>'memberStatus', member_status),
         note = coalesce(p_payload->>'note', note),
         updated_at = now()
   where id = v_member_id;

  v_new_status := coalesce(p_payload->>'memberStatus', v_current_status);

  -- 2. Resolve history items array (supports new historyItems[] and legacy single historyItem)
  if jsonb_typeof(p_payload->'historyItems') = 'array'
     and jsonb_array_length(p_payload->'historyItems') > 0 then
    v_histories := p_payload->'historyItems';
  elsif jsonb_typeof(p_payload->'historyItem') = 'object' then
    v_histories := jsonb_build_array(p_payload->'historyItem');
  elsif v_new_status is distinct from v_current_status then
    v_histories := jsonb_build_array(
      jsonb_build_object(
        'id', 'hist_' || replace(gen_random_uuid()::text, '-', ''),
        'status', v_new_status,
        'part', coalesce(p_payload->>'part', ''),
        'startDate', v_today,
        'endDate', '2999-12-31',
        'reason', '상태를 [' || v_new_status || ']으로 변경'
      )
    );
  end if;

  if v_histories is not null then
    for v_history in
      select elem
        from jsonb_array_elements(v_histories) with ordinality as t(elem, ord)
       where jsonb_typeof(elem) = 'object'
       order by coalesce(nullif(elem->>'startDate', ''), v_today) asc, ord asc
    loop
      v_hist_id := coalesce(nullif(v_history->>'id', ''),
                            'hist_' || replace(gen_random_uuid()::text, '-', ''));
      v_hist_start := coalesce(nullif(v_history->>'startDate', ''), v_today);
      v_hist_end := coalesce(nullif(v_history->>'endDate', ''), '2999-12-31');
      v_hist_status := coalesce(nullif(v_history->>'status', ''), v_new_status, '');
      v_hist_part := coalesce(nullif(v_history->>'part', ''), p_payload->>'part', '');
      v_hist_reason := coalesce(v_history->>'reason', '');
      v_prev_day := to_char((v_hist_start::date - 1), 'YYYY-MM-DD');

      -- 3. Close overlapping open periods strictly before storing this period
      update member_status_history
         set end_date = case when start_date < v_hist_start then v_prev_day else v_hist_start end
       where member_id = v_member_id
         and id <> v_hist_id
         and end_date >= v_hist_start;

      -- 4. Upsert period row
      insert into member_status_history (
        id, member_id, name, status, part, start_date, end_date, reason, created_at
      ) values (
        v_hist_id,
        v_member_id,
        coalesce(p_payload->>'name', ''),
        v_hist_status,
        v_hist_part,
        v_hist_start,
        v_hist_end,
        v_hist_reason,
        fn_get_kst_now_string()
      )
      on conflict (id) do update
         set name = excluded.name,
             status = excluded.status,
             part = excluded.part,
             start_date = excluded.start_date,
             end_date = excluded.end_date,
             reason = excluded.reason,
             received_at = now();
    end loop;
  end if;

  return jsonb_build_object('success', true, 'message', '단원 정보가 수정되었습니다.');
end;
$$;

revoke all on function fn_update_member__body(jsonb) from public, anon, authenticated;

notify pgrst, 'reload schema';
