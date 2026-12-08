import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { createWorkerApp } from './index';
import type { WorkerEnv } from './env';
import type { TurnstileResult } from './turnstile';
import { finalizeMediaUpload, MediaError, releaseMediaUpload } from './media';

// 소유권·파일 형식의 기존 검사는 유지하고, 여기서는 R2 호출 직전의 사용량 차단을 검사합니다.
vi.mock('./media', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./media')>();
  return {
    ...actual,
    cleanExpiredMediaUploads: vi.fn(async () => undefined),
    reserveMediaUpload: vi.fn(async () => 'qa-upload-reservation'),
    finalizeMediaUpload: vi.fn(async () => 'qa-saved-media'),
    releaseMediaUpload: vi.fn(async () => undefined),
  };
});

const mediaId = 'a56f9bf3-56b7-4bb7-bdb6-1fd76c870d71';

/** 외부 서비스는 모의 처리하되, HTTP 오류와 실제 저장소 함수의 호출 여부를 함께 검사합니다. */
function createBudgetRouteTest(options?: {
  exhausted?: boolean;
  unavailable?: boolean;
  missingMedia?: boolean;
  failStorage?: boolean;
  failCleanup?: boolean;
  turnstile?: TurnstileResult;
}) {
  const events: string[] = [];
  const query = vi.fn(async (sql: string, values: unknown[] = []) => {
    if (sql.includes('insert into media_daily_usage')) {
      events.push(`budget:${values[0]}`);
      if (options?.unavailable) throw new Error('private SQL error');
      return { rows: options?.exhausted ? [] : [{ request_count: 1 }] };
    }
    if (sql.includes('from community_media as media')) {
      return {
        rows: options?.missingMedia
          ? []
          : [{ object_path: 'community/qa.webp', content_type: 'image/webp' }],
      };
    }
    if (sql.includes('pg_database_size')) {
      return { rows: [{ community_enabled: true, database_bytes: '0' }] };
    }
    if (sql.includes('select community_terms_version')) {
      return { rows: [{ community_terms_version: '2026-10-21-v2' }] };
    }
    if (sql.includes('insert into community_rate_limits')) {
      return { rows: [{ request_count: 1 }] };
    }
    return { rows: [] };
  });
  const get = vi.fn(async () => {
    events.push('get');
    if (options?.failStorage) throw new Error('R2 unavailable');
    return {
      body: new Blob(['qa image']).stream(),
      httpEtag: '"qa-image-etag"',
    };
  });
  const put = vi.fn(async () => {
    events.push('put');
    if (options?.failStorage) throw new Error('R2 unavailable');
    return {};
  });
  const deleteObject = vi.fn(async () => {
    events.push('delete');
    if (options?.failCleanup) throw new Error('R2 cleanup unavailable');
  });
  const app = createWorkerApp({
    createDatabase: () =>
      ({ query, end: vi.fn(async () => undefined) }) as unknown as Pool,
    resolveUserId: async () => 'qa-writer',
    verifyTurnstile: async () => options?.turnstile ?? 'verified',
  });
  const env = {
    ASSETS: { fetch: vi.fn(async () => new Response('static archive')) },
    HYPERDRIVE: {},
    MEDIA_BUCKET: { get, put, delete: deleteObject },
    BETTER_AUTH_SECRET: '',
    BETTER_AUTH_URL: 'http://localhost:8787',
    APP_ORIGIN: 'http://localhost:8787',
  } as unknown as WorkerEnv;
  return { app, env, query, get, put, deleteObject, events };
}

/** 업로드 폼은 합성 WebP 서명만 사용하고 실사용자의 사진은 읽지 않습니다. */
function uploadRequest() {
  const form = new FormData();
  form.set('parentType', 'guestbook');
  form.set('parentId', '5ac35481-c8f9-483c-82db-703860c838fa');
  form.set('turnstileToken', 'mocked-test-token');
  form.set(
    'file',
    new File(
      [
        new Uint8Array([
          0x52, 0x49, 0x46, 0x46, 4, 0, 0, 0, 0x57, 0x45, 0x42, 0x50,
        ]),
      ],
      'qa.webp',
      { type: 'image/webp' },
    ),
  );
  return { method: 'POST', headers: { Cookie: 'session=qa' }, body: form };
}

beforeEach(() => vi.clearAllMocks());

