-- ==============================================================================
-- Moonchoir Rollbook — Plan 26b T3 & T4: Auth Hardening & PIN Policy
-- (20261215010000_member_auth_hardening.sql)
--
-- 1. fn_pin_policy_violation(p_pin, p_last4) & fn_pin_policy_error(p_reason)
--    (서버 단일 PIN 규칙 판정, P1 ALL_SAME -> P2 SEQUENTIAL -> P3 REPEATED_BLOCK -> P4 CONTAINS_PHONE_LAST4)
-- 2. fn_member_claim_pin: code_only 모드 비노출 순서(§4-B) + 시도 제한 + PIN 규칙(R3-3)
--    (복사 원본: supabase/migrations/20261213000000_member_auth_p1.sql:313-476)
-- 3. fn_member_signup_with_invite: ALREADY_MEMBER 뒤·used_count 증가 앞 PIN 규칙 추가(R3-3)
--    (복사 원본: supabase/migrations/20261213000000_member_auth_p1.sql:479-648)
-- 4. fn_member_update_profile: 현재 PIN 일치 뒤·저장 앞 PIN 규칙 추가(R3-3)
--    (복사 원본: supabase/migrations/20261213000000_member_auth_p1.sql:651-851)
-- 5. fn_bind_existing_member: 시도 제한(bind:<memberId>, 15분 5회) 추가(R2-6)
--    (복사 원본: supabase/migrations/20261213010000_member_auth_enforce.sql:745-845)
--
-- Idempotent: 두 번 실행해도 안전하다.
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. PIN 규칙 헬퍼 (내부 전용, 클라이언트 직접 호출 금지)
-- ------------------------------------------------------------------------------
create or replace function fn_pin_policy_violation(p_pin text, p_last4 text)
returns text
language plpgsql
immutable
set search_path = public as $$
declare
  v_pin text := coalesce(p_pin, '');
  v_last4 text := trim(coalesce(p_last4, ''));
begin
  -- P1: ALL_SAME (6자리가 전부 같은 숫자)
  if v_pin ~ '^([0-9])\1{5}$' then
    return 'ALL_SAME';
  end if;

  -- P2: SEQUENTIAL (한 칸씩 계속 +1 또는 계속 -1; 9->0, 0->9는 연속 아님)
  if v_pin in (
    '012345', '123456', '234567', '345678', '456789',
    '987654', '876543', '765432', '654321', '543210'
  ) then
    return 'SEQUENTIAL';
  end if;

  -- P3: REPEATED_BLOCK (ababab 또는 abcabc)
  if (substr(v_pin, 1, 2) = substr(v_pin, 3, 2) and substr(v_pin, 1, 2) = substr(v_pin, 5, 2))
     or (substr(v_pin, 1, 3) = substr(v_pin, 4, 3)) then
    return 'REPEATED_BLOCK';
  end if;

  -- P4: CONTAINS_PHONE_LAST4 (정확히 숫자 4자리이고 0000이 아닐 때만 검사)
  if v_last4 ~ '^[0-9]{4}$' and v_last4 <> '0000' and strpos(v_pin, v_last4) > 0 then
    return 'CONTAINS_PHONE_LAST4';
  end if;

  return null;
end;
$$;

create or replace function fn_pin_policy_error(p_reason text)
returns jsonb
language sql
immutable
set search_path = public as $$
  select case
    when p_reason is null then null
    when p_reason = 'CONTAINS_PHONE_LAST4' then jsonb_build_object(
      'success', false,
      'code', 'PIN_TOO_WEAK',
      'message', '전화번호 뒷자리가 들어간 PIN은 사용할 수 없습니다.'
    )
    else jsonb_build_object(
      'success', false,
      'code', 'PIN_TOO_WEAK',
      'message', '너무 쉬운 PIN은 사용할 수 없습니다. 다른 번호를 입력해 주세요.'
    )
  end;
$$;

