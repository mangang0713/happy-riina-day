/** 운영 API에서 불러오지 않는 로컬 리허설입니다. 실제 원본 importer가 아닙니다. */
import { createHash } from 'node:crypto';
import { Client } from 'pg';
import {
  buildMigrationDraft,
  type MigrationDraft,
  type MigrationOptions,
} from './buildMigrationDraft';
import { localTarget, RehearsalError } from './localTarget';
import { micros, tableShapes, type MigrationScalar } from './schema';

type DataRow = Record<string, MigrationScalar>;
/** 보고서에는 표별 건수·해시와 새 행 수만 남깁니다. 개인별 값은 반환하지 않습니다. */
export type RehearsalReport = {
  inserted: number;
  tables: Record<string, { count: number; sha256: string }>;
};

// 식별자는 코드의 허용 목록에서만 가져오고 데이터 값은 항상 SQL 매개변수로 전달합니다.
const userColumns = [
  'id',
  'name',
  'email',
  'emailVerified',
  'image',
  'createdAt',
  'updatedAt',
];
const accountColumns = [
  'id',
  'userId',
  'accountId',
  'providerId',
  'createdAt',
  'updatedAt',
];
const tokenColumns = [
  'accessToken',
  'refreshToken',
  'idToken',
  'accessTokenExpiresAt',
  'refreshTokenExpiresAt',
  'scope',
  'password',
];
const columns: Record<string, string[]> = {
  user: userColumns,
  account: [...accountColumns, ...tokenColumns],
  ...Object.fromEntries(
    Object.entries(tableShapes).map(([name, shape]) => [
      name,
      Object.keys(shape),
    ]),
  ),
  // 원본에는 없는 예약 부모 정보는 새 예약을 만들지 않고 빈 표로만 검증합니다.
  media_quota_reservations: [
    ...Object.keys(tableShapes.media_quota_reservations),
    'parent_type',
    'parent_id',
    'object_path',
  ],
};
const untouchedTables = ['session', 'verification', 'media_daily_usage'];
const quote = (identifier: string) => `"${identifier}"`;
const timestampColumns = new Set([
  'createdAt',
  'updatedAt',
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

/** PostgreSQL의 UTC 표기와 입력의 다른 시간대를 마이크로초 정수로 비교합니다. */
function digest(rows: DataRow[]) {
  const canonical = rows
    .map((row) =>
      JSON.stringify(
        Object.fromEntries(
          Object.keys(row)
            .sort()
            .map((key) => {
              const value = row[key];
              return [
                key,
                timestampColumns.has(key) && typeof value === 'string'
                  ? micros(value).toString()
                  : value,
              ];
            }),
        ),
      ),
    )
    .sort();
  return {
    count: rows.length,
    sha256: createHash('sha256')
      .update(JSON.stringify(canonical))
      .digest('hex'),
  };
}

/** 처음 만들 때 붙인 DB 표식도 검사해 이름만 비슷한 기존 DB는 수정하지 않습니다. */
async function assertOwned(
  client: Client,
  target: ReturnType<typeof localTarget>,
) {
  const {
    rows: [row],
  } = await client.query(
    `select current_database() as database, current_user as role,
      shobj_description(oid, 'pg_database') as marker
      from pg_database where datname = current_database()`,
  );
  if (
    row?.database !== target.config.database ||
    row.role !== 'archive' ||
    row.marker !== target.marker
  ) {
    throw new RehearsalError('LOCAL_DATABASE_NOT_OWNED');
  }
}

/** 알려진 19개 표만 있는지 확인하고, 추가 컬럼의 조용한 누락도 막습니다. */
async function assertSchema(client: Client) {
  const { rows } = await client.query<{
    table_name: string;
    column_name: string;
  }>(
    `select table_name, column_name from information_schema.columns where table_schema = 'public'`,
  );
  const actual: Record<string, string[]> = {};
  for (const row of rows) (actual[row.table_name] ??= []).push(row.column_name);
  const names = [...Object.keys(columns), ...untouchedTables].sort();
  if (JSON.stringify(Object.keys(actual).sort()) !== JSON.stringify(names)) {
    throw new RehearsalError('TARGET_SCHEMA_MISMATCH');
  }
  for (const [name, expected] of Object.entries(columns)) {
    if (
      JSON.stringify(actual[name].sort()) !==
      JSON.stringify([...expected].sort())
    ) {
      throw new RehearsalError('TARGET_SCHEMA_MISMATCH');
    }
  }
}

/** DB 내부에서 JSON으로 투영해 pg의 Date 변환이 마이크로초를 버리지 않게 합니다. */
async function readTables(client: Client): Promise<Record<string, DataRow[]>> {
  const result: Record<string, DataRow[]> = {};
  for (const name of [...Object.keys(columns), ...untouchedTables]) {
    const { rows } = await client.query<{ data: DataRow }>(
      `select to_jsonb(t) as data from public.${quote(name)} t`,
    );
    result[name] = rows.map((row) => row.data);
  }
  return result;
}

function expectedTables(draft: MigrationDraft): Record<string, DataRow[]> {
  return {
    user: draft.authUsers,
    account: draft.authAccounts.map((row) => ({
      ...row,
      ...Object.fromEntries(tokenColumns.map((key) => [key, null])),
    })),
    ...draft.tables,
    session: [],
    verification: [],
    media_daily_usage: [],
  };
}

/** 0002의 기본 설정은 완전히 빈 DB의 기본값일 때 한 번만 대체합니다. */
function isFreshSeed(tables: Record<string, DataRow[]>) {
  if (
    Object.entries(tables).some(
      ([name, rows]) => name !== 'community_settings' && rows.length,
    )
  ) {
    return false;
  }
  const [row] = tables.community_settings;
  return (
    tables.community_settings.length === 1 &&
    row.id === true &&
    row.community_enabled === true &&
    row.uploads_enabled === true &&
    row.media_views_enabled === true &&
    row.storage_limit_bytes === 838860800 &&
    row.storage_used_bytes === 0 &&
    row.storage_reserved_bytes === 0
  );
}

/** 검사 통과 시에만 저장하며 충돌은 덮어쓰지 않습니다. 전체 대조 실패도 롤백합니다. */
export async function rehearseLocalDraft(
  input: unknown,
  options: MigrationOptions,
  url: string,
): Promise<RehearsalReport> {
  const target = localTarget(url); // DB 연결 전에 대상과 원본을 모두 검사합니다.
  const draft = buildMigrationDraft(input, options);
  const expected = expectedTables(draft);
  const client = new Client(target.config);
  let inTransaction = false;
  try {
    await client.connect();
    await assertOwned(client, target);
    await client.query('begin');
    inTransaction = true;
    await client.query(`set local statement_timeout = '15s'`);
    await client.query(`set local lock_timeout = '5s'`);
    // 검증용 DB만 독점 잠금해 두 리허설의 저장·대조가 섞이지 않게 합니다.
    await client.query(
      `lock table ${[...Object.keys(columns), ...untouchedTables].map((name) => `public.${quote(name)}`).join(', ')} in exclusive mode`,
    );
    await assertOwned(client, target);
    await assertSchema(client);
    const before = await readTables(client);
    const fresh = isFreshSeed(before);
    let inserted = 0;
    for (const [name, allowed] of Object.entries(columns)) {
      if (name === 'community_settings' && fresh) {
        const updateColumns = allowed.filter((key) => key !== 'id');
        await client.query(
          `update public.community_settings set ${updateColumns.map((key, i) => `${quote(key)} = $${i + 1}`).join(', ')} where id = true`,
          updateColumns.map((key) => expected[name][0][key]),
        );
        continue;
      }
      for (const row of expected[name]) {
        const result = await client.query(
          `insert into public.${quote(name)} (${allowed.map(quote).join(', ')}) values (${allowed.map((_, i) => `$${i + 1}`).join(', ')}) on conflict do nothing`,
          allowed.map((key) => row[key]),
        );
        inserted += result.rowCount ?? 0;
      }
    }
    const after = await readTables(client);
    const tables: RehearsalReport['tables'] = {};
    for (const [name, rows] of Object.entries(expected)) {
      const wanted = digest(rows);
      const actual = digest(after[name]);
      if (JSON.stringify(wanted) !== JSON.stringify(actual)) {
        throw new RehearsalError('TARGET_ROWS_MISMATCH');
      }
      tables[name] = actual;
    }
    await client.query('commit');
    inTransaction = false;
    return { inserted, tables };
  } catch (error) {
    if (inTransaction) await client.query('rollback').catch(() => undefined);
    if (error instanceof RehearsalError) throw error;
    // 원본 값이 포함될 수 있는 pg message/detail/cause는 감추고 제한된 SQLSTATE만 제공합니다.
    const code = (error as { code?: string })?.code;
    throw new RehearsalError(
      code && /^[0-9A-Z]{5}$/.test(code)
        ? `LOCAL_DATABASE_ERROR_${code}`
        : 'LOCAL_DATABASE_ERROR',
    );
  } finally {
    await client.end().catch(() => undefined);
  }
}
