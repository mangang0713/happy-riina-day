/** 운영 이관 입력의 허용 필드만 읽습니다. DB·파일·네트워크에는 접근하지 않습니다. */
export type MigrationScalar = string | number | boolean | null;
/** 허용된 필드 검사와 TS 타입을 함께 관리해 실제 이관 입력 계약이 갈라지지 않게 합니다. */
type Rule<T> = (value: unknown, path: string) => T;
type Shape = Record<string, Rule<MigrationScalar>>;
export type RowOf<S> = {
  [K in keyof S]: S[K] extends Rule<infer T> ? T : never;
};

/** 오류에는 위치·분류만 남기고 사용자 ID·이메일·본문을 포함하지 않습니다. */
export class MigrationValidationError extends Error {
  constructor(
    readonly code: string,
    readonly path: string,
  ) {
    super(`${code}: ${path}`);
    this.name = 'MigrationValidationError';
  }
}

export function fail(code: string, path: string): never {
  throw new MigrationValidationError(code, path);
}

/** 누락 필드와 예상하지 못한 추가 필드를 모두 막아 스키마 변경을 숨기지 않습니다. */
export function record(value: unknown, keys: readonly string[], path: string) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    fail('INVALID_OBJECT', path);
  }
  const row = value as Record<string, unknown>;
  if (
    keys.some((key) => !Object.hasOwn(row, key)) ||
    Object.keys(row).some((key) => !keys.includes(key))
  ) {
    fail('UNEXPECTED_FIELDS', path);
  }
  return row;
}

/** 표 누락을 빈 표로 착각하지 않도록 입력에 배열이 명시됐는지 확인합니다. */
export function rows(value: unknown, path: string): unknown[] {
  if (!Array.isArray(value)) fail('INVALID_ARRAY', path);
  return value;
}

/** 원문을 자르지 않고 DB 글자 수 한도와 저장할 수 없는 NUL 문자를 검사합니다. */
export function text(min: number, max: number): Rule<string> {
  return (value, path) => {
    if (
      typeof value !== 'string' ||
      [...value].length < min ||
      [...value].length > max ||
      value.includes('\0')
    ) {
      fail('INVALID_TEXT', path);
    }
    return value;
  };
}

/** 사용자·글의 UUID를 새로 만들지 않고 같은 DB 키의 표기만 정규화합니다. */
export const uuid: Rule<string> = (value, path) => {
  const result = text(36, 36)(value, path);
  if (
    !/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i.test(result)
  ) {
    fail('INVALID_UUID', path);
  }
  return result.toLowerCase();
};

/** 용량·집계가 DB 범위를 넘거나 이미 정밀도를 잃은 숫자이면 변환을 막습니다. */
export function integer(
  min: number,
  max = Number.MAX_SAFE_INTEGER,
): Rule<number> {
  return (value, path) => {
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < min ||
      value > max
    ) {
      fail('INVALID_INTEGER', path);
    }
    return value;
  };
}

/** 알 수 없는 제공자·공개 상태를 비슷한 값으로 추측해 바꾸지 않습니다. */
export function oneOf<const T extends readonly string[]>(
  values: T,
): Rule<T[number]> {
  return (value, path) => {
    if (typeof value !== 'string' || !values.includes(value)) {
      fail('INVALID_ENUM', path);
    }
    return value as T[number];
  };
}

/** 탈퇴한 글의 작성자 등 원본의 null 연결은 그대로 보존합니다. */
export function nullable<T>(rule: Rule<T>): Rule<T | null> {
  return (value, path) => (value === null ? null : rule(value, path));
}

/** 문자열 'false'를 켜진 스위치로 잘못 해석하지 않도록 실제 boolean만 받습니다. */
export const booleanValue: Rule<boolean> = (value, path) => {
  if (typeof value !== 'boolean') fail('INVALID_BOOLEAN', path);
  return value;
};

