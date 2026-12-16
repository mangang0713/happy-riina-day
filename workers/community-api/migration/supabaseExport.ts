/** 최소 조회 결과를 메모리 스냅샷으로 조립합니다. DB 접속·자격 증명·파일 쓰기는 호출자에게도 여기서 제공하지 않습니다. */
import {
  buildMigrationDraft,
  type MigrationDraft,
  type MigrationOptions,
} from './buildMigrationDraft';
import {
  MigrationValidationError,
  fail,
  identityShape,
  parseRow,
  parseTables,
  record,
  tableShapes,
  timestamp,
  type RowOf,
} from './schema';
import {
  captureQuery,
  columnsQuery,
  projectSourceUser,
  sourceQueries,
  type SourceUser,
} from './sourceProjection';
import { validateSourceMedia, type SourceMediaObject } from './sourceMedia';

/** 독점하는 새 연결을 받는 경계입니다. 가짜 응답과 별도 합성 DB에서 검증하며 운영 연결은 제공하지 않습니다. */
export type SourceQueryClient = {
  query(sql: string): Promise<{ rows: unknown[] }>;
};

/** DB 오류의 상세 값 대신 실패 단계와 오류 분류만 반환합니다. */
export class SourceExportError extends Error {
  constructor(
    readonly code: string,
    readonly stage: string,
    readonly validationCode?: string,
  ) {
    super(`${code}: ${stage}`);
    this.name = 'SourceExportError';
  }
}

/** 기존 순수 변환기의 입력으로 사용할 최소 투영이며 공개용 JSON은 아닙니다. */
export type SourceSnapshot = {
  formatVersion: 1;
  capturedAt: string;
  users: SourceUser[];
  identities: RowOf<typeof identityShape>[];
  tables: ReturnType<typeof parseTables>;
};

/** 개인정보를 담는 상세 자료와 보고서에 사용할 집계를 구분합니다. */
export type SourceExport = {
  readyForImport: false;
  sourceSnapshotId: string;
  snapshot: SourceSnapshot;
  objects: SourceMediaObject[];
  summary: MigrationDraft['summary'] & {
    communityTables: number;
    storageObjects: number;
    queriedJsonBytes: number;
  };
  pendingChecks: readonly string[];
};

// 현재 소규모 자료의 메모리 상한입니다. 초과분을 자르지 않고 구현 검토가 필요한 오류로 처리합니다.
const batchSize = 128;
const maxRows = 10000;
const maxRowBytes = 65536;
const maxSnapshotBytes = 8 * 1024 * 1024;
const encoder = new TextEncoder();

/** 새 public 컬럼을 조용히 제외하지 않도록 원본 14개 표와 허용 필드를 대조합니다. */
function checkColumns(values: unknown[]) {
  const expected = new Set(
    Object.entries(tableShapes).flatMap(([name, shape]) =>
      Object.keys(shape).map((column) => `${name}.${column}`),
    ),
  );
  for (const value of values) {
    const row = record(value, ['table_name', 'column_name'], 'schema');
    if (
      typeof row.table_name !== 'string' ||
      typeof row.column_name !== 'string'
    ) {
      fail('SOURCE_SCHEMA_MISMATCH', 'schema');
    }
    const key = `${row.table_name}.${row.column_name}`;
    if (!expected.delete(key)) fail('SOURCE_SCHEMA_MISMATCH', 'schema');
  }
  if (expected.size) fail('SOURCE_SCHEMA_MISMATCH', 'schema');
}

/**
 * 호출자가 독점하는 새 연결에서만 사용합니다. 이 모듈은 연결을 만들거나 종료하지 않습니다.
 * 모든 읽기는 같은 Repeatable Read 트랜잭션이며 RLS가 행을 숨기면 오류가 나도록 설정합니다.
 * 원본 조회 결과는 평문 파일·로그로 쓰지 않고 반환값의 메모리에만 남깁니다.
 */
