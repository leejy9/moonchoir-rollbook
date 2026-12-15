insert into app_config (key, value, description)
values ('memberClaimMode', 'code_only', 'Plan 26b: 처음 PIN 설정은 운영진 일회용 코드가 있어야 한다')
on conflict (key) do update set value = excluded.value;
