/** 내보내기 사진을 원본 Storage의 한 주소에서 읽고 요청·본문의 수명과 응답 메타데이터를 관리합니다. */
import {
  safeSourceFileError,
  SourceFileError,
  type SourceObjectReader,
  type SourceObjectStream,
  type SourceResponseMetadata,
} from './sourceFiles';
import { validateSourceObjectPath } from './sourceMedia';

/** 비밀 입력은 호출자가 메모리로 제공하며 요청할 때만 헤더를 만듭니다. */
type StorageCredentials = { apiKey: string; bearerToken?: string };
type SourceHttpOptions = {
  endpoint: { projectRef: string } | { localTestOrigin: string };
  getCredentials: () => StorageCredentials;
  timeoutMs?: number;
  signal?: AbortSignal;
};

/** 프로젝트 주소와 합성 서버의 loopback 주소에서 기본 경로를 만듭니다. */
function sourceOrigin(endpoint: SourceHttpOptions['endpoint']): string {
  if (!endpoint || typeof endpoint !== 'object') {
    throw new SourceFileError('SOURCE_HTTP_CONFIG_INVALID');
  }
  if (
    'projectRef' in endpoint &&
    !('localTestOrigin' in endpoint) &&
    typeof endpoint.projectRef === 'string' &&
    /^[a-z0-9]{20}$/.test(endpoint.projectRef)
  ) {
    return `https://${endpoint.projectRef}.supabase.co`;
  }
  if ('localTestOrigin' in endpoint && !('projectRef' in endpoint)) {
    try {
      const url = new URL(endpoint.localTestOrigin);
      if (
        url.protocol === 'http:' &&
        url.hostname === '127.0.0.1' &&
        url.port &&
        url.pathname === '/' &&
        !url.username &&
        !url.password &&
        !url.search &&
        !url.hash
      ) {
        return url.origin;
      }
    } catch {
      /* 잘못된 입력값은 아래의 고정 코드로 반환합니다. */
    }
  }
  throw new SourceFileError('SOURCE_HTTP_CONFIG_INVALID');
}