revoke all on function fn_pin_policy_violation(text, text) from public, anon, authenticated;
revoke all on function fn_pin_policy_error(text) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 2. fn_member_claim_pin
-- 복사 원본: supabase/migrations/20261213000000_member_auth_p1.sql:313-476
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
    -- open 모드: 기존 순서와 응답 그대로(R2-4) + 저장/소모 직전 PIN 규칙(R3-3)
    select * into v_member
      from members
     where status in ('ACTIVE', 'INACTIVE')
       and trim(name) = v_name
       and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone_digits
     limit 1
     for update;

    if not found then
      return jsonb_build_object(
        'success', false,
        'code', 'MEMBER_NOT_FOUND',
        'message', '등록된 단원 정보를 찾을 수 없습니다. 이름과 전화번호를 확인해 주세요.'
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

    -- PIN 규칙 검사 (코드 사용 처리 및 저장 직전)
    v_pin_err := fn_pin_policy_error(fn_pin_policy_violation(v_pin, right(v_phone_digits, 4)));
    if v_pin_err is not null then
      return v_pin_err;
    end if;

    if v_must_reset then
      update member_claim_codes
         set used_at = now()
       where id = v_code_row.id;
    end if;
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
-- 3. fn_member_signup_with_invite
-- 복사 원본: supabase/migrations/20261213000000_member_auth_p1.sql:479-648
-- 변경: ALREADY_MEMBER(:589-596) 뒤, used_count 증가(:598) 앞에 PIN 규칙 검사 추가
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
  v_existing_id text;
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

  -- Duplicate pre-check BEFORE consuming invite code
  select id into v_existing_id
    from members
   where status in ('ACTIVE', 'INACTIVE')
     and trim(name) = v_name
     and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone_digits
   limit 1;

  if v_existing_id is not null then
    return jsonb_build_object(
      'success', false,
      'code', 'ALREADY_MEMBER',
      'existingMemberId', v_existing_id,
      'message', '이미 등록된 단원입니다. PIN 설정으로 이동해 주세요.'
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
-- 4. fn_member_update_profile
-- 복사 원본: supabase/migrations/20261213000000_member_auth_p1.sql:651-851
-- 변경: 현재 PIN 일치(:803-810) 뒤, 저장(:812) 앞에 PIN 규칙 검사 추가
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
-- 5. fn_bind_existing_member
-- 복사 원본: supabase/migrations/20261213010000_member_auth_enforce.sql:745-845
-- 변경: R2-6 시도 제한(bind:<memberId>, 15분 5회), 번호 불일치 2분기 기록, 성공 시 정리
-- ------------------------------------------------------------------------------
create or replace function fn_bind_existing_member(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_member_id text := p_payload->>'memberId';
  v_input_phone_raw text := trim(coalesce(p_payload->>'phone', ''));
  v_input_phone text := regexp_replace(v_input_phone_raw, '[^0-9]', '', 'g');
  v_input_last4 text := coalesce(nullif(trim(p_payload->>'phoneLast4'), ''), right(v_input_phone, 4));
  v_row members%rowtype;
  v_stored_phone text;
  v_stored_last4 text;
  v_conflict_id text;
  v_effective_device_id text;
  v_effective_bound_at text;
  v_next_phone text;
  v_next_last4 text;
begin
  if fn_member_auth_enforced() then
    return jsonb_build_object(
      'success', false,
      'code', 'MEMBER_AUTH_ENFORCED',
      'message', 'PIN 로그인 또는 초대 코드 가입을 이용해 주세요.'
    );
  end if;

  if v_member_id is not null and fn_auth_is_locked('bind:' || v_member_id, 5) then
    return jsonb_build_object(
      'success', false,
      'code', 'RATE_LIMITED',
      'message', '시도가 너무 많습니다. 15분 후 다시 시도해 주세요.'
    );
  end if;

  select * into v_row from members where id = v_member_id;
  if not found then
    return jsonb_build_object('success', false, 'message', '단원 정보를 찾을 수 없습니다.');
  end if;

  v_stored_phone := regexp_replace(coalesce(v_row.phone, ''), '[^0-9]', '', 'g');
  v_stored_last4 := coalesce(trim(v_row.phone_last4), '');

  -- Verify full phone or fallback to last 4 digits (treat '', '0000', '----' as unset)
  if v_stored_phone <> '' then
    if v_stored_phone <> v_input_phone then
      perform fn_auth_record_failure('bind:' || v_member_id);
      return jsonb_build_object('success', false, 'message', '전화번호가 등록된 정보와 일치하지 않습니다.');
    end if;
  else
    if v_stored_last4 not in ('', '0000', '----')
       and v_stored_last4 <> right(v_input_phone, 4) then
      perform fn_auth_record_failure('bind:' || v_member_id);
      return jsonb_build_object('success', false, 'message', '전화번호 뒷자리가 일치하지 않습니다.');
    end if;
  end if;

  v_next_phone := v_row.phone;
  if v_stored_phone = '' and v_input_phone_raw <> '' then
    select id into v_conflict_id
      from members
     where id <> v_member_id
       and trim(name) = trim(v_row.name)
       and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_input_phone
       and status in ('ACTIVE', 'INACTIVE')
     limit 1;

    if v_conflict_id is not null then
      return jsonb_build_object(
        'success', false,
        'existingMemberId', v_conflict_id,
        'message', '동일한 이름과 연락처로 등록된 다른 단원이 있습니다.'
      );
    end if;
    v_next_phone := v_input_phone_raw;
  end if;

  v_next_last4 := v_row.phone_last4;
  if v_stored_last4 in ('', '0000', '----') and v_input_last4 <> '' then
    v_next_last4 := v_input_last4;
  end if;

  -- Preserve first bound device if already set
  v_effective_device_id := case
    when coalesce(trim(v_row.bound_device_id), '') = '' then coalesce(p_payload->>'deviceId', '')
    else v_row.bound_device_id
  end;
  v_effective_bound_at := case
    when coalesce(trim(v_row.bound_device_at), '') = '' then fn_get_kst_now_string()
    else v_row.bound_device_at
  end;

  update members
     set phone = v_next_phone,
         phone_last4 = v_next_last4,
         bound_device_id = v_effective_device_id,
         bound_device_at = v_effective_bound_at,
         updated_at = now()
   where id = v_member_id;

  delete from auth_failures where kind = 'bind:' || v_member_id;

  return jsonb_build_object(
    'success', true,
    'message', '기기 연동이 확인되었습니다.',
    'boundDeviceId', v_effective_device_id
  );
end;
$$;

revoke all on function fn_bind_existing_member(jsonb) from public;
grant execute on function fn_bind_existing_member(jsonb) to anon, authenticated;

notify pgrst, 'reload schema';
