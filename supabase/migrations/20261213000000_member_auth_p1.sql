-- ==============================================================================
-- Moonchoir Rollbook — Plan 26 Phase 1: Member PIN Auth & Invite Signup
-- (20261213000000_member_auth_p1.sql)
--
-- Additive-only migration (existing client flows remain unchanged):
-- 1. Adds gender, privacy_agreed_at to members (NO pin_hash on members!).
-- 2. Adds locked tables: member_credentials, member_sessions, member_invite_codes,
--    member_claim_codes, member_pin_reset_requests (all RLS-enabled, revoked from
--    public/anon/authenticated).
-- 3. Adds internal auth helpers (revoked from public/anon/authenticated).
-- 4. Adds public member auth RPCs and super-admin invite/PIN management RPCs.
-- 5. Extends fn_get_initial_snapshot() with gender, hasPin, pinMustReset,
--    privacyAgreedAt via LEFT JOIN member_credentials (never exposing pin_hash).
--
-- Idempotent: safe to re-run without errors.
-- ==============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------------------------
-- 1. Extend members table (non-secret additive columns only)
-- ------------------------------------------------------------------------------
alter table members add column if not exists gender text default '';
alter table members add column if not exists privacy_agreed_at text default '';

-- ------------------------------------------------------------------------------
-- 2. New locked tables (RLS enabled + no direct client access)
-- ------------------------------------------------------------------------------
create table if not exists member_credentials (
  member_id text primary key references members(id) on delete cascade,
  pin_hash text not null default '',
  pin_set_at text not null default '',
  pin_must_reset boolean not null default false,
  updated_at timestamptz not null default now()
);
alter table member_credentials enable row level security;
revoke all on table member_credentials from public, anon, authenticated;

