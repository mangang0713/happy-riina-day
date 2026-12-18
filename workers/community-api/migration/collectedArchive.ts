/** 수집 완료한 합성 스냅샷·사진·HTTP 메타데이터를 암호화 입력과 복구 입력으로 검사합니다. */
import {
  buildMigrationDraft,
  type MigrationOptions,
} from './buildMigrationDraft';
import { decodeBase64 } from './encryptedArchive';
import { RehearsalError } from './localTarget';
import { integer, parseRow, record, rows, text, uuid } from './schema';
import {
  sourceMediaObjectFields,
  validateSourceMediaObjects,
} from './sourceMedia';
import {
  parseSourceResponseMetadata,
  sourceCaptureDigest,
  verifySourceFileBytes,
  type CollectedSourceFiles,
  type SourceFileBytes,
  type SourceFileManifestEntry,
} from './sourceFiles';
import type { SourceSnapshot } from './supabaseExport';

/** 상세 자료는 암호화할 메모리 안에만 두고 보고에는 요약을 사용합니다. */
export function makeCollectedArchivePayload(
  collected: CollectedSourceFiles,
  options: MigrationOptions,
) {
  if (
    collected.readyForImport !== false ||
    collected.sourceRechecked !== true
  ) {
    throw new RehearsalError('COLLECTED_SOURCE_RECHECK_REQUIRED');
  }
  const payload = {
    kind: 'synthetic-collected-source',
    version: 1,
    capture: { ...collected.source, sha256: collected.captureSha256 },
    manifest: collected.manifest.map((entry) => ({
      ...entry,
      responseMetadata: entry.responseMetadata ?? null,
    })),
    fileSummary: { ...collected.summary },
    files: collected.files.map((file) => ({
      mediaId: file.mediaId,
      data: file.bytes.toString('base64'),
    })),
  };
  const verified = validateCollectedArchivePayload(payload, options);
  if (
    verified.fileSummary.manifestSha256 !== collected.summary.manifestSha256 ||
    verified.fileSummary.count !== collected.summary.count ||
    verified.fileSummary.bytes !== collected.summary.bytes
  ) {
    throw new RehearsalError('COLLECTED_SUMMARY_MISMATCH');
  }
  return payload;
}

/** 복구의 모든 값·관계·바이트를 확인한 다음에 DB와 파일 저장 단계에 넘깁니다. */
export function validateCollectedArchivePayload(
  value: unknown,
  options: MigrationOptions,
) {
  const payload = record(
    value,
    ['kind', 'version', 'capture', 'manifest', 'fileSummary', 'files'],
    'collectedArchive',
  );
  if (payload.kind !== 'synthetic-collected-source' || payload.version !== 1) {
    throw new RehearsalError('COLLECTED_ARCHIVE_FORMAT_INVALID');
  }
  const capture = record(
    payload.capture,
    ['snapshot', 'sourceSnapshotId', 'sha256'],
    'capture',
  );
  const snapshotId = text(1, 65536)(
    capture.sourceSnapshotId,
    'capture.sourceSnapshotId',
  );
  if (!/^\d+:\d+:(?:\d+(?:,\d+)*)?$/.test(snapshotId)) {
    throw new RehearsalError('COLLECTED_CAPTURE_INVALID');
  }
  const draft = buildMigrationDraft(capture.snapshot, options);
  const list = rows(payload.manifest, 'manifest');
  const entries = rows(payload.files, 'files');
  if (list.length > 128 || list.length !== entries.length) {
    throw new RehearsalError('COLLECTED_FILE_COVERAGE_MISMATCH');
  }
  const parsed = list.map((value, i) => {
    const entry = record(
      value,
      [...sourceMediaObjectFields, 'sha256', 'responseMetadata'],
      `manifest[${i}]`,
    );
    const { sha256, responseMetadata, ...object } = entry;
    if (typeof sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(sha256)) {
      throw new RehearsalError('COLLECTED_FILE_HASH_INVALID');
    }
    if (!Number.isSafeInteger(object.byte_size)) {
      throw new RehearsalError('COLLECTED_FILE_SIZE_INVALID');
    }
    return {
      object: { ...object, byte_size: String(object.byte_size) },
      sha256,
      responseMetadata:
        responseMetadata === null
          ? undefined
          : parseSourceResponseMetadata(responseMetadata),
    };
  });
  const objects = validateSourceMediaObjects(
    parsed.map((entry) => entry.object),
    draft.tables.community_media,
  );
  const source = {
    snapshot: capture.snapshot as SourceSnapshot,
    sourceSnapshotId: snapshotId,
  };
  if (
    typeof capture.sha256 !== 'string' ||
    sourceCaptureDigest(source, objects) !== capture.sha256
  ) {
    throw new RehearsalError('COLLECTED_CAPTURE_MISMATCH');
  }
  const manifest: SourceFileManifestEntry[] = objects.map((object, i) => ({
    ...object,
    sha256: parsed[i].sha256,
    ...(parsed[i].responseMetadata === undefined
      ? {}
      : { responseMetadata: parsed[i].responseMetadata }),
  }));
  const files: SourceFileBytes[] = entries.map((value, i) => {
    const entry = record(value, ['mediaId', 'data'], `files[${i}]`);
    return {
      mediaId: uuid(entry.mediaId, `files[${i}].mediaId`),
      bytes: decodeBase64(entry.data, 1048576),
    };
  });
  const fileSummary = verifySourceFileBytes(manifest, files);
  const declared = parseRow(
    payload.fileSummary,
    {
      count: integer(0, 128),
      bytes: integer(0, 16 * 1024 * 1024),
      manifestSha256: text(64, 64),
    },
    'fileSummary',
  );
  if (
    declared.count !== fileSummary.count ||
    declared.bytes !== fileSummary.bytes ||
    declared.manifestSha256 !== fileSummary.manifestSha256
  ) {
    throw new RehearsalError('COLLECTED_SUMMARY_MISMATCH');
  }
  return {
    source,
    captureSha256: capture.sha256,
    snapshot: source.snapshot,
    draft,
    manifest,
    files,
    fileSummary,
  };
}
