/** Supabase 조회에 사용할 허용 목록입니다. 접속·파일 저장·운영 API 연결은 하지 않습니다. */
import {
  fail,
  nullable,
  parseRow,
  record,
  tableShapes,
  text,
  userShape,
  type RowOf,
} from './schema';

// 식별자는 이 코드의 목록에서만 조립합니다. 사용자 입력을 SQL 이름으로 받지 않습니다.
const quote = (name: string) => `"${name}"`;
const objectSql = (fields: Record<string, string>) =>
  `jsonb_build_object(${Object.entries(fields)
    .map(([name, expression]) => `'${name}', ${expression}`)
    .join(', ')})::text as row_json`;

/** 같은 시점의 DB 스냅샷과 실제 읽기 전용 설정을 첫 데이터 조회에서 함께 확인합니다. */
export const captureQuery = `select ${objectSql({
  captured_at: 'statement_timestamp()',
  snapshot_id: 'pg_current_snapshot()::text',
  isolation: "current_setting('transaction_isolation')",
  read_only: "current_setting('transaction_read_only')",
  row_security: "current_setting('row_security')",
})}`;

/** 커뮤니티 새 컬럼을 조용히 버리지 않도록 전체 컬럼 이름을 먼저 대조합니다. auth 비밀 컬럼은 조회하지 않습니다. */
export const columnsQuery = `select ${objectSql({
  table_name: 'table_name',
  column_name: 'column_name',
})} from information_schema.columns
where table_schema = 'public' and table_name in (${Object.keys(tableShapes)
  .map((name) => `'${name}'`)
  .join(', ')}) order by table_name, ordinal_position`;

// 메타데이터 전체를 가져오지 않고 현재 화면이 사용하는 세 후보 문자열만 읽습니다.
// 최종 snapshot에는 JS trim 우선순위와 공개 URL 검사를 통과한 image_url 하나만 남깁니다.
const avatarFields = ['avatar_url', 'picture', 'profile_image_url'] as const;
const userFields: Record<string, string> = Object.fromEntries(
  Object.keys(userShape)
    .filter((name) => name !== 'image_url')
    .map((name) => [name, `u.${quote(name)}`]),
);
const googleAccount =
  "exists (select 1 from auth.identities i where i.user_id = u.id and i.provider = 'google')";
userFields.email = `case when ${googleAccount} then u.email else null end`;
userFields.email_confirmed_at = `case when ${googleAccount} then u.email_confirmed_at else null end`;
for (const name of avatarFields) {
  userFields[name] =
    `case when jsonb_typeof(u.raw_user_meta_data -> '${name}') = 'string'
    then u.raw_user_meta_data ->> '${name}' else null end`;
}

/** 날짜는 JSON을 text로 받아 pg의 Date 변환에 따른 마이크로초 손실을 피합니다. */
export const sourceQueries = {
  users: `select ${objectSql(userFields)} from auth.users u order by u.id`,
  identities: `select ${objectSql({
    id: 'i.id',
    user_id: 'i.user_id',
    provider: 'i.provider',
    provider_id: 'i.provider_id',
    subject: "i.identity_data ->> 'sub'",
    created_at: 'i.created_at',
    updated_at: 'i.updated_at',
  })} from auth.identities i order by i.id`,
  ...Object.fromEntries(
    Object.entries(tableShapes).map(([name, shape]) => [
      name,
      `select ${objectSql(
        Object.fromEntries(
          Object.keys(shape).map((column) => [column, `t.${quote(column)}`]),
        ),
      )} from public.${quote(name)} t order by ${Object.keys(shape)
        .map((column) => `t.${quote(column)}`)
        .join(', ')}`,
    ]),
  ),
  bucket: `select ${objectSql({
    id: 'id',
    public: 'public',
    file_size_limit: 'file_size_limit',
    allowed_mime_types: 'allowed_mime_types',
    versioning_status: 'versioning_status',
  })} from storage.buckets where id = 'community-images'`,
  objects: `select ${objectSql({
    media_id: 'm.id',
    object_id: 'o.id',
    bucket_id: 'o.bucket_id',
    object_path: 'o.name',
    byte_size: "o.metadata ->> 'size'",
    content_type: "o.metadata ->> 'mimetype'",
    created_at: 'o.created_at',
    updated_at: 'o.updated_at',
    is_versioned: 'o.is_versioned',
  })} from public.community_media m left join storage.objects o
    on o.name = m.object_path and o.bucket_id = 'community-images'
    and not o.is_delete_marker and o.archived_at is null
    order by m.id, o.id`,
};

/** 선택한 아바타가 인증 URL일 수 있으면 버리거나 주소를 잘라 바꾸지 않고 검토를 요청합니다. */
function publicAvatar(value: string | null, path: string): string | null {
  if (value === null) return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    fail('AVATAR_REVIEW_REQUIRED', path);
  }
  // 현재 제공자의 공개 아바타 호스트만 허용합니다. 새 호스트는 별도 확인 후 추가합니다.
  const host = url.hostname;
  const publicHost =
    host === 'pbs.twimg.com' ||
    host === 'k.kakaocdn.net' ||
    host === 'img1.kakaocdn.net' ||
    host === 'img2.kakaocdn.net' ||
    host === 'lh3.googleusercontent.com';
  if (
    !publicHost ||
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.port ||
    url.search ||
    url.hash ||
    /[\s\\]/u.test(value)
  ) {
    fail('AVATAR_REVIEW_REQUIRED', path);
  }
  return value;
}

/** auth 메타데이터 전체를 출력하지 않고 화면과 같은 후보 순서로 공개 아바타 하나만 남깁니다. */
export function projectSourceUser(value: unknown, path: string) {
  const fields = Object.keys(userFields);
  const source = record(value, fields, path);
  const candidates = avatarFields.map((name) =>
    nullable(text(0, 2048))(source[name], `${path}.${name}`)?.trim(),
  );
  const image = candidates.find((candidate) => candidate) ?? null;
  const projection = Object.fromEntries(
    Object.keys(userShape).map((name) => [
      name,
      name === 'image_url'
        ? publicAvatar(image, `${path}.image_url`)
        : source[name],
    ]),
  );
  return parseRow(projection, userShape, path);
}

/** 이관 입력에 남길 최소 사용자 행이며 인증 토큰은 포함하지 않습니다. */
export type SourceUser = RowOf<typeof userShape>;
