/** 수집 스냅샷·사진·HTTP 메타데이터를 암호화 왕복하고 결합 관계를 확인합니다. */
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  makeCollectedArchivePayload,
  validateCollectedArchivePayload,
} from './collectedArchive';
import { openArchive, sealArchive } from './encryptedArchive';
import { collectSourceFiles } from './sourceFiles';
import { buildMigrationDraft } from './buildMigrationDraft';
import { created, fixture, id, options, xSubject } from './syntheticFixture';
import type { SourceExport } from './supabaseExport';

async function collected(
  withMetadata = true,
  unicode = false,
  snapshotId = '123:126:124,125',
) {
  const snapshot = fixture();
  if (unicode) {
    snapshot.tables.community_media[0].object_path = 'qa/source/한글 사진.webp';
  }
  const source: SourceExport = {
    readyForImport: false,
    sourceSnapshotId: snapshotId,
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
    pendingChecks: [],
  };
  const result = await collectSourceFiles(
    source,
    options,
    async (object) => {
      const bytes = Buffer.alloc(object.byte_size, 91);
      bytes.write('RIFF');
      bytes.writeUInt32LE(bytes.length - 8, 4);
      bytes.write('WEBP', 8);
      const stream = (async function* () {
        yield bytes;
      })();
      return withMetadata
        ? Object.assign(stream, {
            responseMetadata: {
              etag: '"qa-etag"',
              lastModified: new Date(created).toUTCString(),
              versionId: 'qa-version',
            },
          })
        : stream;
    },
    async () => source,
  );
  return { result, source };
}

