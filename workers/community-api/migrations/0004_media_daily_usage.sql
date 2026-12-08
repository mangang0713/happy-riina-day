-- 사이트 전체의 R2 호출 시도를 한국 날짜·작업 종류별로 집계합니다.
-- 사용자 ID·IP·사진 경로는 저장하지 않으며 개인별 할당량과는 별개의 비용 보호 장치입니다.
-- 배포 전에 검토·적용해야 할 파일이며 운영 Supabase에는 적용하지 않습니다.
create table if not exists media_daily_usage (
  usage_day date not null,
  operation text not null check (operation in ('read', 'write')),
  request_count integer not null check (request_count >= 1),
  primary key (usage_day, operation)
);

revoke all on media_daily_usage from public;

-- Neon의 앱 실행 역할에는 집계에 필요한 권한만 부여합니다. 과거 집계를 지울 권한은 주지 않습니다.
-- 로컬 개발 DB처럼 이 역할이 없는 환경에서는 DB 소유자의 테스트 권한을 사용합니다.
do $$
begin
  if exists (select 1 from pg_roles where rolname = 'happy_riina_day_app') then
    grant select, insert, update on media_daily_usage to happy_riina_day_app;
  end if;
end $$;
