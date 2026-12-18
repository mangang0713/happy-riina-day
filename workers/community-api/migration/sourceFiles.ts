/** 주입받은 읽기 함수로 연결 사진을 메모리에 모아 크기·형식·SHA-256을 검사합니다. */
import { createHash } from 'node:crypto';
import { detectImageContentType } from '../src/media';
import {
  buildMigrationDraft,
  type MigrationOptions,
} from './buildMigrationDraft';
import {
  validateSourceMediaObjects,
  type SourceMediaObject,
} from './sourceMedia';
import type { SourceExport, SourceSnapshot } from './supabaseExport';
import { nullable, parseRow, text } from './schema';

/** 파일 응답에서 받은 최소 메타데이터를 상세 목록에 보관합니다. */
export type SourceResponseMetadata = {
  etag: string | null;
  lastModified: string | null;
  versionId: string | null;
};
export type SourceObjectStream = AsyncIterable<Uint8Array> & {
  responseMetadata?: SourceResponseMetadata;
};

/** 연결 사진의 바이트 스트림과 선택적 응답 메타데이터를 전달합니다. */
export type SourceObjectReader = (
  object: Readonly<SourceMediaObject>,
) => Promise<SourceObjectStream>;

/** 경로·미디어 ID를 담는 비공개 상세 목록입니다. 공개 보고에는 summary만 사용합니다. */
export type SourceFileManifestEntry = SourceMediaObject & {
  sha256: string;
  responseMetadata?: SourceResponseMetadata;
};
export type SourceFileBytes = { mediaId: string; bytes: Buffer };
export type SourceFileSummary = {
  count: number;
  bytes: number;
  manifestSha256: string;
};

const safeCodes = new Set([
  'SOURCE_FILE_BUDGET_EXCEEDED',
  'SOURCE_FILE_INVALID_INPUT',
  'SOURCE_FILE_COVERAGE_MISMATCH',
  'SOURCE_FILE_SIZE_MISMATCH',
  'SOURCE_FILE_HASH_MISMATCH',
  'SOURCE_FILE_TYPE_MISMATCH',
  'SOURCE_CHANGED_DURING_FILE_READ',
  'SOURCE_FILE_READ_FAILED',
  'SOURCE_FILE_RECHECK_FAILED',
  'SOURCE_HTTP_CONFIG_INVALID',
  'SOURCE_HTTP_OBJECT_INVALID',
  'SOURCE_HTTP_CREDENTIALS_INVALID',
  'SOURCE_HTTP_REDIRECT',
  'SOURCE_HTTP_STATUS',
  'SOURCE_HTTP_HEADERS_INVALID',
  'SOURCE_HTTP_TIMEOUT',
  'SOURCE_HTTP_CANCELLED',
  'SOURCE_HTTP_READ_FAILED',
]);
/** 원래 오류에 URL·인증 정보가 포함될 수 있어 정해진 분류만 반환합니다. */
export class SourceFileError extends Error {
  readonly httpStatus?: number;
  constructor(
    readonly code: string,
    httpStatus?: number,
  ) {
    super(code);
    this.name = 'SourceFileError';
    if (
      typeof httpStatus === 'number' &&
      Number.isInteger(httpStatus) &&
      httpStatus >= 100 &&
      httpStatus <= 599
    ) {
      this.httpStatus = httpStatus;
    }
  }
}

/** 외부 읽기 함수의 오류에서 정해진 코드·상태만 복사해 URL·응답 원문을 제거합니다. */
export function safeSourceFileError(error: unknown, fallback: string) {
  if (error instanceof SourceFileError && safeCodes.has(error.code)) {
    return new SourceFileError(error.code, error.httpStatus);
  }
  return new SourceFileError(fallback);
}

/** 전체 HTTP 헤더 대신 허용한 세 항목만 목록으로 전달합니다. */
export function parseSourceResponseMetadata(
  value: unknown,
): SourceResponseMetadata {
  return parseRow(
    value,
    {
      etag: nullable(text(1, 1024)),
      lastModified: nullable(text(1, 1024)),
      versionId: nullable(text(1, 1024)),
    },
    'responseMetadata',
  );
}