describe('수집 결과의 암호화 연결', () => {
  it('계정·정밀 날짜·숨김·이의제기·HTTP 메타데이터와 바이트를 왕복한다', async () => {
    const { result } = await collected();
    const key = randomBytes(32);
    try {
      const payload = makeCollectedArchivePayload(result, options);
      const archive = sealArchive(payload, key);
      expect(
        archive.includes(
          Buffer.from(result.source.snapshot.tables.guestbook_posts[0].body),
        ),
      ).toBe(false);
      expect(archive.includes(Buffer.from(key.toString('base64')))).toBe(false);
      const restored = validateCollectedArchivePayload(
        openArchive(archive, key),
        options,
      );
      expect(restored.snapshot).toEqual(result.source.snapshot);
      expect(restored.snapshot.identities[0].provider_id).toBe(xSubject);
      expect(restored.snapshot.users[0].created_at).toBe(created);
      expect(restored.manifest).toEqual(result.manifest);
      expect(restored.fileSummary).toEqual(result.summary);
      expect(restored.draft.readyForImport).toBe(false);
      expect(
        restored.files.every((file, i) =>
          file.bytes.equals(result.files[i].bytes),
        ),
      ).toBe(true);
    } finally {
      key.fill(0);
    }
  });

  it('수집 전 caller 객체와 수집 후 캡처의 변경을 구분한다', async () => {
    const { result, source } = await collected();
    source.snapshot.tables.guestbook_posts[0].body = '[QA] 이후 변경';
    const payload = makeCollectedArchivePayload(result, options);
    expect(payload.capture.snapshot.tables.guestbook_posts[0].body).not.toBe(
      source.snapshot.tables.guestbook_posts[0].body,
    );
    result.source.snapshot.tables.guestbook_posts[0].body =
      '[QA] 수집 결과 변경';
    expect(() => makeCollectedArchivePayload(result, options)).toThrow(
      'COLLECTED_CAPTURE_MISMATCH',
    );
  });

  it('HTTP 메타데이터가 없는 기존 바이트 reader도 지원한다', async () => {
    const { result } = await collected(false);
    const payload = makeCollectedArchivePayload(result, options);
    expect(payload.manifest.every((row) => row.responseMetadata === null)).toBe(
      true,
    );
    expect(
      validateCollectedArchivePayload(payload, options).fileSummary,
    ).toEqual(result.summary);
  });

  it('활성 트랜잭션이 많은 긴 스냅샷 식별자도 보존한다', async () => {
    const snapshotId = `1:999:${Array.from({ length: 400 }, (_, i) => i + 1).join(',')}`;
    const { result } = await collected(true, false, snapshotId);
    const restored = validateCollectedArchivePayload(
      makeCollectedArchivePayload(result, options),
      options,
    );
    expect(restored.source.sourceSnapshotId).toBe(snapshotId);
  });

  it('한글·공백 원본 경로를 보존한다', async () => {
    const { result } = await collected(true, true);
    const restored = validateCollectedArchivePayload(
      makeCollectedArchivePayload(result, options),
      options,
    );
    expect(restored.manifest[0].object_path).toBe('qa/source/한글 사진.webp');
  });

  it.each(['readyForImport', 'sourceRechecked'])(
    '수집 완료 조건 %s를 검사한다',
    async (field) => {
      const { result } = await collected();
      Reflect.set(result, field, field === 'readyForImport');
      expect(() => makeCollectedArchivePayload(result, options)).toThrow(
        'COLLECTED_SOURCE_RECHECK_REQUIRED',
      );
    },
  );

  it.each(['kind', 'version'])(
    '페이로드 계약 %s 변경을 거절한다',
    async (field) => {
      const { result } = await collected();
      const payload = makeCollectedArchivePayload(result, options);
      Reflect.set(
        payload,
        field,
        field === 'kind' ? 'synthetic-source-projection' : 2,
      );
      expect(() => validateCollectedArchivePayload(payload, options)).toThrow(
        'COLLECTED_ARCHIVE_FORMAT_INVALID',
      );
    },
  );

  it.each(['snapshot', 'sourceSnapshotId'])(
    '캡처 %s의 변경을 검출한다',
    async (field) => {
      const { result } = await collected();
      const payload = makeCollectedArchivePayload(result, options);
      if (field === 'snapshot') {
        payload.capture.snapshot.tables.guestbook_posts[0].body =
          '[QA] 변경된 본문';
      } else payload.capture.sourceSnapshotId = '126:127:';
      expect(() => validateCollectedArchivePayload(payload, options)).toThrow(
        'COLLECTED_CAPTURE_MISMATCH',
      );
    },
  );

  it('같은 크기의 사진 바이트 손상을 거절한다', async () => {
    const { result } = await collected();
    const payload = makeCollectedArchivePayload(result, options);
    const bytes = Buffer.from(payload.files[0].data, 'base64');
    bytes[100] ^= 1;
    payload.files[0].data = bytes.toString('base64');
    expect(() => validateCollectedArchivePayload(payload, options)).toThrow(
      'SOURCE_FILE_HASH_MISMATCH',
    );
  });

  it.each(['count', 'bytes', 'manifestSha256'])(
    '요약 %s의 변경을 검출한다',
    async (field) => {
      const { result } = await collected();
      const payload = makeCollectedArchivePayload(result, options);
      Reflect.set(
        payload.fileSummary,
        field,
        field === 'manifestSha256' ? '0'.repeat(64) : 0,
      );
      expect(() => validateCollectedArchivePayload(payload, options)).toThrow(
        'COLLECTED_SUMMARY_MISMATCH',
      );
    },
  );

  it('HTTP 메타데이터의 변경과 추가 비밀 필드를 검출한다', async () => {
    const { result } = await collected();
    const payload = makeCollectedArchivePayload(result, options);
    payload.manifest[0].responseMetadata!.etag = '"changed"';
    expect(() => validateCollectedArchivePayload(payload, options)).toThrow(
      'COLLECTED_SUMMARY_MISMATCH',
    );
    Reflect.set(
      payload.manifest[0].responseMetadata!,
      'authorization',
      'private-token',
    );
    expect(() => validateCollectedArchivePayload(payload, options)).toThrow(
      'UNEXPECTED_FIELDS',
    );
  });

  it('사진 누락·중복과 잘못된 base64를 거절한다', async () => {
    const { result } = await collected();
    const missing = makeCollectedArchivePayload(result, options);
    missing.files.pop();
    expect(() => validateCollectedArchivePayload(missing, options)).toThrow(
      'COLLECTED_FILE_COVERAGE_MISMATCH',
    );
    const duplicate = makeCollectedArchivePayload(result, options);
    duplicate.files[1] = duplicate.files[0];
    expect(() => validateCollectedArchivePayload(duplicate, options)).toThrow(
      'SOURCE_FILE_COVERAGE_MISMATCH',
    );
    const invalid = makeCollectedArchivePayload(result, options);
    invalid.files[0].data = 'not base64';
    expect(() => validateCollectedArchivePayload(invalid, options)).toThrow(
      'ARCHIVE_FORMAT_INVALID',
    );
  });
});
