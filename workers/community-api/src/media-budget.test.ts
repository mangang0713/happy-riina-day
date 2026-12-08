import { describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import {
  consumeMediaRequestBudget,
  DAILY_MEDIA_REQUEST_LIMITS,
} from './media-budget';

/** 저장소 대신 사용량 DB의 결과만 바꿔 초과·장애 때 호출 허가가 나지 않는지 확인합니다. */
describe('daily media request budget', () => {
  it.each(['read', 'write'] as const)(
    'allows the last %s request and uses its separate daily allowance',
    async (operation) => {
      const query = vi.fn(async () => ({
        rows: [{ request_count: DAILY_MEDIA_REQUEST_LIMITS[operation] }],
      }));
      const database = { query } as unknown as Pool;

      await expect(
        consumeMediaRequestBudget(database, operation),
      ).resolves.toBeUndefined();
      expect(query).toHaveBeenCalledOnce();
      expect(query.mock.calls[0]).toEqual([
        expect.any(String),
        [operation, DAILY_MEDIA_REQUEST_LIMITS[operation]],
      ]);
    },
  );

  it.each([
    ['read', 'MEDIA_DAILY_READ_LIMIT_REACHED'],
    ['write', 'MEDIA_DAILY_WRITE_LIMIT_REACHED'],
  ] as const)('rejects an exhausted %s allowance', async (operation, code) => {
    const database = {
      query: vi.fn(async () => ({ rows: [] })),
    } as unknown as Pool;
    await expect(
      consumeMediaRequestBudget(database, operation),
    ).rejects.toMatchObject({ status: 429, code });
  });

  it('hides database details and blocks work when accounting is unavailable', async () => {
    const database = {
      query: vi.fn(async () => {
        throw new Error('private connection and SQL details');
      }),
    } as unknown as Pool;
    await expect(
      consumeMediaRequestBudget(database, 'read'),
    ).rejects.toMatchObject({
      status: 503,
      code: 'MEDIA_USAGE_UNAVAILABLE',
      message: '사진 사용량을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    });
  });

  it.each([0, -1, 50_001, NaN, undefined, '1'])(
    'fails closed for an invalid stored count: %s',
    async (requestCount) => {
      const database = {
        query: vi.fn(async () => ({ rows: [{ request_count: requestCount }] })),
      } as unknown as Pool;
      await expect(
        consumeMediaRequestBudget(database, 'read'),
      ).rejects.toMatchObject({
        status: 503,
        code: 'MEDIA_USAGE_UNAVAILABLE',
      });
    },
  );
});
