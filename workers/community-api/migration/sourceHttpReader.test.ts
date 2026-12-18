/** loopback 가짜 서버와 가짜 인증값으로 HTTP 다운로드의 실제 동작을 검사합니다. */
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createSourceHttpReader } from './sourceHttpReader';
import { collectSourceFiles, SourceFileError } from './sourceFiles';
import { buildMigrationDraft } from './buildMigrationDraft';
import { created, fixture, id, options } from './syntheticFixture';
import type { SourceExport } from './supabaseExport';

const apiKey = 'qa-api-key-not-real';
const bearerToken = 'qa-bearer-not-real';
const credentials = () => ({ apiKey, bearerToken });
const image = Buffer.alloc(4058, 81);
image.write('RIFF');
image.writeUInt32LE(image.length - 8, 4);
image.write('WEBP', 8);
const modified = new Date('2026-12-16T12:00:00Z').toUTCString();
const responseMetadata = {
  etag: '"qa-etag"',
  lastModified: modified,
  versionId: 'qa-version',
};

/** 기존 합성 계정·공개/숨김 글을 실제 수집기의 입력으로 조립합니다. */
function source(): SourceExport {
  const snapshot = fixture();
  return {
    readyForImport: false,
    sourceSnapshotId: '1:2:',
    snapshot: { ...snapshot, formatVersion: 1 },
    objects: snapshot.tables.community_media.map((media, i) => ({
      media_id: media.id,
      object_id: id(1000 + i),
      bucket_id: 'community-images',
      object_path: media.object_path,
      byte_size: media.byte_size,
      content_type: media.content_type,
      created_at: created,
      updated_at: created,
      is_versioned: false,
    })),
    summary: {
      ...buildMigrationDraft(snapshot, options).summary,
      communityTables: 14,
      storageObjects: 3,
      queriedJsonBytes: 0,
    },
    pendingChecks: [
      'SOURCE_FILE_BYTES_AND_HASH_REQUIRED',
      'FRESH_SOURCE_RECHECK_REQUIRED',
    ],
  };
}
const object = source().objects[0];
const readAll = async (stream: AsyncIterable<Uint8Array>) => {
  const chunks: Uint8Array[] = [];
  for await (const chunk of stream) chunks.push(chunk);
  return Buffer.concat(chunks);
};

let origin: string;
let sinkOrigin: string;
let sinkRequests = 0;
let requests: IncomingMessage[] = [];
let handler: (request: IncomingMessage, response: ServerResponse) => void;
const server = createServer((request, response) => {
  requests.push(request);
  handler(request, response);
});
const sink = createServer((_, response) => {
  sinkRequests++;
  response.end();
});

/** 포트는 OS가 정하며 외부 인터페이스를 열지 않습니다. */
async function listen(target: typeof server) {
  await new Promise<void>((resolve, reject) => {
    target.once('error', reject);
    target.listen(0, '127.0.0.1', () => {
      target.removeListener('error', reject);
      resolve();
    });
  });
  return `http://127.0.0.1:${(target.address() as AddressInfo).port}`;
}
const reader = (extra: { timeoutMs?: number; signal?: AbortSignal } = {}) =>
  createSourceHttpReader({
    endpoint: { localTestOrigin: origin },
    getCredentials: credentials,
    ...extra,
  });

beforeAll(async () => {
  origin = await listen(server);
  sinkOrigin = await listen(sink);
});
beforeEach(() => {
  requests = [];
  sinkRequests = 0;
  handler = (_, response) => {
    response.writeHead(200, {
      'content-type': 'image/webp',
      'content-length': image.length,
      etag: responseMetadata.etag,
      'last-modified': modified,
      'x-amz-version-id': responseMetadata.versionId,
      'set-cookie': 'qa-cookie=fake',
      'x-private-header': 'fake-sensitive',
    });
    response.end(image);
  };
});
afterAll(async () => {
  server.closeAllConnections();
  sink.closeAllConnections();
  await Promise.all(
    [server, sink].map(
      (target) => new Promise<void>((resolve) => target.close(() => resolve())),
    ),
  );
});