/** 응답에서 파일 대조에 사용하는 헤더만 선택합니다. */
function receipt(headers: Headers): SourceResponseMetadata {
  const field = (name: string) => {
    const value = headers.get(name);
    if (
      value !== null &&
      (!value ||
        value.length > 1024 ||
        [...value].some(
          (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
        ))
    ) {
      throw new SourceFileError('SOURCE_HTTP_HEADERS_INVALID');
    }
    return value;
  };
  const lastModified = field('last-modified');
  if (lastModified !== null && !Number.isFinite(Date.parse(lastModified))) {
    throw new SourceFileError('SOURCE_HTTP_HEADERS_INVALID');
  }
  return Object.freeze({
    etag: field('etag'),
    lastModified,
    versionId: field('x-amz-version-id'),
  });
}

/**
 * 기본 15초를 자격 확인·응답 헤더·본문 전체에 적용합니다.
 * 수집기의 reader 인자로 연결하며 실제 접속을 시작하는 CLI는 호출자가 준비합니다.
 */
export function createSourceHttpReader(
  options: SourceHttpOptions,
): SourceObjectReader {
  const origin = sourceOrigin(options.endpoint);
  const timeoutMs = options.timeoutMs ?? 15000;
  const signal = options.signal;
  const getCredentials = options.getCredentials;
  if (
    !Number.isSafeInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 120000 ||
    typeof options.getCredentials !== 'function'
  ) {
    throw new SourceFileError('SOURCE_HTTP_CONFIG_INVALID');
  }
  return async (object) => {
    if (signal?.aborted) throw new SourceFileError('SOURCE_HTTP_CANCELLED');
    let url: string;
    try {
      validateSourceObjectPath(object.object_path, 'object_path');
      if (
        object.bucket_id !== 'community-images' ||
        !Number.isSafeInteger(object.byte_size) ||
        object.byte_size < 1 ||
        object.byte_size > 1048576 ||
        !['image/jpeg', 'image/png', 'image/webp'].includes(object.content_type)
      ) {
        throw new Error();
      }
      url = `${origin}/storage/v1/object/community-images/${object.object_path.split('/').map(encodeURIComponent).join('/')}`;
    } catch {
      throw new SourceFileError('SOURCE_HTTP_OBJECT_INVALID');
    }

    const controller = new AbortController();
    let stopped: SourceFileError | undefined;
    let closed = false;
    let response: Response | undefined;
    let body: ReadableStreamDefaultReader<Uint8Array> | undefined;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const close = async () => {
      if (closed) return;
      closed = true;
      cleanup();
      controller.abort();
      if (body) {
        try {
          await body.cancel();
        } catch {
          /* 중단된 본문도 연결 정리를 마칩니다. */
        }
        try {
          body.releaseLock();
        } catch {
          /* 진행 중 읽기가 있으면 취소된 연결로 종료합니다. */
        }
      } else if (response?.body) {
        await response.body.cancel().catch(() => undefined);
      }
    };
    const stop = (code: string) => {
      stopped ??= new SourceFileError(code);
      void close();
    };
    const onAbort = () => stop('SOURCE_HTTP_CANCELLED');
    const timer = setTimeout(() => stop('SOURCE_HTTP_TIMEOUT'), timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      let headers: Headers;
      try {
        const credentials = getCredentials();
        if (
          typeof credentials.apiKey !== 'string' ||
          !credentials.apiKey ||
          credentials.apiKey.length > 8192 ||
          /\s/.test(credentials.apiKey) ||
          (credentials.bearerToken !== undefined &&
            (typeof credentials.bearerToken !== 'string' ||
              !credentials.bearerToken ||
              credentials.bearerToken.length > 8192 ||
              /\s/.test(credentials.bearerToken)))
        ) {
          throw new Error();
        }
        headers = new Headers({
          apikey: credentials.apiKey,
          'accept-encoding': 'identity',
        });
        if (credentials.bearerToken) {
          headers.set('authorization', `Bearer ${credentials.bearerToken}`);
        }
      } catch {
        throw new SourceFileError('SOURCE_HTTP_CREDENTIALS_INVALID');
      }
      response = await fetch(url, {
        method: 'GET',
        headers,
        signal: controller.signal,
        redirect: 'manual',
        credentials: 'omit',
        cache: 'no-store',
      });
      if (stopped) throw stopped;
      if ([301, 302, 303, 307, 308].includes(response.status)) {
        throw new SourceFileError('SOURCE_HTTP_REDIRECT', response.status);
      }
      if (response.status !== 200) {
        throw new SourceFileError('SOURCE_HTTP_STATUS', response.status);
      }
      const length = response.headers.get('content-length');
      const encoding = response.headers.get('content-encoding');
      if (
        !response.body ||
        response.headers.has('content-range') ||
        (encoding && encoding.toLowerCase() !== 'identity') ||
        response.headers
          .get('content-type')
          ?.split(';')[0]
          .trim()
          .toLowerCase() !== object.content_type ||
        (length !== null &&
          (!/^\d+$/.test(length) || Number(length) !== object.byte_size))
      ) {
        throw new SourceFileError('SOURCE_HTTP_HEADERS_INVALID');
      }
      const responseMetadata = receipt(response.headers);
      body = response.body.getReader();
      void body.closed.catch(() => undefined);
      let received = 0;
      const stream: SourceObjectStream & AsyncIterator<Uint8Array> = {
        responseMetadata,
        [Symbol.asyncIterator]() {
          return this;
        },
        async next(): Promise<IteratorResult<Uint8Array>> {
          if (stopped) throw stopped;
          if (closed) return { done: true, value: undefined };
          try {
            const chunk = await body!.read();
            if (stopped) throw stopped;
            if (closed) return { done: true, value: undefined };
            if (chunk.done) {
              if (received !== object.byte_size) {
                throw new SourceFileError('SOURCE_FILE_SIZE_MISMATCH');
              }
              await close();
              return { done: true, value: undefined };
            }
            received += chunk.value.byteLength;
            if (received > object.byte_size) {
              throw new SourceFileError('SOURCE_FILE_SIZE_MISMATCH');
            }
            return { done: false, value: chunk.value };
          } catch (error) {
            const failure =
              stopped ?? safeSourceFileError(error, 'SOURCE_HTTP_READ_FAILED');
            await close();
            throw failure;
          }
        },
        async return() {
          await close();
          return { done: true, value: undefined };
        },
      };
      return stream;
    } catch (error) {
      const failure =
        stopped ?? safeSourceFileError(error, 'SOURCE_HTTP_READ_FAILED');
      await close();
      throw failure;
    }
  };
}