export async function exportSupabaseSnapshot(
  client: SourceQueryClient,
  options: MigrationOptions,
): Promise<SourceExport> {
  let began = false;
  let stage = 'begin';
  let totalBytes = 0;

  /** DB JSON text만 허용해 드라이버가 날짜·큰 식별자를 먼저 변환하지 않게 합니다. */
  const decode = (value: unknown): unknown => {
    const row = record(value, ['row_json'], stage);
    if (typeof row.row_json !== 'string') {
      fail('SOURCE_JSON_TEXT_REQUIRED', stage);
    }
    const bytes = encoder.encode(row.row_json).byteLength;
    totalBytes += bytes;
    if (bytes > maxRowBytes || totalBytes > maxSnapshotBytes) {
      fail('SOURCE_SIZE_LIMIT', stage);
    }
    try {
      return JSON.parse(row.row_json);
    } catch {
      fail('SOURCE_INVALID_JSON', stage);
    }
  };

  /** 정해진 크기의 커서 묶음으로 읽어 한 번에 전체 표를 받지 않습니다. */
  const read = async (name: string, sql: string) => {
    stage = name;
    // 이름은 코드 상수에서만 가져옵니다. 외부에서 표나 SQL 이름을 입력받지 않습니다.
    const cursor = `"source_${name}"`;
    await client.query(`declare ${cursor} no scroll cursor for ${sql}`);
    const values: unknown[] = [];
    while (true) {
      const batch = await client.query(
        `fetch forward ${batchSize} from ${cursor}`,
      );
      if (
        batch.rows.length > batchSize ||
        values.length + batch.rows.length > maxRows
      ) {
        fail('SOURCE_ROW_LIMIT', stage);
      }
      values.push(...batch.rows.map(decode));
      if (batch.rows.length < batchSize) break;
    }
    await client.query(`close ${cursor}`);
    return values;
  };

  try {
    await client.query('begin isolation level repeatable read read only');
    began = true;
    stage = 'settings';
    await client.query("set local statement_timeout = '15s'");
    await client.query("set local idle_in_transaction_session_timeout = '30s'");
    await client.query("set local timezone = 'UTC'");
    await client.query('set local row_security = off');
    await client.query("set local search_path = 'pg_catalog'");

    stage = 'capture';
    const captureRows = (await client.query(captureQuery)).rows;
    if (captureRows.length !== 1) fail('SOURCE_CAPTURE_MISMATCH', stage);
    const capture = record(
      decode(captureRows[0]),
      ['captured_at', 'snapshot_id', 'isolation', 'read_only', 'row_security'],
      stage,
    );
    if (
      capture.isolation !== 'repeatable read' ||
      capture.read_only !== 'on' ||
      capture.row_security !== 'off' ||
      typeof capture.snapshot_id !== 'string' ||
      !/^\d+:\d+:(?:\d+(?:,\d+)*)?$/.test(capture.snapshot_id)
    ) {
      fail('SOURCE_TRANSACTION_MISMATCH', stage);
    }
    const capturedAt = timestamp(capture.captured_at, 'capturedAt');
    checkColumns(await read('columns', columnsQuery));
    const values = new Map<string, unknown[]>();
    for (const [name, sql] of Object.entries(sourceQueries)) {
      values.set(name, await read(name, sql));
    }
    stage = 'validation';
    const snapshot: SourceSnapshot = {
      formatVersion: 1,
      capturedAt,
      users: values
        .get('users')!
        .map((row, i) => projectSourceUser(row, `users[${i}]`)),
      identities: values
        .get('identities')!
        .map((row, i) => parseRow(row, identityShape, `identities[${i}]`)),
      tables: parseTables(
        Object.fromEntries(
          Object.keys(tableShapes).map((name) => [name, values.get(name)]),
        ),
      ),
    };
    const draft = buildMigrationDraft(snapshot, options);
    const objects = validateSourceMedia(
      values.get('bucket')!,
      values.get('objects')!,
      snapshot.tables.community_media,
    );
    stage = 'commit';
    await client.query('commit');
    began = false;
    return {
      readyForImport: false,
      sourceSnapshotId: capture.snapshot_id,
      snapshot,
      objects,
      summary: {
        ...draft.summary,
        communityTables: Object.keys(tableShapes).length,
        storageObjects: objects.length,
        queriedJsonBytes: totalBytes,
      },
      pendingChecks: [
        ...draft.pendingChecks,
        'SOURCE_FILE_BYTES_AND_HASH_REQUIRED',
        'FRESH_SOURCE_RECHECK_REQUIRED',
        'REAL_EXPORT_AND_KEY_HANDOFF_NOT_EXECUTED',
      ],
    };
  } catch (error) {
    if (began) {
      try {
        await client.query('rollback');
      } catch {
        // 호출자가 연결을 폐기해야 합니다. 롤백 실패를 일반 검증 실패로 감추지 않습니다.
        throw new SourceExportError('SOURCE_ROLLBACK_FAILED', stage);
      }
    }
    if (error instanceof MigrationValidationError) {
      throw new SourceExportError(
        'SOURCE_VALIDATION_FAILED',
        error.path,
        error.code,
      );
    }
    // SQL·권한·네트워크 오류에는 사용자 행이나 접속 정보가 섞일 수 있어 원문을 전달하지 않습니다.
    throw new SourceExportError('SOURCE_QUERY_FAILED', stage);
  }
}