describe('합성 HTTP 서버에서 Storage 사진 읽기', () => {
  it('정상 수집 경로에서 3장·해시·응답 메타데이터와 최소 요청 헤더를 대조한다', async () => {
    const snapshot = source();
    const result = await collectSourceFiles(
      snapshot,
      options,
      reader(),
      async () => structuredClone(snapshot),
    );
    expect(result.summary).toMatchObject({ count: 3, bytes: 12174 });
    expect(
      result.manifest.every(
        (entry) =>
          JSON.stringify(entry.responseMetadata) ===
          JSON.stringify(responseMetadata),
      ),
    ).toBe(true);
    expect(requests).toHaveLength(3);
    expect(requests.map((request) => request.url)).toEqual(
      snapshot.objects.map(
        (row) => `/storage/v1/object/community-images/${row.object_path}`,
      ),
    );
    for (const request of requests) {
      expect(request.headers.apikey).toBe(apiKey);
      expect(request.headers.authorization).toBe(`Bearer ${bearerToken}`);
      expect(request.headers['accept-encoding']).toBe('identity');
      expect(request.headers.cookie).toBeUndefined();
    }
    expect(JSON.stringify(result.manifest)).not.toMatch(
      /qa-api-key|qa-bearer|qa-cookie|fake-sensitive/,
    );
    expect(result.files.every((file) => file.bytes.equals(image))).toBe(true);
  });

  it('한글·공백 경로를 인코딩하고 선택적 응답 헤더 누락을 null로 기록한다', async () => {
    handler = (_, response) => {
      response.writeHead(200, { 'content-type': 'image/webp' });
      response.end(image);
    };
    const stream = await reader()({
      ...object,
      object_path: 'qa/한글 사진.webp',
    });
    expect((await readAll(stream)).equals(image)).toBe(true);
    expect(requests[0].url).toBe(
      `/storage/v1/object/community-images/qa/${encodeURIComponent('한글 사진.webp')}`,
    );
    expect(stream.responseMetadata).toEqual({
      etag: null,
      lastModified: null,
      versionId: null,
    });
  });

  it('표준 HTTP 길이 표기와 MIME 대소문자·매개변수를 해석한다', async () => {
    handler = (_, response) => {
      response.writeHead(200, {
        'content-type': 'Image/WebP; charset=binary',
        'content-length': '004058',
      });
      response.end(image);
    };
    expect((await readAll(await reader()(object))).equals(image)).toBe(true);
  });

  it('API key만 제공하는 설정도 그대로 전달한다', async () => {
    const read = createSourceHttpReader({
      endpoint: { localTestOrigin: origin },
      getCredentials: () => ({ apiKey }),
    });
    await readAll(await read(object));
    expect(requests[0].headers.authorization).toBeUndefined();
  });

  it.each([301, 302, 303, 307, 308])(
    '리다이렉트 %i에서 요청을 끝내며 다른 서버로 인증값을 보내지 않는다',
    async (status) => {
      handler = (_, response) => {
        response.writeHead(status, {
          location: `${sinkOrigin}/credential-leak`,
        });
        response.end('fake-sensitive');
      };
      await expect(reader()(object)).rejects.toMatchObject({
        code: 'SOURCE_HTTP_REDIRECT',
        httpStatus: status,
      });
      expect(sinkRequests).toBe(0);
      expect(requests).toHaveLength(1);
    },
  );

  it.each([204, 206, 304, 401, 403, 404, 429, 500, 503])(
    'HTTP %i의 상태만 반환하고 응답 본문을 예외에 섞지 않는다',
    async (status) => {
      handler = (_, response) => {
        response.writeHead(status);
        response.end('{"secret":"fake-sensitive"}');
      };
      const error = await reader()(object).catch((value: unknown) => value);
      expect(error).toBeInstanceOf(SourceFileError);
      expect(error).toMatchObject({
        code: 'SOURCE_HTTP_STATUS',
        httpStatus: status,
      });
      expect(JSON.stringify(error)).not.toContain('fake-sensitive');
      expect((error as Error).cause).toBeUndefined();
      expect(requests).toHaveLength(1);
    },
  );

  it.each([
    ['content-type', 'image/png'],
    ['content-type', 'application/json'],
    ['content-length', '4059'],
    ['content-length', '0'],
    ['content-encoding', 'gzip'],
    ['content-range', 'bytes 0-4057/4058'],
    ['last-modified', 'invalid-date'],
    ['etag', 'a'.repeat(1025)],
  ])('응답 헤더 %s 불일치를 거절한다 (%#)', async (field, value) => {
    handler = (_, response) => {
      response.writeHead(200, {
        'content-type': 'image/webp',
        'content-length': image.length,
        [field]: value,
      });
      response.end(image);
    };
    await expect(reader()(object)).rejects.toThrow(
      'SOURCE_HTTP_HEADERS_INVALID',
    );
  });

  it.each([4057, 4059])(
    '길이 헤더가 없는 본문 %i바이트도 정확한 크기를 검사한다',
    async (size) => {
      handler = (_, response) => {
        response.writeHead(200, { 'content-type': 'image/webp' });
        response.end(Buffer.alloc(size));
      };
      await expect(readAll(await reader()(object))).rejects.toThrow(
        'SOURCE_FILE_SIZE_MISMATCH',
      );
    },
  );

  it('응답 헤더 대기를 제한 시간에 종료한다', async () => {
    handler = () => {};
    await expect(reader({ timeoutMs: 100 })(object)).rejects.toThrow(
      'SOURCE_HTTP_TIMEOUT',
    );
  });

  it('헤더를 받은 뒤 멈춘 본문에도 전체 제한 시간을 적용한다', async () => {
    handler = (_, response) => {
      response.writeHead(200, { 'content-type': 'image/webp' });
      response.write(image.subarray(0, 12));
    };
    const stream = await reader({ timeoutMs: 250 })(object);
    const iterator = stream[Symbol.asyncIterator]();
    expect((await iterator.next()).done).toBe(false);
    await expect(iterator.next()).rejects.toThrow('SOURCE_HTTP_TIMEOUT');
  });

  it('시작 전 취소는 인증값을 조회하기 전에 반환한다', async () => {
    const cancellation = new AbortController();
    cancellation.abort();
    const read = createSourceHttpReader({
      endpoint: { projectRef: 'aaaaaaaaaaaaaaaaaaaa' },
      signal: cancellation.signal,
      getCredentials: () => {
        throw new Error('credential callback must not run');
      },
    });
    await expect(read(object)).rejects.toThrow('SOURCE_HTTP_CANCELLED');
    expect(requests).toHaveLength(0);
  });

  it('헤더를 기다리는 요청도 사용자 취소로 종료한다', async () => {
    const cancellation = new AbortController();
    let started!: () => void;
    const requestStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    handler = () => {
      started();
    };
    const result = reader({ signal: cancellation.signal })(object);
    const rejected = expect(result).rejects.toThrow('SOURCE_HTTP_CANCELLED');
    await requestStarted;
    cancellation.abort();
    await rejected;
    expect(requests).toHaveLength(1);
  });

  it('수집기가 HTTP 상태를 보존하고 오류 뒤 재조회 호출을 멈춘다', async () => {
    handler = (_, response) => {
      response.writeHead(403);
      response.end('fake-sensitive');
    };
    let rechecked = false;
    const snapshot = source();
    await expect(
      collectSourceFiles(snapshot, options, reader(), async () => {
        rechecked = true;
        return snapshot;
      }),
    ).rejects.toMatchObject({ code: 'SOURCE_HTTP_STATUS', httpStatus: 403 });
    expect(rechecked).toBe(false);
    expect(requests).toHaveLength(1);
  });

  it('본문 읽기 중 취소를 수집기까지 전달한다', async () => {
    const cancellation = new AbortController();
    let started!: () => void;
    const bodyStarted = new Promise<void>((resolve) => {
      started = resolve;
    });
    handler = (_, response) => {
      response.writeHead(200, { 'content-type': 'image/webp' });
      response.write(image.subarray(0, 12));
      started();
    };
    const snapshot = source();
    const result = collectSourceFiles(
      snapshot,
      options,
      reader({ signal: cancellation.signal }),
      async () => snapshot,
    );
    const rejected = expect(result).rejects.toThrow('SOURCE_HTTP_CANCELLED');
    await bodyStarted;
    cancellation.abort();
    await rejected;
    expect(requests).toHaveLength(1);
  });

  it('소비자가 읽지 않은 응답도 시간 초과에 정리한다', async () => {
    let closed!: () => void;
    const responseClosed = new Promise<void>((resolve) => {
      closed = resolve;
    });
    handler = (_, response) => {
      response.once('close', closed);
      response.writeHead(200, { 'content-type': 'image/webp' });
      response.flushHeaders();
    };
    const stream = await reader({ timeoutMs: 250 })(object);
    await responseClosed;
    await expect(stream[Symbol.asyncIterator]().next()).rejects.toThrow(
      'SOURCE_HTTP_TIMEOUT',
    );
  });

  it('소비자가 일찍 종료하면 읽기를 시작하지 않은 스트림도 닫는다', async () => {
    let closed!: () => void;
    const responseClosed = new Promise<void>((resolve) => {
      closed = resolve;
    });
    handler = (_, response) => {
      response.once('close', closed);
      response.writeHead(200, { 'content-type': 'image/webp' });
      response.flushHeaders();
    };
    const stream = await reader()(object);
    await stream[Symbol.asyncIterator]().return!();
    await responseClosed;
    expect(requests).toHaveLength(1);
  });

  it('본문 연결이 끊겨도 URL·인증값을 오류에 남기지 않는다', async () => {
    handler = (_, response) => {
      response.writeHead(200, {
        'content-type': 'image/webp',
        'content-length': image.length,
      });
      response.write(image.subarray(0, 12));
      response.flushHeaders();
      setImmediate(() => response.destroy());
    };
    const error = await reader()(object)
      .then(readAll)
      .catch((value: unknown) => value);
    expect(error).toMatchObject({ code: 'SOURCE_HTTP_READ_FAILED' });
    expect(`${JSON.stringify(error)}${(error as Error).stack}`).not.toContain(
      origin,
    );
    expect(JSON.stringify(error)).not.toContain(apiKey);
  });

  it.each([
    '../escape.webp',
    '/absolute.webp',
    'qa/%2e%2e/a.webp',
    'https://other.test/a.webp',
    'qa/a.webp?token=fake',
  ])('허용되지 않은 경로는 요청 전에 거절한다 (%#)', async (path) => {
    await expect(reader()({ ...object, object_path: path })).rejects.toThrow(
      'SOURCE_HTTP_OBJECT_INVALID',
    );
    expect(requests).toHaveLength(0);
  });

  it.each(['', 'has space', 'has\nnewline'])(
    '잘못된 인증값을 요청 전에 거절한다 (%#)',
    async (value) => {
      const read = createSourceHttpReader({
        endpoint: { localTestOrigin: origin },
        getCredentials: () => ({ apiKey: value }),
      });
      await expect(read(object)).rejects.toThrow(
        'SOURCE_HTTP_CREDENTIALS_INVALID',
      );
      expect(requests).toHaveLength(0);
    },
  );

  it.each([
    'https://127.0.0.1:9999',
    'http://localhost:9999',
    'http://127.0.0.1:9999/path',
    'http://127.0.0.1:9999/?secret=fake',
    'http://user:fake@127.0.0.1:9999',
    'http://example.test:9999',
  ])('로컬 시험 주소 범위를 검사한다 (%#)', (localTestOrigin) => {
    expect(() =>
      createSourceHttpReader({
        endpoint: { localTestOrigin },
        getCredentials: credentials,
      }),
    ).toThrow('SOURCE_HTTP_CONFIG_INVALID');
  });
});