/** 수집한 스냅샷·시점·객체 목록이 암호화 준비 중 바뀌는지 대조할 기준입니다. */
export function sourceCaptureDigest(
  source: { snapshot: SourceSnapshot; sourceSnapshotId: string },
  objects: readonly SourceMediaObject[],
) {
  return digest(canonical({ source, objects }));
}

/** 암호화할 스냅샷과 검증된 사진을 함께 전달하는 비공개 메모리 결과입니다. */
export type CollectedSourceFiles = {
  readyForImport: false;
  sourceRechecked: true;
  source: { snapshot: SourceSnapshot; sourceSnapshotId: string };
  captureSha256: string;
  manifest: SourceFileManifestEntry[];
  files: SourceFileBytes[];
  summary: SourceFileSummary;
  pendingChecks: string[];
};
const digest = (value: Uint8Array | string) =>
  createHash('sha256').update(value).digest('hex');
const maxFiles = 128;
const maxTotalBytes = 16 * 1024 * 1024;

/** 표의 행 순서와 JSON 키 순서에 무관하게 비교합니다. 날짜 정밀도·본문은 바꾸지 않습니다. */
function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).sort().join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`)
      .join(',')}}`;
  }
  const result = JSON.stringify(value);
  if (result === undefined) {
    throw new SourceFileError('SOURCE_FILE_INVALID_INPUT');
  }
  return result;
}

/** 연결 사진과 관련된 전체 DB 행을 대조합니다. 새 조회 시각·스냅샷 식별자만 비교에서 제외합니다. */
function checkedState(source: SourceExport, options: MigrationOptions) {
  const draft = buildMigrationDraft(source.snapshot, options);
  if (
    source.readyForImport !== false ||
    source.objects.length > maxFiles ||
    draft.summary.mediaBytes > maxTotalBytes
  ) {
    throw new SourceFileError('SOURCE_FILE_BUDGET_EXCEEDED');
  }
  const objects = validateSourceMediaObjects(
    source.objects.map((object) => {
      if (!Number.isSafeInteger(object.byte_size)) {
        throw new SourceFileError('SOURCE_FILE_INVALID_INPUT');
      }
      return { ...object, byte_size: String(object.byte_size) };
    }),
    source.snapshot.tables.community_media,
  );
  return {
    objects,
    stateHash: digest(
      canonical({
        users: source.snapshot.users,
        identities: source.snapshot.identities,
        tables: source.snapshot.tables,
        objects,
      }),
    ),
  };
}

/** 같은 길이로 손상된 바이트도 별도로 보관한 목록의 SHA-256과 비교해 검출합니다. */
export function verifySourceFileBytes(
  manifest: readonly SourceFileManifestEntry[],
  files: readonly SourceFileBytes[],
): SourceFileSummary {
  if (manifest.length > maxFiles || files.length !== manifest.length) {
    throw new SourceFileError('SOURCE_FILE_COVERAGE_MISMATCH');
  }
  const byId = new Map(files.map((file) => [file.mediaId, file]));
  const ids = new Set<string>();
  const paths = new Set<string>();
  let total = 0;
  for (const entry of manifest) {
    if (entry.responseMetadata !== undefined) {
      parseSourceResponseMetadata(entry.responseMetadata);
    }
    const file = byId.get(entry.media_id);
    if (
      !file ||
      byId.size !== files.length ||
      ids.has(entry.media_id) ||
      paths.has(entry.object_path)
    ) {
      throw new SourceFileError('SOURCE_FILE_COVERAGE_MISMATCH');
    }
    ids.add(entry.media_id);
    paths.add(entry.object_path);
    if (
      !Number.isSafeInteger(entry.byte_size) ||
      entry.byte_size < 1 ||
      entry.byte_size > 1048576 ||
      !(file.bytes instanceof Uint8Array) ||
      file.bytes.length !== entry.byte_size
    ) {
      throw new SourceFileError('SOURCE_FILE_SIZE_MISMATCH');
    }
    total += file.bytes.length;
    if (total > maxTotalBytes) {
      throw new SourceFileError('SOURCE_FILE_BUDGET_EXCEEDED');
    }
    if (
      !/^[a-f0-9]{64}$/.test(entry.sha256) ||
      digest(file.bytes) !== entry.sha256
    ) {
      throw new SourceFileError('SOURCE_FILE_HASH_MISMATCH');
    }
    if (detectImageContentType(file.bytes) !== entry.content_type) {
      throw new SourceFileError('SOURCE_FILE_TYPE_MISMATCH');
    }
  }
  return {
    count: files.length,
    bytes: total,
    manifestSha256: digest(canonical(manifest)),
  };
}

