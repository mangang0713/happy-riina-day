import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Pool } from 'pg';
import {
  consumeMediaRequestBudget,
  DAILY_MEDIA_REQUEST_LIMITS,
  type MediaBudgetOperation,
} from './media-budget';

const connectionString = process.env.WORKER_TEST_DATABASE_URL;
if (connectionString) {
  let isLocalDatabase = false;
  try {
    const url = new URL(connectionString);
    isLocalDatabase =
      ['postgres:', 'postgresql:'].includes(url.protocol) &&
      ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch {
    // 잘못된 URL 오류에 연결 문자열과 비밀번호가 섞이지 않도록 별도 안내만 사용합니다.
  }
  if (!isLocalDatabase) {
    throw new Error(
      'Media budget integration tests require a local test database.',
    );
  }
}
const integration = describe.skipIf(!connectionString);

/**
 * 공개 테이블 대신 매 실행마다 만든 로컬 QA 스키마에서 실제 동시 요청을 검사합니다.
 * 전용 환경변수가 없으면 실행하지 않으며, 운영 Neon·Supabase에는 연결하지 않습니다.
 */
integration('media budget with local PostgreSQL', () => {
  const schemaName = `qa_media_budget_${crypto.randomUUID().replaceAll('-', '')}`;
  const adminPool = new Pool({ connectionString });
  const database = new Pool({
    connectionString,
    options: `-c search_path=${schemaName}`,
    max: 8,
  });
  let schemaCreated = false;

  beforeAll(async () => {
    await adminPool.query(`create schema "${schemaName}"`);
    schemaCreated = true;
    const migration = await readFile(
      new URL('../migrations/0004_media_daily_usage.sql', import.meta.url),
      'utf8',
    );
    await database.query(migration);
  });

  beforeEach(async () => {
    await database.query('delete from media_daily_usage');
  });

  afterAll(async () => {
    await database.end();
    try {
      // 자동 생성한 이 테스트의 스키마만 제거하며 기존 public 테이블·QA 자료는 보존합니다.
      if (schemaCreated) {
        await adminPool.query(`drop schema "${schemaName}" cascade`);
      }
    } finally {
      await adminPool.end();
    }
  });

  it.each(['read', 'write'] as const)(
    'does not overspend the %s budget under concurrent requests',
    async (operation: MediaBudgetOperation) => {
      const limit = DAILY_MEDIA_REQUEST_LIMITS[operation];
      await database.query(
        `insert into media_daily_usage (usage_day, operation, request_count)
         values ((statement_timestamp() at time zone 'Asia/Seoul')::date, $1, $2)`,
        [operation, limit - 2],
      );
      const results = await Promise.allSettled(
        Array.from({ length: 12 }, () =>
          consumeMediaRequestBudget(database, operation),
        ),
      );
      expect(
        results.filter((result) => result.status === 'fulfilled'),
      ).toHaveLength(2);
      const rejected = results.filter((result) => result.status === 'rejected');
      expect(rejected).toHaveLength(10);
      for (const result of rejected) {
        if (result.status === 'rejected') {
          expect(result.reason).toMatchObject({ status: 429 });
        }
      }
      const { rows } = await database.query(
        'select request_count from media_daily_usage where operation = $1',
        [operation],
      );
      expect(rows).toEqual([{ request_count: limit }]);
    },
  );

  it('starts a fresh Korean day and keeps read and write counters separate', async () => {
    await database.query(
      `insert into media_daily_usage (usage_day, operation, request_count)
       values ((statement_timestamp() at time zone 'Asia/Seoul')::date - 1, 'read', $1)`,
      [DAILY_MEDIA_REQUEST_LIMITS.read],
    );
    await consumeMediaRequestBudget(database, 'read');
    await consumeMediaRequestBudget(database, 'write');
    const { rows } = await database.query(
      `select operation, request_count,
              usage_day = (statement_timestamp() at time zone 'Asia/Seoul')::date as today
       from media_daily_usage order by usage_day, operation`,
    );
    expect(rows).toEqual([
      {
        operation: 'read',
        request_count: DAILY_MEDIA_REQUEST_LIMITS.read,
        today: false,
      },
      { operation: 'read', request_count: 1, today: true },
      { operation: 'write', request_count: 1, today: true },
    ]);
  });
});
