/** DB 최소 투영과 첨부 파일을 함께 대조하며 실제 경로로 압축 해제하지 않습니다. */
import { createHash } from 'node:crypto';
import {
  buildMigrationDraft,
  type MigrationOptions,
} from './buildMigrationDraft';
import { decodeBase64 } from './encryptedArchive';
import { RehearsalError } from './localTarget';
import { record, rows } from './schema';

export type ArchiveFile = { objectPath: string; bytes: Buffer };
type FileEntry = {
  objectPath: string;
  byteSize: number;
  sha256: string;
  data: string;
};
const sha256 = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');

/** 외부 경로·상위 폴더·Windows 경로·인코딩 우회를 백업 입력에서 허용하지 않습니다. */
export function safeObjectPath(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 1024 &&
    value
      .split('/')
      .every(
        (part) =>
          /^[A-Za-z0-9._-]+$/.test(part) && part !== '.' && part !== '..',
      )
  );
}

/** 정책 옵션은 백업에서 신뢰하지 않고 복구 실행자가 별도로 제공해야 합니다. */
export function makeArchivePayload(
  snapshot: unknown,
  files: ArchiveFile[],
  options: MigrationOptions,
) {
  const draft = buildMigrationDraft(snapshot, options);
  const payload = {
    kind: 'synthetic-source-projection',
    version: 1,
    snapshot,
    files: files.map(
      (file): FileEntry => ({
        objectPath: file.objectPath,
        byteSize: file.bytes.length,
        sha256: sha256(file.bytes),
        data: file.bytes.toString('base64'),
      }),
    ),
  };
  // exporter와 restorer가 같은 허용 필드·누락·크기·해시 규칙을 사용합니다.
  validateArchivePayload(payload, options);
  return { payload, summary: draft.summary };
}

/** 모든 파일을 인증·대조한 후에만 DB/디스크 복구에 사용할 객체를 반환합니다. */
export function validateArchivePayload(
  value: unknown,
  options: MigrationOptions,
) {
  const payload = record(
    value,
    ['kind', 'version', 'snapshot', 'files'],
    'archive',
  );
  if (payload.kind !== 'synthetic-source-projection' || payload.version !== 1) {
    throw new RehearsalError('ARCHIVE_PAYLOAD_INVALID');
  }
  const draft = buildMigrationDraft(payload.snapshot, options);
  const entries = rows(payload.files, 'archive.files');
  if (
    entries.length > 10 ||
    entries.length !== draft.tables.community_media.length
  ) {
    throw new RehearsalError('ARCHIVE_FILE_COVERAGE_MISMATCH');
  }
  const media = new Map(
    draft.tables.community_media.map((row) => [row.object_path, row]),
  );
  const seen = new Set<string>();
  const files = entries.map((value, i): ArchiveFile => {
    const file = record(
      value,
      ['objectPath', 'byteSize', 'sha256', 'data'],
      `archive.files[${i}]`,
    );
    if (!safeObjectPath(file.objectPath) || seen.has(file.objectPath)) {
      throw new RehearsalError('ARCHIVE_FILE_PATH_INVALID');
    }
    seen.add(file.objectPath);
    const metadata = media.get(file.objectPath);
    const bytes = decodeBase64(file.data, 1048576);
    if (
      !metadata ||
      bytes.length !== metadata.byte_size ||
      file.byteSize !== bytes.length ||
      typeof file.sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(file.sha256) ||
      sha256(bytes) !== file.sha256
    ) {
      throw new RehearsalError('ARCHIVE_FILE_MISMATCH');
    }
    return { objectPath: file.objectPath, bytes };
  });
  const manifest = files
    .map((file) => ({
      pathHash: sha256(file.objectPath),
      byteSize: file.bytes.length,
      sha256: sha256(file.bytes),
    }))
    .sort((a, b) => a.pathHash.localeCompare(b.pathHash));
  return {
    snapshot: payload.snapshot,
    draft,
    files,
    // 이름·경로·본문 대신 건수·총 용량·전체 파일 목록의 해시만 기록합니다.
    fileSummary: {
      count: files.length,
      bytes: files.reduce((n, file) => n + file.bytes.length, 0),
      manifestSha256: sha256(JSON.stringify(manifest)),
    },
  };
}
