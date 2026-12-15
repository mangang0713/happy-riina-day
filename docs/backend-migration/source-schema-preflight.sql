-- 운영 이관 전에 실제 테이블/컬럼 정의가 저장소 스키마와 같은지 확인합니다.
-- Supabase 프로젝트 egeehlsxsibewarlvjhw의 SQL Editor에서 사용하는 조회 전용 파일입니다.
-- 사용자/게시물/사진 행과 토큰 값은 조회하지 않으며 스키마나 데이터를 변경하지 않습니다.
-- 예상 테이블이 없거나 조회 권한이 없으면 column_count=0으로 표시합니다.
-- 결과 확인 전에는 identity 행 ID를 provider 계정 ID로 가정하거나 이관을 시작하지 않습니다.
with expected(schema_name, table_name) as (
  values
    ('auth', 'users'),
    ('auth', 'identities'),
    ('public', 'profiles'),
    ('public', 'admin_members'),
    ('public', 'community_settings'),
    ('public', 'user_media_usage'),
    ('public', 'guestbook_posts'),
    ('public', 'schedule_likes'),
    ('public', 'schedule_reviews'),
    ('public', 'community_media'),
    ('public', 'content_reports'),
    ('public', 'media_quota_reservations'),
    ('public', 'community_rate_limits'),
    ('public', 'community_public_rate_limits'),
    ('public', 'content_appeals'),
    ('public', 'content_appeal_results'),
    ('storage', 'buckets'),
    ('storage', 'objects')
)
select
  e.schema_name || '.' || e.table_name as source_table,
  count(c.column_name) as column_count,
  coalesce(
    string_agg(
      format('%I:%s%s', c.column_name, c.udt_name,
        case when c.is_nullable = 'NO' then ' NOT NULL' else '' end),
      ', ' order by c.ordinal_position
    ) filter (where c.column_name is not null),
    'MISSING_OR_NOT_VISIBLE'
  ) as column_definitions
from expected e
left join information_schema.columns c
  on c.table_schema = e.schema_name and c.table_name = e.table_name
group by e.schema_name, e.table_name
order by e.schema_name, e.table_name;