/** PostgreSQL의 마이크로초·시간대 문자열을 그대로 보존합니다. Date로 다시 직렬화하지 않습니다. */
export const timestamp: Rule<string> = (value, path) => {
  const result = text(20, 40)(value, path);
  const parts =
    /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.(\d{1,6}))?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/.exec(
      result,
    );
  if (!parts || !Number.isFinite(Date.parse(result))) {
    fail('INVALID_TIMESTAMP', path);
  }
  const [year, month, day] = parts.slice(1, 4).map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (year < 1 || month < 1 || month > 12 || day < 1 || day > days[month - 1]) {
    fail('INVALID_TIMESTAMP', path);
  }
  return result;
};

/** 비교할 때도 밀리초 아래 세 자리를 잃지 않아 보존 기한의 역전을 놓치지 않습니다. */
export function micros(value: string): bigint {
  const fraction = /\.(\d+)(?:Z|[+-])/.exec(value)?.[1] ?? '';
  return (
    BigInt(Date.parse(value)) * 1000n +
    BigInt(fraction.padEnd(6, '0').slice(3) || '0')
  );
}

/** 허용 필드만 새 객체로 투영해 원본을 바꾸거나 민감한 추가 필드를 넘기지 않습니다. */
export function parseRow<S extends Shape>(
  value: unknown,
  shape: S,
  path: string,
): RowOf<S> {
  const source = record(value, Object.keys(shape), path);
  const result: Record<string, MigrationScalar> = {};
  for (const [key, rule] of Object.entries(shape)) {
    result[key] = rule(source[key], `${path}.${key}`);
  }
  // 모든 필드를 위의 규칙으로 검사한 뒤에만 호출자에게 구체적인 행 타입을 제공합니다.
  return result as RowOf<S>;
}

/** auth.users 원본 전체가 아닌, 이후 암호화 내보내기에서 선택할 최소 투영입니다. */
export const userShape = {
  id: uuid,
  email: nullable(text(1, 254)),
  email_confirmed_at: nullable(timestamp),
  image_url: nullable(text(1, 2048)),
  created_at: timestamp,
  updated_at: nullable(timestamp),
  deleted_at: nullable(timestamp),
  banned_until: nullable(timestamp),
};
export const identityShape = {
  id: uuid,
  user_id: uuid,
  provider: oneOf(['google', 'x', 'kakao']),
  provider_id: text(1, 200),
  subject: text(1, 200),
  created_at: nullable(timestamp),
  updated_at: nullable(timestamp),
};
export type SourceProvider = RowOf<typeof identityShape>['provider'];

const dates = { created_at: timestamp, updated_at: timestamp };
const content = {
  id: uuid,
  user_id: nullable(uuid),
  author_name: text(1, 40),
  body: text(2, 1200),
  status: oneOf(['published', 'hidden', 'purging']),
  moderation_reason: nullable(text(1, 1000)),
  hidden_at: nullable(timestamp),
  purge_after: nullable(timestamp),
  ...dates,
};
const target = {
  content_type: oneOf(['guestbook', 'review']),
  content_id: uuid,
};

