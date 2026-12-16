/** 조회 SQL 시험 전용 Supabase 모양의 합성 원본입니다. 실제 Supabase 마이그레이션을 실행하지 않습니다. */
import type { Client } from 'pg';
import { localTarget, RehearsalError } from './localTarget';
import { tableShapes } from './schema';
import { created, fixture, id } from './syntheticFixture';

/** 공개 가짜 표식으로 비밀 컬럼·메타데이터가 조회 결과에 섞이는지 검사합니다. */
export const secretCanary = 'QA_ONLY_EXCLUDED_AUTH_SECRET';
export const syntheticAvatar = 'https://pbs.twimg.com/profile_images/qa.png';

const dateColumns = new Set([
  'created_at',
  'updated_at',
  'community_terms_accepted_at',
  'hidden_at',
  'purge_after',
  'window_start',
  'submitted_at',
  'decided_at',
  'content_created_at',
  'expires_at',
]);
const uuidColumns = new Set([
  'id',
  'user_id',
  'owner_id',
  'reporter_id',
  'author_id',
  'content_id',
  'guestbook_post_id',
  'schedule_review_id',
]);
const bigintColumns = new Set([
  'storage_limit_bytes',
  'storage_used_bytes',
  'storage_reserved_bytes',
  'bytes_used',
  'bytes_reserved',
]);
const integerColumns = new Set([
  'image_count',
  'images_reserved',
  'byte_size',
  'request_count',
]);
const booleanColumns = new Set([
  'community_enabled',
  'uploads_enabled',
  'media_views_enabled',
]);
const quote = (name: string) => `"${name}"`;

/** 기존 DB를 건드리지 않도록 실행 표식과 비어 있는 새 DB인지 함께 확인합니다. */
export async function seedSyntheticSource(db: Client, url: string) {
  const target = localTarget(url);
  const {
    rows: [owned],
  } = await db.query(`select current_database() as name,
    shobj_description(oid, 'pg_database') as marker,
    (select count(*)::integer from information_schema.tables where table_schema = 'public') as tables,
    (select count(*)::integer from information_schema.schemata where schema_name in ('auth', 'storage')) as schemas
    from pg_database where datname = current_database()`);
  if (
    owned.name !== target.config.database ||
    owned.marker !== target.marker ||
    owned.tables !== 0 ||
    owned.schemas !== 0
  ) {
    throw new RehearsalError('SOURCE_FIXTURE_REQUIRES_OWN_EMPTY_DATABASE');
  }

  const input = fixture();
  input.tables.guestbook_posts[0].body =
    "[QA] '); DROP TABLE profiles; -- 한글 🌹";
  // 실제 커서가 두 묶음 이상을 읽는지 확인합니다. 원래 개발 DB의 집계를 늘리지 않습니다.
  input.tables.community_public_rate_limits = Array.from(
    { length: 129 },
    (_, i) => ({
      ...input.tables.community_public_rate_limits[0],
      ip_hash: `qa-source-hash-${i}`,
    }),
  );
  await db.query('begin');
  try {
    await db.query(`create schema auth; create schema storage;
      create table auth.users (
        id uuid primary key, email text, email_confirmed_at timestamptz,
        raw_user_meta_data jsonb, created_at timestamptz, updated_at timestamptz,
        deleted_at timestamptz, banned_until timestamptz,
        encrypted_password text, confirmation_token text, recovery_token text
      );
      create table auth.identities (
        id uuid primary key, user_id uuid references auth.users(id), provider text,
        provider_id text, identity_data jsonb, created_at timestamptz, updated_at timestamptz
      );
      create table storage.buckets (
        id text primary key, public boolean, file_size_limit bigint,
        allowed_mime_types text[], versioning_status text
      );
      create table storage.objects (
        id uuid primary key, bucket_id text references storage.buckets(id), name text,
        metadata jsonb, created_at timestamptz, updated_at timestamptz,
        is_delete_marker boolean, archived_at timestamptz, is_versioned boolean
      )`);
    for (const [name, shape] of Object.entries(tableShapes)) {
      const fields = Object.keys(shape).map((column) => {
        const type =
          name === 'community_settings' && column === 'id'
            ? 'boolean'
            : dateColumns.has(column)
              ? 'timestamptz'
              : uuidColumns.has(column)
                ? 'uuid'
                : bigintColumns.has(column)
                  ? 'bigint'
                  : integerColumns.has(column)
                    ? 'integer'
                    : booleanColumns.has(column)
                      ? 'boolean'
                      : column === 'rating'
                        ? 'smallint'
                        : 'text';
        return `${quote(column)} ${type}`;
      });
      await db.query(
        `create table public.${quote(name)} (${fields.join(', ')})`,
      );
    }
    for (const user of input.users) {
      await db.query(
        `insert into auth.users values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$9)`,
        [
          user.id,
          user.email ?? 'exclude-this@example.test',
          created,
          JSON.stringify({
            avatar_url: user.id === id(1) ? ' \t ' : null,
            picture: user.id === id(1) ? syntheticAvatar : null,
            profile_image_url: null,
            private_field: secretCanary,
            access_token: secretCanary,
          }),
          user.created_at,
          user.updated_at,
          user.deleted_at,
          user.banned_until,
          secretCanary,
        ],
      );
    }
    for (const identity of input.identities) {
      await db.query(
        'insert into auth.identities values ($1,$2,$3,$4,$5,$6,$7)',
        [
          identity.id,
          identity.user_id,
          identity.provider,
          identity.provider_id,
          JSON.stringify({ sub: identity.subject, access_token: secretCanary }),
          identity.created_at,
          identity.updated_at,
        ],
      );
    }
    for (const [name, rows] of Object.entries(input.tables)) {
      for (const row of rows) {
        const fields = Object.keys(row);
        await db.query(
          `insert into public.${quote(name)} (${fields.map(quote).join(',')})
          values (${fields.map((_, i) => `$${i + 1}`).join(',')})`,
          Object.values(row),
        );
      }
    }
    await db.query(`insert into storage.buckets values
      ('community-images', false, 1048576, array['image/jpeg','image/png','image/webp'], 'DISABLED')`);
    for (const [i, media] of input.tables.community_media.entries()) {
      await db.query(
        `insert into storage.objects values ($1,'community-images',$2,$3,$4,$4,false,null,false)`,
        [
          id(1000 + i),
          media.object_path,
          JSON.stringify({
            size: media.byte_size,
            mimetype: media.content_type,
            excluded: secretCanary,
          }),
          created,
        ],
      );
    }
    // 미연결 파일·과거 버전·삭제 표식이 조회 대상에 포함되지 않는지 확인합니다.
    await db.query(
      `insert into storage.objects values
      ($1,'community-images','qa/orphan.webp','{"size":1}',now(),now(),false,null,false),
      ($2,'community-images',$4,'{"size":1}',now(),now(),false,now(),true),
      ($3,'community-images',$4,'{"size":1}',now(),now(),true,null,false)`,
      [
        id(1100),
        id(1101),
        id(1102),
        input.tables.community_media[0].object_path,
      ],
    );
    await db.query('commit');
    return input;
  } catch (error) {
    await db.query('rollback');
    throw error;
  }
}
