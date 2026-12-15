-- source-schema-preflight.sql로 원본 컬럼을 확인한 뒤 사용하는 이관 전 집계입니다.
-- 대상: Supabase egeehlsxsibewarlvjhw. SELECT만 실행하며 개인 식별값/본문/파일 경로는 출력하지 않습니다.
-- 다섯 결과 행은 같은 쿼리 시점의 기준선입니다. 조회 뒤 생긴 운영 변경분은 별도로 대조해야 합니다.
with expected(table_name) as (
  values ('profiles'), ('admin_members'), ('community_settings'), ('user_media_usage'),
    ('guestbook_posts'), ('schedule_likes'), ('schedule_reviews'), ('community_media'),
    ('content_reports'), ('media_quota_reservations'), ('community_rate_limits'),
    ('community_public_rate_limits'), ('content_appeals'), ('content_appeal_results')
), identity_summary as (
  select provider, count(*) as identities, count(distinct user_id) as users,
    count(*) filter (where provider_id = '') as empty_provider_ids,
    count(*) filter (where nullif(identity_data ->> 'sub', '') is not null) as with_sub,
    count(*) filter (where identity_data ->> 'sub' = provider_id) as sub_matches_provider_id,
    count(*) - count(distinct provider_id) as duplicate_provider_ids
  from auth.identities group by provider
), live_objects as (
  -- 과거 버전/삭제 표식은 현재 사진 파일과 분리해 집계합니다. 파일을 지우지 않습니다.
  select * from storage.objects
  where bucket_id = 'community-images' and not is_delete_marker and archived_at is null
)
select 'table_counts' as section, jsonb_build_object(
  'auth_users', (select count(*) from auth.users),
  'auth_identities', (select count(*) from auth.identities),
  'profiles', (select count(*) from public.profiles),
  'admin_members', (select count(*) from public.admin_members),
  'community_settings', (select count(*) from public.community_settings),
  'user_media_usage', (select count(*) from public.user_media_usage),
  'guestbook_posts', (select count(*) from public.guestbook_posts),
  'schedule_likes', (select count(*) from public.schedule_likes),
  'schedule_reviews', (select count(*) from public.schedule_reviews),
  'community_media', (select count(*) from public.community_media),
  'content_reports', (select count(*) from public.content_reports),
  'media_quota_reservations', (select count(*) from public.media_quota_reservations),
  'community_rate_limits', (select count(*) from public.community_rate_limits),
  'community_public_rate_limits', (select count(*) from public.community_public_rate_limits),
  'content_appeals', (select count(*) from public.content_appeals),
  'content_appeal_results', (select count(*) from public.content_appeal_results)
) as summary
union all select 'identity_links', jsonb_build_object(
  'providers', (select coalesce(jsonb_agg(to_jsonb(i) order by provider), '[]') from identity_summary i),
  'multi_provider_users', (select count(*) from (select user_id from auth.identities group by user_id having count(distinct provider) > 1) x),
  'users_without_identity', (select count(*) from auth.users u where not exists (select 1 from auth.identities i where i.user_id = u.id)),
  'users_without_profile', (select count(*) from auth.users u where not exists (select 1 from public.profiles p where p.id = u.id)),
  'deleted_users', (select count(*) from auth.users where deleted_at is not null),
  'currently_banned_users', (select count(*) from auth.users where banned_until > now())
)
union all select 'media_inventory', jsonb_build_object(
  'bucket', (select coalesce(jsonb_agg(jsonb_build_object('public', public, 'file_size_limit', file_size_limit, 'allowed_mime_types', allowed_mime_types, 'versioning_status', versioning_status)), '[]') from storage.buckets where id = 'community-images'),
  'all_objects', (select count(*) from storage.objects where bucket_id = 'community-images'),
  'live_objects', (select count(*) from live_objects),
  'archived_objects', (select count(*) from storage.objects where bucket_id = 'community-images' and archived_at is not null),
  'delete_markers', (select count(*) from storage.objects where bucket_id = 'community-images' and is_delete_marker),
  'live_versioned_objects', (select count(*) from live_objects where is_versioned),
  'live_bytes', (select coalesce(sum(case when metadata ->> 'size' ~ '^[0-9]+$' then (metadata ->> 'size')::numeric else 0 end), 0) from live_objects),
  'live_objects_missing_size', (select count(*) from live_objects where coalesce(metadata ->> 'size' ~ '^[0-9]+$', false) = false),
  'media_bytes', (select coalesce(sum(byte_size), 0) from public.community_media),
  'media_missing_live_object', (select count(*) from public.community_media m where not exists (select 1 from live_objects o where o.name = m.object_path)),
  'unlinked_live_objects', (select count(*) from live_objects o where not exists (select 1 from public.community_media m where m.object_path = o.name)),
  'byte_mismatches', (select count(*) from public.community_media m join live_objects o on o.name = m.object_path where case when o.metadata ->> 'size' ~ '^[0-9]+$' then (o.metadata ->> 'size')::numeric <> m.byte_size else true end)
)
union all select 'integrity_and_retention', jsonb_build_object(
  'media_invalid_parent', (select count(*) from public.community_media m where
    (m.guestbook_post_id is null) = (m.schedule_review_id is null)
    or (m.guestbook_post_id is not null and not exists (select 1 from public.guestbook_posts p where p.id = m.guestbook_post_id))
    or (m.schedule_review_id is not null and not exists (select 1 from public.schedule_reviews r where r.id = m.schedule_review_id))),
  'identity_missing_user', (select count(*) from auth.identities i where not exists (select 1 from auth.users u where u.id = i.user_id)),
  'pending_appeal_missing_content', (select count(*) from public.content_appeals a where a.status = 'pending' and
    ((a.content_type = 'guestbook' and not exists (select 1 from public.guestbook_posts p where p.id = a.content_id))
    or (a.content_type = 'review' and not exists (select 1 from public.schedule_reviews r where r.id = a.content_id)))),
  'pending_appeals', (select count(*) from public.content_appeals where status = 'pending'),
  'hidden_guestbook', (select count(*) from public.guestbook_posts where status = 'hidden'),
  'hidden_reviews', (select count(*) from public.schedule_reviews where status = 'hidden'),
  'purging_content', (select (select count(*) from public.guestbook_posts where status = 'purging') + (select count(*) from public.schedule_reviews where status = 'purging')),
  'expired_result_notices', (select count(*) from public.content_appeal_results where expires_at <= now()),
  'expired_upload_reservations', (select count(*) from public.media_quota_reservations where expires_at <= now()),
  'settings', (select jsonb_agg(jsonb_build_object('community_enabled', community_enabled, 'uploads_enabled', uploads_enabled, 'media_views_enabled', media_views_enabled, 'storage_limit_bytes', storage_limit_bytes, 'storage_used_bytes', storage_used_bytes, 'storage_reserved_bytes', storage_reserved_bytes)) from public.community_settings),
  'account_media_totals', (select jsonb_build_object('images', coalesce(sum(image_count), 0), 'bytes', coalesce(sum(bytes_used), 0), 'reserved_images', coalesce(sum(images_reserved), 0), 'reserved_bytes', coalesce(sum(bytes_reserved), 0)) from public.user_media_usage)
)
union all select 'security_catalog', jsonb_build_object(
  'expected_public_tables', (select count(*) from expected),
  'rls_enabled_tables', (select count(*) from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in (select table_name from expected) and c.relrowsecurity),
  'unvalidated_constraints', (select count(*) from pg_constraint k join pg_class c on c.oid = k.conrelid join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'public' and c.relname in (select table_name from expected) and not k.convalidated),
  'checked_at', now()
);
