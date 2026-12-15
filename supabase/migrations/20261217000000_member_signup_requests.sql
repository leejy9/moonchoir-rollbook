-- ==============================================================================
-- Plan 26d PR-D1: 가입 신청·승인 (member_signup_requests)
-- 복사 패턴: 20261213000000_member_auth_p1.sql (RLS), 20261216000000_member_login_by_name.sql (INSERT)
-- 재실행 안전: create table if not exists / create or replace function / create index if not exists
-- ==============================================================================

-- ------------------------------------------------------------------------------
-- 1. 테이블
-- ------------------------------------------------------------------------------
create table if not exists member_signup_requests (
  id               bigserial primary key,
  name             text not null,
  phone            text not null,
  phone_last4      text not null,
  part             text not null,
  gender           text not null default '',
  pin_hash         text not null,
  privacy_agreed_at text not null,
  status           text not null default 'PENDING',
  member_status    text not null default '',
  member_id        text,
  created_at       timestamptz not null default now(),
  resolved_at      timestamptz,
  resolved_note    text not null default ''
);

create index if not exists idx_member_signup_requests_status
  on member_signup_requests (status, created_at desc);

create unique index if not exists uq_member_signup_pending_name
  on member_signup_requests (trim(name))
  where status = 'PENDING';

alter table member_signup_requests enable row level security;
revoke all on table member_signup_requests from public, anon, authenticated;