/** 각 표의 필드를 허용 목록으로 정해 비밀값 복사나 새 컬럼의 조용한 유실을 막습니다. */
export const tableShapes = {
  profiles: {
    id: uuid,
    display_name: text(1, 40),
    community_terms_accepted_at: nullable(timestamp),
    community_terms_version: nullable(text(1, 100)),
    ...dates,
  },
  admin_members: { user_id: uuid, created_at: timestamp },
  community_settings: {
    id: booleanValue,
    community_enabled: booleanValue,
    uploads_enabled: booleanValue,
    media_views_enabled: booleanValue,
    storage_limit_bytes: integer(1048576, 1073741824),
    storage_used_bytes: integer(0),
    storage_reserved_bytes: integer(0),
    updated_at: timestamp,
  },
  user_media_usage: {
    user_id: uuid,
    image_count: integer(0, 10),
    bytes_used: integer(0, 10485760),
    images_reserved: integer(0),
    bytes_reserved: integer(0),
    updated_at: timestamp,
  },
  guestbook_posts: content,
  schedule_likes: {
    id: uuid,
    schedule_id: text(1, 100),
    user_id: uuid,
    created_at: timestamp,
  },
  schedule_reviews: {
    ...content,
    schedule_id: text(1, 100),
    rating: integer(1, 5),
  },
  community_media: {
    id: uuid,
    owner_id: nullable(uuid),
    guestbook_post_id: nullable(uuid),
    schedule_review_id: nullable(uuid),
    object_path: text(1, 1024),
    content_type: oneOf(['image/jpeg', 'image/png', 'image/webp']),
    byte_size: integer(1, 1048576),
    created_at: timestamp,
  },
  content_reports: {
    id: uuid,
    reporter_id: nullable(uuid),
    ...target,
    reason: text(1, 80),
    details: nullable(text(0, 500)),
    target_excerpt: text(0, 500),
    target_author: text(0, 40),
    status: oneOf(['open', 'reviewed', 'actioned', 'dismissed']),
    created_at: timestamp,
  },
  media_quota_reservations: {
    id: uuid,
    user_id: uuid,
    byte_size: integer(1, 1048576),
    created_at: timestamp,
    expires_at: timestamp,
  },
  community_rate_limits: {
    user_id: uuid,
    action: text(1, 100),
    window_start: timestamp,
    request_count: integer(0, 2147483647),
  },
  community_public_rate_limits: {
    ip_hash: text(1, 256),
    action: text(1, 100),
    window_start: timestamp,
    request_count: integer(0, 2147483647),
  },
  content_appeals: {
    id: uuid,
    ...target,
    author_id: nullable(uuid),
    reason: text(1, 1000),
    status: oneOf(['pending', 'approved', 'rejected']),
    submitted_at: timestamp,
    decided_at: nullable(timestamp),
    decision_reason: nullable(text(0, 1000)),
  },
  content_appeal_results: {
    id: uuid,
    author_id: uuid,
    content_type: oneOf(['guestbook', 'review']),
    content_created_at: timestamp,
    decision_reason: text(1, 1000),
    decided_at: timestamp,
    expires_at: timestamp,
  },
};
export type TableName = keyof typeof tableShapes;
/** 검사한 커뮤니티 14개 표의 행이며, 작성자 참조는 기존 UUID의 문자열입니다. */
export type CommunityTables = {
  [K in TableName]: RowOf<(typeof tableShapes)[K]>[];
};

/** 14개 원본 표를 모두 검사하며 누락된 표를 임의로 생략하지 않습니다. */
export function parseTables(value: unknown): CommunityTables {
  const source = record(value, Object.keys(tableShapes), 'tables');
  const result: Record<string, unknown> = {};
  for (const [name, shape] of Object.entries(tableShapes)) {
    result[name] = rows(source[name], `tables.${name}`).map((row, index) =>
      parseRow(row, shape, `tables.${name}[${index}]`),
    );
  }
  return result as CommunityTables;
}

type DataRow = Record<string, MigrationScalar>;
export const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** 입력 순서를 유지해 오류 위치를 원본 행 번호로 알리고, 키의 실제 값은 노출하지 않습니다. */
export function assertUnique<T extends DataRow>(
  list: T[],
  keys: readonly (keyof T)[],
  path: string,
  include?: (row: T) => boolean,
) {
  const key = (row: T) =>
    JSON.stringify(
      keys.map((name) => {
        const value = row[name];
        // PostgreSQL은 다른 시간대 표기라도 같은 시각이면 동일한 시간별 집계 키로 봅니다.
        return name === 'window_start' && typeof value === 'string'
          ? micros(value).toString()
          : value;
      }),
    );
  const seen = new Set<string>();
  list.forEach((row, index) => {
    if (include && !include(row)) return;
    const value = key(row);
    if (seen.has(value)) fail('DUPLICATE_ROW', `${path}[${index}]`);
    seen.add(value);
  });
}