/**
 * 읽기 어댑터는 호출자가 시간 제한·연결 취소를 관리합니다. 자동 재시도는 하지 않습니다.
 * 전체 파일과 새 DB/Storage 메타데이터 확인이 끝나기 전에는 부분 결과를 반환하지 않습니다.
 * DB와 파일 조회는 단일 트랜잭션이 아니며 재확인 뒤의 변경까지 방지하지는 않습니다.
 */
export async function collectSourceFiles(
  source: SourceExport,
  options: MigrationOptions,
  reader: SourceObjectReader,
  recheck: () => Promise<SourceExport>,
): Promise<CollectedSourceFiles> {
  const owned: Buffer[] = [];
  let stage = 'input';
  try {
    const fixed = structuredClone(source);
    const start = checkedState(fixed, options);
    const manifest: SourceFileManifestEntry[] = [];
    const files: SourceFileBytes[] = [];
    stage = 'read';
    for (const object of start.objects) {
      const bytes = Buffer.alloc(object.byte_size);
      owned.push(bytes);
      let offset = 0;
      let chunks = 0;
      const stream = await reader(Object.freeze({ ...object }));
      for await (const chunk of stream) {
        if (
          !(chunk instanceof Uint8Array) ||
          ++chunks > 8192 ||
          offset + chunk.byteLength > bytes.length
        ) {
          throw new SourceFileError('SOURCE_FILE_SIZE_MISMATCH');
        }
        bytes.set(chunk, offset);
        offset += chunk.byteLength;
      }
      if (offset !== bytes.length) {
        throw new SourceFileError('SOURCE_FILE_SIZE_MISMATCH');
      }
      if (detectImageContentType(bytes) !== object.content_type) {
        throw new SourceFileError('SOURCE_FILE_TYPE_MISMATCH');
      }
      const entry: SourceFileManifestEntry = {
        ...object,
        sha256: digest(bytes),
      };
      if (stream.responseMetadata !== undefined) {
        entry.responseMetadata = parseSourceResponseMetadata(
          stream.responseMetadata,
        );
      }
      manifest.push(entry);
      files.push({ mediaId: object.media_id, bytes });
    }
    const summary = verifySourceFileBytes(manifest, files);
    stage = 'recheck';
    const fresh = checkedState(await recheck(), options);
    if (fresh.stateHash !== start.stateHash) {
      throw new SourceFileError('SOURCE_CHANGED_DURING_FILE_READ');
    }
    return {
      readyForImport: false as const,
      source: {
        snapshot: fixed.snapshot,
        sourceSnapshotId: fixed.sourceSnapshotId,
      },
      captureSha256: sourceCaptureDigest(
        { snapshot: fixed.snapshot, sourceSnapshotId: fixed.sourceSnapshotId },
        start.objects,
      ),
      manifest,
      files,
      summary,
      sourceRechecked: true as const,
      pendingChecks: [
        ...fixed.pendingChecks.filter(
          (code) =>
            ![
              'SOURCE_FILE_BYTES_AND_HASH_REQUIRED',
              'FRESH_SOURCE_RECHECK_REQUIRED',
            ].includes(code),
        ),
        'ENCRYPTED_HANDOFF_AND_RESTORE_REQUIRED',
        'FINAL_SOURCE_DELTA_REQUIRED',
      ],
    };
  } catch (error) {
    // 실패하면 이 함수가 만든 복사본만 비웁니다. 입력 묶음·원본 파일은 변경하지 않습니다.
    owned.forEach((bytes) => bytes.fill(0));
    throw safeSourceFileError(
      error,
      stage === 'input'
        ? 'SOURCE_FILE_INVALID_INPUT'
        : stage === 'read'
          ? 'SOURCE_FILE_READ_FAILED'
          : 'SOURCE_FILE_RECHECK_FAILED',
    );
  }
}