create table if not exists member_sessions (
  token_hash text primary key,
  member_id text not null references members(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_used_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists idx_member_sessions_member_id on member_sessions(member_id);
alter table member_sessions enable row level security;
revoke all on table member_sessions from public, anon, authenticated;

create table if not exists member_invite_codes (
  id text primary key,
  code_hash text not null unique,
  code_hint text not null default '',
  max_uses integer not null default 1 check (max_uses >= 1),
  used_count integer not null default 0,
  default_member_status text not null default '준단원',
  note text not null default '',
  expires_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz not null default now()
);
alter table member_invite_codes enable row level security;
revoke all on table member_invite_codes from public, anon, authenticated;

create table if not exists member_claim_codes (
  id bigserial primary key,
  member_id text not null references members(id) on delete cascade,
  code_hash text not null,
  expires_at timestamptz not null,
  used_at timestamptz,
  failed_attempts integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists idx_member_claim_codes_member_id on member_claim_codes(member_id);
alter table member_claim_codes enable row level security;
revoke all on table member_claim_codes from public, anon, authenticated;

create table if not exists member_pin_reset_requests (
  id bigserial primary key,
  member_id text references members(id) on delete set null,
  input_name text not null,
  input_phone_last4 text not null default '',
  status text not null default 'PENDING',
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_note text default ''
);
create index if not exists idx_member_pin_reset_requests_status
  on member_pin_reset_requests(status, created_at desc);
alter table member_pin_reset_requests enable row level security;
revoke all on table member_pin_reset_requests from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 3. Internal helpers (never directly callable by clients)
-- ------------------------------------------------------------------------------
create or replace function fn_member_token_hash(p_token text)
returns text
language sql immutable
set search_path = public, extensions as $$
  select encode(digest(coalesce(p_token, ''), 'sha256'), 'hex');
$$;

create or replace function fn_is_valid_pin_format(p_pin text)
returns boolean
language sql immutable
set search_path = public as $$
  select coalesce(p_pin, '') ~ '^[0-9]{6}$';
$$;

create or replace function fn_generate_random_code(p_alphabet text, p_length integer)
returns text
language plpgsql
set search_path = public, extensions as $$
declare
  v_bytes bytea;
  v_alpha_len integer := length(p_alphabet);
  v_result text := '';
  v_idx integer;
  i integer;
begin
  if v_alpha_len <= 0 or p_length <= 0 then
    return '';
  end if;
  v_bytes := gen_random_bytes(p_length);
  for i in 0 .. (p_length - 1) loop
    v_idx := (get_byte(v_bytes, i) % v_alpha_len) + 1;
    v_result := v_result || substr(p_alphabet, v_idx, 1);
  end loop;
  return v_result;
end;
$$;

create or replace function fn_issue_member_session(p_member_id text)
returns jsonb
language plpgsql
set search_path = public, extensions as $$
declare
  v_token text := encode(gen_random_bytes(32), 'hex');
  v_expires timestamptz := now() + interval '60 days';
begin
  delete from member_sessions
   where expires_at < now() or created_at < now() - interval '180 days';

  insert into member_sessions (token_hash, member_id, expires_at)
  values (fn_member_token_hash(v_token), p_member_id, v_expires);

  return jsonb_build_object(
    'token', v_token,
    'expiresAt', to_char(v_expires at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
  );
end;
$$;

create or replace function fn_check_member_token(p_token text)
returns text
language plpgsql
set search_path = public, extensions as $$
declare
  v_member_id text;
begin
  if p_token is null or length(p_token) < 32 then
    return null;
  end if;

  update member_sessions ms
     set last_used_at = now(),
         expires_at = least(now() + interval '60 days', ms.created_at + interval '180 days')
    from members m
   where ms.token_hash = fn_member_token_hash(p_token)
     and ms.expires_at > now()
     and ms.created_at > now() - interval '180 days'
     and m.id = ms.member_id
     and m.status in ('ACTIVE', 'INACTIVE')
  returning ms.member_id into v_member_id;

  return v_member_id;
end;
$$;

create or replace function fn_resolve_member_alias_ids(p_member_id text)
returns text[]
language sql stable
set search_path = public as $$
  with recursive aliases as (
    select p_member_id as id
    union
    select m.id
      from members m
      join aliases a on m.merged_into_id = a.id
  )
  select coalesce(array_agg(id), array[]::text[])
    from aliases
   where id is not null and id <> '';
$$;

revoke all on function fn_member_token_hash(text) from public, anon, authenticated;
revoke all on function fn_is_valid_pin_format(text) from public, anon, authenticated;
revoke all on function fn_generate_random_code(text, integer) from public, anon, authenticated;
revoke all on function fn_issue_member_session(text) from public, anon, authenticated;
revoke all on function fn_check_member_token(text) from public, anon, authenticated;
revoke all on function fn_resolve_member_alias_ids(text) from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 4. Public Member Auth RPCs
-- ------------------------------------------------------------------------------

-- 4-1. fn_member_login
create or replace function fn_member_login(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_phone_digits text := regexp_replace(coalesce(p_payload->>'phone', ''), '[^0-9]', '', 'g');
  v_pin text := trim(coalesce(p_payload->>'pin', ''));
  v_member record;
  v_session jsonb;
begin
  if v_name = '' or v_phone_digits = '' or not fn_is_valid_pin_format(v_pin) then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_CREDENTIALS',
      'message', '이름, 전화번호 또는 PIN이 일치하지 않습니다.'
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
     and regexp_replace(coalesce(m.phone, ''), '[^0-9]', '', 'g') = v_phone_digits
   limit 1;

  if not found then
    perform fn_auth_record_failure('member:unknown');
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_CREDENTIALS',
      'message', '이름, 전화번호 또는 PIN이 일치하지 않습니다.'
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
      'message', '이름, 전화번호 또는 PIN이 일치하지 않습니다.'
    );
  end if;

  if crypt(v_pin, v_member.pin_hash) <> v_member.pin_hash then
    perform fn_auth_record_failure('member:' || v_member.id);
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_CREDENTIALS',
      'message', '이름, 전화번호 또는 PIN이 일치하지 않습니다.'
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

-- 4-2. fn_member_claim_pin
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
  v_now_kst text;
  v_session jsonb;
begin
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

  if v_name = '' or v_phone_digits = '' then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_INPUT',
      'message', '이름과 전화번호를 정확히 입력해 주세요.'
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

  select coalesce(nullif(trim(value), ''), 'open')
    into v_claim_mode
    from app_config
   where key = 'memberClaimMode';
  v_claim_mode := coalesce(v_claim_mode, 'open');

  if v_claim_mode = 'code_only' or v_must_reset then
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

    update member_claim_codes
       set used_at = now()
     where id = v_code_row.id;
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

-- 4-3. fn_member_signup_with_invite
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

-- 4-4. fn_member_update_profile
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

-- 4-5. fn_member_request_pin_reset
create or replace function fn_member_request_pin_reset(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_phone_digits text := regexp_replace(coalesce(p_payload->>'phone', ''), '[^0-9]', '', 'g');
  v_member_id text;
begin
  if v_name = '' or v_phone_digits = '' then
    return jsonb_build_object(
      'success', false,
      'code', 'INVALID_INPUT',
      'message', '이름과 전화번호를 입력해 주세요.'
    );
  end if;

  if fn_auth_is_locked('pin_reset:' || v_phone_digits, 5)
     or fn_auth_is_locked('pin_reset_global', 30) then
    return jsonb_build_object(
      'success', false,
      'code', 'RATE_LIMITED',
      'message', '초기화 요청이 너무 많습니다. 15분 후 다시 시도해 주세요.'
    );
  end if;

  perform fn_auth_record_failure('pin_reset:' || v_phone_digits);
  perform fn_auth_record_failure('pin_reset_global');

  select id into v_member_id
    from members
   where status in ('ACTIVE', 'INACTIVE')
     and trim(name) = v_name
     and regexp_replace(coalesce(phone, ''), '[^0-9]', '', 'g') = v_phone_digits
   limit 1;

  insert into member_pin_reset_requests (member_id, input_name, input_phone_last4, status)
  values (v_member_id, v_name, right(v_phone_digits, 4), 'PENDING');

  return jsonb_build_object(
    'success', true,
    'message', '초기화 요청이 접수되었습니다. 운영진 확인 후 안내해 드립니다.'
  );
end;
$$;

-- 4-6. fn_member_logout
create or replace function fn_member_logout(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_token text := coalesce(p_payload->>'memberToken', '');
begin
  if v_token <> '' then
    delete from member_sessions
     where token_hash = fn_member_token_hash(v_token);
  end if;
  return jsonb_build_object('success', true);
end;
$$;

-- 4-7. fn_member_session_check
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

revoke all on function fn_member_login(jsonb) from public;
grant execute on function fn_member_login(jsonb) to anon, authenticated;

revoke all on function fn_member_claim_pin(jsonb) from public;
grant execute on function fn_member_claim_pin(jsonb) to anon, authenticated;

revoke all on function fn_member_signup_with_invite(jsonb) from public;
grant execute on function fn_member_signup_with_invite(jsonb) to anon, authenticated;

revoke all on function fn_member_update_profile(jsonb) from public;
grant execute on function fn_member_update_profile(jsonb) to anon, authenticated;

revoke all on function fn_member_request_pin_reset(jsonb) from public;
grant execute on function fn_member_request_pin_reset(jsonb) to anon, authenticated;

revoke all on function fn_member_logout(jsonb) from public;
grant execute on function fn_member_logout(jsonb) to anon, authenticated;

revoke all on function fn_member_session_check(jsonb) from public;
grant execute on function fn_member_session_check(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 5. Super Admin ('super' tier) RPCs
-- ------------------------------------------------------------------------------

-- 5-1. fn_super_create_invite_code
create or replace function fn_super_create_invite_code(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_code text;
  v_code_hint text;
  v_id text;
  v_max_uses integer;
  v_expires_days integer;
  v_expires_at timestamptz;
  v_default_status text;
  v_note text;
  v_created_at timestamptz := now();
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  v_max_uses := greatest(1, coalesce(nullif(p_payload->>'maxUses', '')::integer, 1));
  if (p_payload ? 'expiresInDays') and (p_payload->>'expiresInDays' is null or trim(p_payload->>'expiresInDays') = '') then
    v_expires_at := null;
  else
    v_expires_days := greatest(1, coalesce((p_payload->>'expiresInDays')::integer, 7));
    v_expires_at := v_created_at + make_interval(days => v_expires_days);
  end if;

  v_default_status := coalesce(nullif(trim(p_payload->>'defaultMemberStatus'), ''), '준단원');
  v_note := trim(coalesce(p_payload->>'note', ''));

  -- 8 chars uppercase+digits excluding ambiguous 0/O/1/I
  v_code := fn_generate_random_code('ABCDEFGHJKLMNPQRSTUVWXYZ23456789', 8);
  v_code_hint := substr(v_code, 1, 2) || '******';
  v_id := 'inv_' || to_char(v_created_at at time zone 'Asia/Seoul', 'YYYYMMDDHH24MISS') || '_' || substr(encode(gen_random_bytes(4), 'hex'), 1, 6);

  insert into member_invite_codes (
    id, code_hash, code_hint, max_uses, used_count,
    default_member_status, note, expires_at, created_at
  ) values (
    v_id, fn_member_token_hash(v_code), v_code_hint, v_max_uses, 0,
    v_default_status, v_note, v_expires_at, v_created_at
  );

  return jsonb_build_object(
    'success', true,
    'inviteCode', v_code,
    'invite', jsonb_build_object(
      'id', v_id,
      'codeHint', v_code_hint,
      'maxUses', v_max_uses,
      'usedCount', 0,
      'defaultMemberStatus', v_default_status,
      'note', v_note,
      'expiresAt', case when v_expires_at is not null then to_char(v_expires_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"') else null end,
      'revokedAt', null,
      'createdAt', to_char(v_created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
    )
  );
end;
$$;

-- 5-2. fn_super_list_invite_codes
create or replace function fn_super_list_invite_codes(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_invites jsonb;
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', ic.id,
      'codeHint', ic.code_hint,
      'maxUses', ic.max_uses,
      'usedCount', ic.used_count,
      'defaultMemberStatus', ic.default_member_status,
      'note', ic.note,
      'expiresAt', case when ic.expires_at is not null then to_char(ic.expires_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"') else null end,
      'revokedAt', case when ic.revoked_at is not null then to_char(ic.revoked_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"') else null end,
      'createdAt', to_char(ic.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
    ) order by ic.created_at desc
  ), '[]'::jsonb) into v_invites from member_invite_codes ic;

  return jsonb_build_object(
    'success', true,
    'invites', v_invites
  );
end;
$$;

-- 5-3. fn_super_revoke_invite_code
create or replace function fn_super_revoke_invite_code(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_id text := trim(coalesce(p_payload->>'id', ''));
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  if v_id = '' then
    return jsonb_build_object('success', false, 'message', '초대 코드 ID가 필요합니다.');
  end if;

  update member_invite_codes
     set revoked_at = coalesce(revoked_at, now())
   where id = v_id;

  if not found then
    return jsonb_build_object('success', false, 'message', '초대 코드를 찾을 수 없습니다.');
  end if;

  return jsonb_build_object('success', true, 'id', v_id);
end;
$$;

-- 5-4. fn_super_list_pin_status
create or replace function fn_super_list_pin_status(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_members jsonb;
  v_requests jsonb;
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'name', m.name,
      'part', m.part,
      'phoneLast4', m.phone_last4,
      'memberStatus', m.member_status,
      'status', m.status,
      'hasPin', (coalesce(mc.pin_hash, '') <> ''),
      'pinSetAt', coalesce(mc.pin_set_at, ''),
      'pinMustReset', coalesce(mc.pin_must_reset, false),
      'privacyAgreedAt', coalesce(m.privacy_agreed_at, '')
    ) order by m.name
  ), '[]'::jsonb) into v_members
    from members m
    left join member_credentials mc on mc.member_id = m.id
   where m.status in ('ACTIVE', 'INACTIVE');

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'memberId', r.member_id,
      'inputName', r.input_name,
      'inputPhoneLast4', r.input_phone_last4,
      'status', r.status,
      'createdAt', to_char(r.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'),
      'resolvedAt', case when r.resolved_at is not null then to_char(r.resolved_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"') else null end,
      'resolvedNote', coalesce(r.resolved_note, '')
    ) order by (case when r.status = 'PENDING' then 0 else 1 end), r.created_at desc
  ), '[]'::jsonb) into v_requests
    from member_pin_reset_requests r;

  return jsonb_build_object(
    'success', true,
    'members', v_members,
    'resetRequests', v_requests
  );
end;
$$;

-- 5-5. fn_super_reset_member_pin
create or replace function fn_super_reset_member_pin(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_member_id text := trim(coalesce(p_payload->>'memberId', ''));
  v_note text := trim(coalesce(p_payload->>'note', ''));
  v_claim_code text;
  v_expires_at timestamptz := now() + interval '24 hours';
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  if v_member_id = '' then
    return jsonb_build_object('success', false, 'message', '단원 ID가 필요합니다.');
  end if;

  if not exists (
    select 1 from members where id = v_member_id and status in ('ACTIVE', 'INACTIVE')
  ) then
    return jsonb_build_object('success', false, 'message', '대상 단원을 찾을 수 없습니다.');
  end if;

  insert into member_credentials (member_id, pin_hash, pin_set_at, pin_must_reset, updated_at)
  values (v_member_id, '', '', true, now())
  on conflict (member_id) do update
     set pin_hash = '',
         pin_must_reset = true,
         updated_at = now();

  delete from auth_failures where kind = 'member:' || v_member_id;
  delete from member_sessions where member_id = v_member_id;

  update member_claim_codes
     set used_at = now()
   where member_id = v_member_id
     and used_at is null;

  v_claim_code := fn_generate_random_code('0123456789', 6);

  insert into member_claim_codes (member_id, code_hash, expires_at)
  values (v_member_id, fn_member_token_hash(v_claim_code), v_expires_at);

  update member_pin_reset_requests
     set status = 'RESOLVED',
         resolved_at = now(),
         resolved_note = coalesce(nullif(v_note, ''), resolved_note)
   where member_id = v_member_id
     and status = 'PENDING';

  return jsonb_build_object(
    'success', true,
    'memberId', v_member_id,
    'claimCode', v_claim_code,
    'expiresAt', to_char(v_expires_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
  );
end;
$$;

-- 5-6. fn_super_issue_claim_code
create or replace function fn_super_issue_claim_code(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_member_id text := trim(coalesce(p_payload->>'memberId', ''));
  v_claim_code text;
  v_expires_at timestamptz := now() + interval '24 hours';
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  if v_member_id = '' then
    return jsonb_build_object('success', false, 'message', '단원 ID가 필요합니다.');
  end if;

  if not exists (
    select 1 from members where id = v_member_id and status in ('ACTIVE', 'INACTIVE')
  ) then
    return jsonb_build_object('success', false, 'message', '대상 단원을 찾을 수 없습니다.');
  end if;

  update member_claim_codes
     set used_at = now()
   where member_id = v_member_id
     and used_at is null;

  v_claim_code := fn_generate_random_code('0123456789', 6);

  insert into member_claim_codes (member_id, code_hash, expires_at)
  values (v_member_id, fn_member_token_hash(v_claim_code), v_expires_at);

  return jsonb_build_object(
    'success', true,
    'memberId', v_member_id,
    'claimCode', v_claim_code,
    'expiresAt', to_char(v_expires_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
  );
end;
$$;

revoke all on function fn_super_create_invite_code(jsonb) from public;
grant execute on function fn_super_create_invite_code(jsonb) to anon, authenticated;

revoke all on function fn_super_list_invite_codes(jsonb) from public;
grant execute on function fn_super_list_invite_codes(jsonb) to anon, authenticated;

revoke all on function fn_super_revoke_invite_code(jsonb) from public;
grant execute on function fn_super_revoke_invite_code(jsonb) to anon, authenticated;

revoke all on function fn_super_list_pin_status(jsonb) from public;
grant execute on function fn_super_list_pin_status(jsonb) to anon, authenticated;

revoke all on function fn_super_reset_member_pin(jsonb) from public;
grant execute on function fn_super_reset_member_pin(jsonb) to anon, authenticated;

revoke all on function fn_super_issue_claim_code(jsonb) from public;
grant execute on function fn_super_issue_claim_code(jsonb) to anon, authenticated;

-- ------------------------------------------------------------------------------
-- 6. fn_get_initial_snapshot (add gender, hasPin, pinMustReset, privacyAgreedAt)
-- 복사 원본: supabase/migrations/20261128010000_fix_rpc_sync_phase3.sql:740-943
-- 변경: v_members에 LEFT JOIN member_credentials로 gender, hasPin, pinMustReset,
--       privacyAgreedAt만 추가 (pin_hash 절대 미포함)
-- ------------------------------------------------------------------------------
create or replace function fn_get_initial_snapshot()
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_members jsonb;
  v_schedules jsonb;
  v_rsvp_votes jsonb;
  v_logs jsonb;
  v_locations jsonb;
  v_member_history jsonb;
  v_program_cards jsonb;
  v_comments jsonb;
  v_reactions jsonb;
  v_config jsonb;
begin
  -- 1. Members (explicit '+09:00' offset for KST wall-clock timestamp)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', m.id,
      'name', m.name,
      'part', m.part,
      'phoneLast4', m.phone_last4,
      'phone', m.phone,
      'role', m.role,
      'status', m.status,
      'joinedAt', m.joined_at,
      'memberStatus', m.member_status,
      'note', m.note,
      'boundDeviceId', m.bound_device_id,
      'boundDeviceAt', m.bound_device_at,
      'mergedIntoId', m.merged_into_id,
      'gender', m.gender,
      'hasPin', (coalesce(mc.pin_hash, '') <> ''),
      'pinMustReset', coalesce(mc.pin_must_reset, false),
      'privacyAgreedAt', m.privacy_agreed_at,
      'createdAt', to_char(m.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
    ) order by m.name
  ), '[]'::jsonb) into v_members
    from members m
    left join member_credentials mc on mc.member_id = m.id;

  -- 2. Schedules (targetLat/targetLon alongside latitude/longitude)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', s.id,
      'title', s.title,
      'date', s.date,
      'startTime', s.start_time,
      'endTime', s.end_time,
      'locationName', s.location_name,
      'locationId', s.location_id,
      'latitude', s.latitude,
      'longitude', s.longitude,
      'targetLat', s.latitude,
      'targetLon', s.longitude,
      'radiusMeters', s.radius_meters,
      'category', s.category,
      'checkInPin', s.check_in_pin,
      'description', s.description,
      'programId', s.program_id,
      'seriesId', s.series_id,
      'seriesIndex', s.series_index,
      'seriesTotal', s.series_total,
      'isArchived', s.is_archived,
      'isCancelled', s.is_cancelled,
      'targetAudienceType', s.target_audience_type,
      'targetParts', coalesce(to_jsonb(s.target_parts), '[]'::jsonb),
      'targetMemberIds', coalesce(to_jsonb(s.target_member_ids), '[]'::jsonb),
      'visibility', s.visibility
    ) order by s.date, s.start_time
  ), '[]'::jsonb) into v_schedules from schedules s;

  -- 3. RSVP Votes
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'scheduleId', r.schedule_id,
      'memberId', r.member_id,
      'memberName', r.member_name,
      'part', r.part,
      'status', r.status,
      'reason', r.reason,
      'timestamp', r.timestamp
    )
  ), '[]'::jsonb) into v_rsvp_votes from rsvp_votes r;

  -- 4. Raw Attendance Logs (Ordered by seq to preserve append-order projection)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', l.id,
      'timestamp', l.timestamp,
      'scheduleId', l.schedule_id,
      'memberId', l.member_id,
      'memberName', l.member_name,
      'part', l.part,
      'authMethod', l.auth_method,
      'isVerifiedLocation', l.is_verified_location,
      'adminNote', l.admin_note,
      'distanceMeters', l.distance_meters,
      'deviceId', l.device_id
    ) order by l.seq asc
  ), '[]'::jsonb) into v_logs from attendance_logs l;

  -- 5. Locations
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', loc.id,
      'name', loc.name,
      'address', loc.address,
      'detailAddress', loc.detail_address,
      'entranceNote', loc.entrance_note,
      'latitude', loc.latitude,
      'longitude', loc.longitude,
      'radiusMeters', loc.radius_meters,
      'isDefault', loc.is_default
    ) order by loc.name
  ), '[]'::jsonb) into v_locations from locations loc;

  -- 6. Member History
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', h.id,
      'memberId', h.member_id,
      'name', h.name,
      'status', h.status,
      'part', h.part,
      'startDate', h.start_date,
      'endDate', h.end_date,
      'reason', h.reason,
      'createdAt', h.created_at
    ) order by h.start_date desc
  ), '[]'::jsonb) into v_member_history from member_status_history h;

  -- 7. Program Cards
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', c.id,
      'title', c.title,
      'description', c.description,
      'category', c.category,
      'defaultLocationId', c.default_location_id,
      'defaultStartTime', c.default_start_time,
      'defaultEndTime', c.default_end_time,
      'isArchived', c.is_archived,
      'createdAt', c.created_at,
      'targetAudienceType', c.target_audience_type,
      'targetParts', coalesce(to_jsonb(c.target_parts), '[]'::jsonb),
      'targetMemberIds', coalesce(to_jsonb(c.target_member_ids), '[]'::jsonb)
    ) order by c.created_at desc
  ), '[]'::jsonb) into v_program_cards from program_cards c;

  -- 8. Comments (Ordered by seq asc to preserve event projection folding)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', cmt.id,
      'scheduleId', cmt.schedule_id,
      'memberId', cmt.member_id,
      'memberName', cmt.member_name,
      'part', cmt.part,
      'action', cmt.action,
      'targetId', cmt.target_id,
      'text', cmt.text,
      'timestamp', cmt.timestamp,
      'deviceId', cmt.device_id,
      'receivedAt', to_char(cmt.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
      'mentionMemberIds', to_jsonb(cmt.mention_member_ids)
    ) order by cmt.seq asc
  ), '[]'::jsonb) into v_comments from schedule_comment_events cmt;

  -- 8b. Comment Reactions (Ordered by seq asc)
  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', r.id,
      'commentId', r.comment_id,
      'scheduleId', r.schedule_id,
      'memberId', r.member_id,
      'emoji', r.emoji,
      'action', r.action,
      'deviceId', r.device_id,
      'receivedAt', to_char(r.received_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')
    ) order by r.seq asc
  ), '[]'::jsonb) into v_reactions from comment_reaction_events r;

  -- 9. Config (Key-Value map from app_config)
  select coalesce(jsonb_object_agg(cfg.key, cfg.value), '{}'::jsonb)
    into v_config from app_config cfg;

  return jsonb_build_object(
    'success', true,
    'timestamp', fn_get_kst_now_string(),
    'data', jsonb_build_object(
      'members', v_members,
      'schedules', v_schedules,
      'rsvpVotes', v_rsvp_votes,
      'logs', v_logs,
      'locations', v_locations,
      'memberHistory', v_member_history,
      'programCards', v_program_cards,
      'comments', v_comments,
      'reactions', v_reactions,
      'config', v_config
    )
  );
end;
$$;

revoke all on function fn_get_initial_snapshot() from public;
grant execute on function fn_get_initial_snapshot() to anon, authenticated;

notify pgrst, 'reload schema';
