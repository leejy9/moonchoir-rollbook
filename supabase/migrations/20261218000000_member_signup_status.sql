-- ==============================================================================
-- Plan 26d 후속: 가입 신청자가 자기 신청 상태(대기·승인·거절)를 확인한다.
-- 로그인 화면에서 "이름 + 가입 때 정한 비밀번호"로만 조회되므로 남의 신청 상태는 알 수 없다.
-- 재실행 안전: create or replace function.
-- ==============================================================================

create or replace function fn_member_signup_status(p_payload jsonb)
returns jsonb
security definer
set search_path = public, extensions
language plpgsql as $$
declare
  v_name text := trim(coalesce(p_payload->>'name', ''));
  v_pin  text := trim(coalesce(p_payload->>'pin', ''));
  v_req  record;
begin
  if v_name = '' or not fn_is_valid_pin_format(v_pin) then
    return jsonb_build_object('success', false, 'code', 'NOT_FOUND',
      'message', '가입 신청 내역을 찾을 수 없습니다.');
  end if;

  if fn_auth_is_locked('signup_status:' || v_name, 5) then
    return jsonb_build_object('success', false, 'code', 'RATE_LIMITED',
      'message', '잠시 후 다시 시도해 주세요. (15분)');
  end if;

  -- 같은 이름의 신청 중 이 비밀번호로 만든 가장 최근 것
  select id, status, resolved_note, resolved_at, created_at
    into v_req
    from member_signup_requests
   where trim(name) = v_name
     and pin_hash = crypt(v_pin, pin_hash)
   order by id desc
   limit 1;

  if not found then
    perform fn_auth_record_failure('signup_status:' || v_name);
    return jsonb_build_object('success', false, 'code', 'NOT_FOUND',
      'message', '가입 신청 내역을 찾을 수 없습니다.');
  end if;

  return jsonb_build_object(
    'success', true,
    'status', v_req.status,
    'note', v_req.resolved_note,
    'createdAt', to_char(v_req.created_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"'),
    'resolvedAt', case when v_req.resolved_at is not null
      then to_char(v_req.resolved_at at time zone 'Asia/Seoul', 'YYYY-MM-DD"T"HH24:MI:SS"+09:00"')
      else null end
  );
end;
$$;

revoke all on function fn_member_signup_status(jsonb) from public, anon, authenticated;
grant execute on function fn_member_signup_status(jsonb) to anon, authenticated;