describe('media route daily budget protection', () => {
  it('counts an anonymous photo read before fetching from R2', async () => {
    const test = createBudgetRouteTest();
    const response = await test.app.request(
      `/api/v1/media/${mediaId}`,
      undefined,
      test.env,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    expect(await response.text()).toBe('qa image');
    expect(test.events).toEqual(['budget:read', 'get']);
  });

  it('blocks R2 reads at the limit while text and static pages remain available', async () => {
    const test = createBudgetRouteTest({ exhausted: true });
    const response = await test.app.request(
      `/api/v1/media/${mediaId}`,
      undefined,
      test.env,
    );
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({
      code: 'MEDIA_DAILY_READ_LIMIT_REACHED',
    });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(test.get).not.toHaveBeenCalled();
    expect(
      (await test.app.request('/api/v1/guestbook', undefined, test.env)).status,
    ).toBe(200);
    expect(
      await (await test.app.request('/archive', undefined, test.env)).text(),
    ).toBe('static archive');
  });

  it('blocks reads without leaking details when budget accounting fails', async () => {
    const test = createBudgetRouteTest({ unavailable: true });
    const response = await test.app.request(
      `/api/v1/media/${mediaId}`,
      undefined,
      test.env,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({
      code: 'MEDIA_USAGE_UNAVAILABLE',
      error: '사진 사용량을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    });
    expect(test.get).not.toHaveBeenCalled();
  });

  it('does not spend the photo budget when the content is inaccessible', async () => {
    const test = createBudgetRouteTest({ missingMedia: true });
    const response = await test.app.request(
      `/api/v1/media/${mediaId}`,
      undefined,
      test.env,
    );
    expect(response.status).toBe(404);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(test.events).toEqual([]);
    expect(test.get).not.toHaveBeenCalled();
  });

  it('does not cache a temporary R2 read failure', async () => {
    const test = createBudgetRouteTest({ failStorage: true });
    const response = await test.app.request(
      `/api/v1/media/${mediaId}`,
      undefined,
      test.env,
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ code: 'MEDIA_UNAVAILABLE' });
    expect(test.events).toEqual(['budget:read', 'get']);
  });

  it('counts a validated upload before storing it in R2', async () => {
    const test = createBudgetRouteTest();
    const response = await test.app.request(
      '/api/v1/media',
      uploadRequest(),
      test.env,
    );
    expect(response.status).toBe(201);
    expect(test.events).toEqual(['budget:write', 'put']);
    expect(test.put).toHaveBeenCalledWith(
      expect.any(String),
      expect.any(Uint8Array),
      {
        httpMetadata: {
          contentType: 'image/webp',
          cacheControl: 'private, no-store',
        },
      },
    );
    expect(finalizeMediaUpload).toHaveBeenCalledOnce();
  });

  it.each([
    { exhausted: true, status: 429, code: 'MEDIA_DAILY_WRITE_LIMIT_REACHED' },
    { unavailable: true, status: 503, code: 'MEDIA_USAGE_UNAVAILABLE' },
  ])(
    'releases upload storage reservations when the budget blocks work: $code',
    async (options) => {
      const test = createBudgetRouteTest(options);
      const response = await test.app.request(
        '/api/v1/media',
        uploadRequest(),
        test.env,
      );
      expect(response.status).toBe(options.status);
      expect(await response.json()).toMatchObject({ code: options.code });
      expect(test.put).not.toHaveBeenCalled();
      expect(finalizeMediaUpload).not.toHaveBeenCalled();
      expect(releaseMediaUpload).toHaveBeenCalledWith(
        expect.anything(),
        'qa-upload-reservation',
      );
    },
  );

  it('keeps a failed storage attempt counted and releases only the byte reservation', async () => {
    const test = createBudgetRouteTest({ failStorage: true });
    const response = await test.app.request(
      '/api/v1/media',
      uploadRequest(),
      test.env,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'MEDIA_STORAGE_UNAVAILABLE',
    });
    expect(test.events).toEqual(['budget:write', 'put', 'delete']);
    expect(releaseMediaUpload).toHaveBeenCalledOnce();
    expect(
      test.query.mock.calls.filter(([sql]) =>
        sql.includes('media_daily_usage'),
      ),
    ).toHaveLength(1);
  });

  it('retains the byte reservation if a possibly stored file cannot be cleaned up', async () => {
    const test = createBudgetRouteTest({
      failStorage: true,
      failCleanup: true,
    });
    const response = await test.app.request(
      '/api/v1/media',
      uploadRequest(),
      test.env,
    );
    expect(response.status).toBe(503);
    expect(test.deleteObject).toHaveBeenCalledOnce();
    expect(releaseMediaUpload).not.toHaveBeenCalled();
    expect(finalizeMediaUpload).not.toHaveBeenCalled();
  });

  it('retains the reservation if metadata confirmation and R2 rollback both fail', async () => {
    const test = createBudgetRouteTest({ failCleanup: true });
    vi.mocked(finalizeMediaUpload).mockRejectedValueOnce(
      new MediaError(503, 'DATABASE_UNAVAILABLE', '저장 확인 실패'),
    );
    const response = await test.app.request(
      '/api/v1/media',
      uploadRequest(),
      test.env,
    );
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({
      code: 'DATABASE_UNAVAILABLE',
    });
    expect(test.events).toEqual(['budget:write', 'put', 'delete']);
    expect(releaseMediaUpload).not.toHaveBeenCalled();
  });

  it('preserves Turnstile rejection before budget accounting and R2 writes', async () => {
    const test = createBudgetRouteTest({ turnstile: 'rejected' });
    const response = await test.app.request(
      '/api/v1/media',
      uploadRequest(),
      test.env,
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ code: 'BOT_CHECK_FAILED' });
    expect(test.events).toEqual([]);
    expect(test.put).not.toHaveBeenCalled();
  });
});