-- ------------------------------------------------------------------------------
-- 2. fn_member_request_signup  (anon 호출 가능)
-- ------------------------------------------------------------------------------
create or replace function fn_member_request_signup(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_name         text    := trim(coalesce(p_payload->>'name', ''));
  v_phone        text    := trim(coalesce(p_payload->>'phone', ''));
  v_phone_digits text    := regexp_replace(coalesce(p_payload->>'phone', ''), '[^0-9]', '', 'g');
  v_part         text    := trim(coalesce(p_payload->>'part', ''));
  v_gender       text    := trim(coalesce(p_payload->>'gender', ''));
  v_pin          text    := trim(coalesce(p_payload->>'pin', ''));
  v_privacy      boolean := coalesce((p_payload->>'privacyAgreed')::boolean, false);
  v_last4        text;
  v_pin_err      jsonb;
  v_now_kst      text;
begin
  -- ① 개인정보 미동의
  if v_privacy is not true then
    return jsonb_build_object('success', false, 'code', 'PRIVACY_REQUIRED',
      'message', '개인정보 수집·이용에 동의해 주세요.');
  end if;

  -- ② PIN 형식 (6자리 숫자)
  if not fn_is_valid_pin_format(v_pin) then
    return jsonb_build_object('success', false, 'code', 'INVALID_PIN',
      'message', 'PIN은 6자리 숫자로 입력해 주세요.');
  end if;

  -- ③ 필수 입력·번호 자릿수 (한도 소모 없음)
  if v_name = '' or v_part = ''
     or length(v_phone_digits) < 10 or length(v_phone_digits) > 11 then
    return jsonb_build_object('success', false, 'code', 'INVALID_INPUT',
      'message', '이름, 전화번호(10~11자리), 파트를 정확히 입력해 주세요.');
  end if;

  -- ④ PIN 규칙 (한도 소모 없음)
  v_last4   := right(v_phone_digits, 4);
  v_pin_err := fn_pin_policy_error(fn_pin_policy_violation(v_pin, v_last4));
  if v_pin_err is not null then
    return v_pin_err;
  end if;

  -- ⑤ 잠금 확인 (이후 단계부터 한도 소모)
  if fn_auth_is_locked('signup_phone:' || v_phone_digits, 3)
     or fn_auth_is_locked('signup_global', 30) then
    return jsonb_build_object('success', false, 'code', 'RATE_LIMITED',
      'message', '잠시 후 다시 시도해 주세요. (15분)');
  end if;

  -- ⑥ 한도 기록
  perform fn_auth_record_failure('signup_phone:' || v_phone_digits);
  perform fn_auth_record_failure('signup_global');

  -- ⑦ 이름 직렬화 잠금 후 단원·대기 신청 중복 확인
  perform pg_advisory_xact_lock(hashtext('member_name:' || v_name));

  if fn_member_name_count(v_name) >= 1 then
    return jsonb_build_object('success', false, 'code', 'NAME_TAKEN',
      'message', '같은 이름의 단원이나 신청이 이미 있습니다. 운영진에게 문의해 주세요.');
  end if;

  if exists (
    select 1 from member_signup_requests
     where trim(name) = v_name and status = 'PENDING'
  ) then
    return jsonb_build_object('success', false, 'code', 'NAME_TAKEN',
      'message', '같은 이름의 단원이나 신청이 이미 있습니다. 운영진에게 문의해 주세요.');
  end if;

  -- ⑧ 삽입 (부분 유니크 인덱스 위반 → NAME_TAKEN)
  v_now_kst := fn_get_kst_now_string();
  begin
    insert into member_signup_requests
      (name, phone, phone_last4, part, gender, pin_hash, privacy_agreed_at)
    values
      (v_name, v_phone, v_last4, v_part, v_gender,
       crypt(v_pin, gen_salt('bf', 10)), v_now_kst);
  exception when unique_violation then
    return jsonb_build_object('success', false, 'code', 'NAME_TAKEN',
      'message', '같은 이름의 단원이나 신청이 이미 있습니다. 운영진에게 문의해 주세요.');
  end;

  return jsonb_build_object('success', true,
    'message', '가입 신청이 접수되었습니다. 운영진이 승인하면 이름과 PIN으로 로그인할 수 있습니다.');
end;
$$;

-- ------------------------------------------------------------------------------
-- 3. fn_super_list_signup_requests  (super 관리자 전용)
-- ------------------------------------------------------------------------------
create or replace function fn_super_list_signup_requests(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_pending_count integer;
  v_requests      jsonb;
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  select count(*) into v_pending_count
    from member_signup_requests where status = 'PENDING';

  select coalesce(jsonb_agg(row order by row->>'createdAt' desc), '[]'::jsonb)
    into v_requests
    from (
      -- 대기 전부
      select jsonb_build_object(
        'id',           r.id,
        'name',         r.name,
        'phone',        r.phone,
        'part',         r.part,
        'gender',       r.gender,
        'status',       r.status,
        'memberStatus', r.member_status,
        'memberId',     r.member_id,
        'pendingCount', v_pending_count,
        'createdAt',    to_char(r.created_at at time zone 'Asia/Seoul',
                          'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'),
        'resolvedAt',   case when r.resolved_at is not null
                          then to_char(r.resolved_at at time zone 'Asia/Seoul',
                                 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
                          else null end,
        'resolvedNote', r.resolved_note
      ) as row
        from member_signup_requests r
       where r.status = 'PENDING'
      union all
      -- 처리된 건 최근 100건
      select jsonb_build_object(
        'id',           r.id,
        'name',         r.name,
        'phone',        r.phone,
        'part',         r.part,
        'gender',       r.gender,
        'status',       r.status,
        'memberStatus', r.member_status,
        'memberId',     r.member_id,
        'pendingCount', v_pending_count,
        'createdAt',    to_char(r.created_at at time zone 'Asia/Seoul',
                          'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'),
        'resolvedAt',   case when r.resolved_at is not null
                          then to_char(r.resolved_at at time zone 'Asia/Seoul',
                                 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
                          else null end,
        'resolvedNote', r.resolved_note
      ) as row
        from (
          select * from member_signup_requests
           where status <> 'PENDING'
           order by created_at desc
           limit 100
        ) r
    ) sub;

  return jsonb_build_object(
    'success',      true,
    'pendingCount', v_pending_count,
    'requests',     v_requests
  );
end;
$$;

-- ------------------------------------------------------------------------------
-- 4. fn_super_approve_signup_request  (super 관리자 전용)
-- ------------------------------------------------------------------------------
create or replace function fn_super_approve_signup_request(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_id            bigint;
  v_req           record;
  v_member_status text;
  v_member_id     text;
  v_now_kst       text;
  v_joined_at     text;
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  begin
    v_id := (p_payload->>'id')::bigint;
  exception when others then
    return jsonb_build_object('success', false, 'code', 'INVALID_INPUT',
      'message', '신청 ID가 올바르지 않습니다.');
  end;
  if v_id is null then
    return jsonb_build_object('success', false, 'code', 'INVALID_INPUT',
      'message', '신청 ID가 올바르지 않습니다.');
  end if;

  select * into v_req from member_signup_requests where id = v_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'NOT_FOUND',
      'message', '가입 신청을 찾을 수 없습니다.');
  end if;
  if v_req.status <> 'PENDING' then
    return jsonb_build_object('success', false, 'code', 'ALREADY_RESOLVED',
      'message', '이미 처리된 신청입니다.');
  end if;

  perform pg_advisory_xact_lock(hashtext('member_name:' || trim(v_req.name)));
  if fn_member_name_count(v_req.name) >= 1 then
    return jsonb_build_object('success', false, 'code', 'NAME_TAKEN',
      'message', '같은 이름의 단원이나 신청이 이미 있습니다. 운영진에게 문의해 주세요.');
  end if;

  v_member_status := coalesce(nullif(trim(coalesce(p_payload->>'memberStatus', '')), ''), '준단원');
  v_now_kst       := fn_get_kst_now_string();
  v_joined_at     := substr(v_now_kst, 1, 10);
  v_member_id     := 'mem_' || to_char(now() at time zone 'Asia/Seoul', 'YYYYMMDDHH24MISS')
                     || '_' || substr(encode(gen_random_bytes(4), 'hex'), 1, 6);

  insert into members (id, name, part, phone_last4, phone, role, status,
                       joined_at, member_status, gender, privacy_agreed_at)
  values (v_member_id, v_req.name, v_req.part, v_req.phone_last4, v_req.phone,
          'MEMBER', 'ACTIVE', v_joined_at, v_member_status,
          v_req.gender, v_req.privacy_agreed_at);

  insert into member_credentials (member_id, pin_hash, pin_set_at, pin_must_reset, updated_at)
  values (v_member_id, v_req.pin_hash, v_now_kst, false, now());

  update member_signup_requests
     set status = 'APPROVED', member_id = v_member_id, resolved_at = now()
   where id = v_id;

  return jsonb_build_object('success', true, 'memberId', v_member_id);
end;
$$;

-- ------------------------------------------------------------------------------
-- 5. fn_super_reject_signup_request  (super 관리자 전용)
-- ------------------------------------------------------------------------------
create or replace function fn_super_reject_signup_request(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_id   bigint;
  v_req  record;
  v_note text;
begin
  if not fn_check_admin_token(p_payload->>'adminToken', 'super') then
    return fn_admin_auth_required();
  end if;

  begin
    v_id := (p_payload->>'id')::bigint;
  exception when others then
    return jsonb_build_object('success', false, 'code', 'INVALID_INPUT',
      'message', '신청 ID가 올바르지 않습니다.');
  end;
  if v_id is null then
    return jsonb_build_object('success', false, 'code', 'INVALID_INPUT',
      'message', '신청 ID가 올바르지 않습니다.');
  end if;

  select * into v_req from member_signup_requests where id = v_id for update;
  if not found then
    return jsonb_build_object('success', false, 'code', 'NOT_FOUND',
      'message', '가입 신청을 찾을 수 없습니다.');
  end if;
  if v_req.status <> 'PENDING' then
    return jsonb_build_object('success', false, 'code', 'ALREADY_RESOLVED',
      'message', '이미 처리된 신청입니다.');
  end if;

  v_note := substr(trim(coalesce(p_payload->>'note', '')), 1, 200);

  update member_signup_requests
     set status = 'REJECTED', resolved_at = now(), resolved_note = v_note
   where id = v_id;

  return jsonb_build_object('success', true,
    'message', '가입 신청이 거절되었습니다.');
end;
$$;

-- ------------------------------------------------------------------------------
-- 6. 권한 설정
-- ------------------------------------------------------------------------------
revoke all on function fn_member_request_signup(jsonb)        from public, anon, authenticated;
revoke all on function fn_super_list_signup_requests(jsonb)   from public, anon, authenticated;
revoke all on function fn_super_approve_signup_request(jsonb) from public, anon, authenticated;
revoke all on function fn_super_reject_signup_request(jsonb)  from public, anon, authenticated;

grant execute on function fn_member_request_signup(jsonb)        to anon, authenticated;
grant execute on function fn_super_list_signup_requests(jsonb)   to anon, authenticated;
grant execute on function fn_super_approve_signup_request(jsonb) to anon, authenticated;
grant execute on function fn_super_reject_signup_request(jsonb)  to anon, authenticated;

