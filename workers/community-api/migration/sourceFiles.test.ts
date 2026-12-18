/** 외부 Storage 대신 합성 바이트 묶음으로 사진 수집·해시·변경 감지를 검사합니다. */
import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildMigrationDraft } from './buildMigrationDraft';
import {
  collectSourceFiles,
  SourceFileError,
  verifySourceFileBytes,
} from './sourceFiles';
import { created, fixture, id, options } from './syntheticFixture';
import type { SourceExport } from './supabaseExport';

/** 실제 사용자 사진이 아닌 서명 검사 전용 바이트입니다. 이미지 디코딩 성공을 의미하지 않습니다. */
function sample() {
  const snapshot = fixture();
  const bytes = snapshot.tables.community_media.map((_, i) => {
    const image = Buffer.alloc(4058, 70 + i);
    image.write('RIFF');
    image.writeUInt32LE(image.length - 8, 4);
    image.write('WEBP', 8);
    return image;
  });
  const source: SourceExport = {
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
      'RATE_LIMIT_POLICY_PENDING',
      'SOURCE_FILE_BYTES_AND_HASH_REQUIRED',
      'FRESH_SOURCE_RECHECK_REQUIRED',
    ],
  };
  const reader = async (object: SourceExport['objects'][number]) =>
    (async function* () {
      const value =
        bytes[
          source.objects.findIndex((row) => row.media_id === object.media_id)
        ];
      yield value.subarray(0, 17);
      yield value.subarray(17);
    })();
  return {
    source,
    bytes,
    reader,
    recheck: async () => structuredClone(source),
  };
}

describe('연결 사진 바이트·SHA-256 검사', () => {
  it('서로 다른 파일을 정확히 복사·해시하고 목록 순서에 무관하게 다시 검증한다', async () => {
    const s = sample();
    const original = structuredClone(s.source);
    const result = await collectSourceFiles(
      s.source,
      options,
      s.reader,
      s.recheck,
    );
    expect(result.readyForImport).toBe(false);
    expect(result.sourceRechecked).toBe(true);
    expect(result.summary).toMatchObject({ count: 3, bytes: 12174 });
    expect(new Set(result.manifest.map((file) => file.sha256)).size).toBe(3);
    result.files.forEach((file, i) => {
      expect(file.bytes.equals(s.bytes[i])).toBe(true);
      expect(file.bytes).not.toBe(s.bytes[i]);
      expect(result.manifest[i].sha256).toBe(
        createHash('sha256').update(s.bytes[i]).digest('hex'),
      );
    });
    expect(
      verifySourceFileBytes(
        [...result.manifest].reverse(),
        [...result.files].reverse(),
      ),
    ).toEqual(result.summary);
    expect(s.source).toEqual(original);
    expect(result.pendingChecks).toContain('RATE_LIMIT_POLICY_PENDING');
    expect(result.pendingChecks).not.toContain(
      'SOURCE_FILE_BYTES_AND_HASH_REQUIRED',
    );
    expect(JSON.stringify(result.summary)).not.toContain(
      s.source.objects[0].object_path,
    );
    expect(JSON.stringify(result.summary)).not.toContain(
      s.source.objects[0].media_id,
    );
  });

  it('같은 크기의 손상과 목록 해시 변조를 거절한다', async () => {
    const s = sample();
    const result = await collectSourceFiles(
      s.source,
      options,
      s.reader,
      s.recheck,
    );
    const copy = result.files.map((file) => ({
      ...file,
      bytes: Buffer.from(file.bytes),
    }));
    copy[0].bytes[100] ^= 1;
    expect(() => verifySourceFileBytes(result.manifest, copy)).toThrow(
      'SOURCE_FILE_HASH_MISMATCH',
    );
    expect(() =>
      verifySourceFileBytes(
        result.manifest.map((file, i) =>
          i ? file : { ...file, sha256: '0'.repeat(64) },
        ),
        result.files,
      ),
    ).toThrow('SOURCE_FILE_HASH_MISMATCH');
  });

  it('누락·중복·추가·짧아진 파일을 거절한다', async () => {
    const s = sample();
    const result = await collectSourceFiles(
      s.source,
      options,
      s.reader,
      s.recheck,
    );
    expect(() =>
      verifySourceFileBytes(result.manifest, result.files.slice(1)),
    ).toThrow('SOURCE_FILE_COVERAGE_MISMATCH');
    expect(() =>
      verifySourceFileBytes(result.manifest, [
        result.files[0],
        result.files[0],
        result.files[2],
      ]),
    ).toThrow('SOURCE_FILE_COVERAGE_MISMATCH');
    expect(() =>
      verifySourceFileBytes(result.manifest, [
        ...result.files,
        result.files[0],
      ]),
    ).toThrow('SOURCE_FILE_COVERAGE_MISMATCH');
    expect(() =>
      verifySourceFileBytes(
        result.manifest,
        result.files.map((file, i) =>
          i ? file : { ...file, bytes: file.bytes.subarray(1) },
        ),
      ),
    ).toThrow('SOURCE_FILE_SIZE_MISMATCH');
  });

  it.each(['short', 'long', 'empty-chunks', 'not-bytes'])(
    '잘못된 스트림 %s에서 부분 결과를 반환하지 않는다',
    async (mode) => {
      const s = sample();
      let closed = false;
      let rechecked = false;
      const reader = async () =>
        (async function* () {
          try {
            if (mode === 'empty-chunks') {
              for (let i = 0; i < 8193; i++) yield Buffer.alloc(0);
            } else if (mode === 'not-bytes') {
              yield 'not bytes' as unknown as Uint8Array;
            } else yield Buffer.alloc(mode === 'short' ? 4057 : 4059);
          } finally {
            closed = true;
          }
        })();
      await expect(
        collectSourceFiles(s.source, options, reader, async () => {
          rechecked = true;
          return s.source;
        }),
      ).rejects.toThrow('SOURCE_FILE_SIZE_MISMATCH');
      expect(closed).toBe(true);
      expect(rechecked).toBe(false);
      expect(s.bytes[0].subarray(0, 4).toString()).toBe('RIFF');
    },
  );

  it('크기가 같아도 파일 바이트의 형식과 선언 MIME이 다르면 거절한다', async () => {
    const s = sample();
    await expect(
      collectSourceFiles(
        s.source,
        options,
        async () =>
          (async function* () {
            yield Buffer.alloc(4058);
          })(),
        s.recheck,
      ),
    ).rejects.toThrow('SOURCE_FILE_TYPE_MISMATCH');
  });

  it.each(['read', 'recheck'])(
    '%s 오류의 URL·인증값·경로를 예외에 포함하지 않는다',
    async (stage) => {
      const s = sample();
      const failure = () => {
        throw new Error('https://private.test/photo?token=secret');
      };
      const result = await collectSourceFiles(
        s.source,
        options,
        stage === 'read' ? async () => failure() : s.reader,
        stage === 'recheck' ? async () => failure() : s.recheck,
      ).catch((error: unknown) => error);
      expect(result).toBeInstanceOf(SourceFileError);
      expect((result as SourceFileError).code).toBe(
        stage === 'read'
          ? 'SOURCE_FILE_READ_FAILED'
          : 'SOURCE_FILE_RECHECK_FAILED',
      );
      expect(JSON.stringify(result)).not.toContain('secret');
      expect((result as Error).cause).toBeUndefined();
    },
  );

  it('허용한 오류 코드에도 외부 원문·사용자 속성을 덧붙여 전달하지 않는다', async () => {
    const s = sample();
    const original = Object.assign(
      new SourceFileError('SOURCE_HTTP_STATUS', 401),
      {
        cause: new Error('private response'),
        secret: 'private token',
      },
    );
    const result = await collectSourceFiles(
      s.source,
      options,
      async () => {
        throw original;
      },
      s.recheck,
    ).catch((error: unknown) => error);
    expect(result).toMatchObject({
      code: 'SOURCE_HTTP_STATUS',
      httpStatus: 401,
    });
    expect(result).not.toBe(original);
    expect((result as Error).cause).toBeUndefined();
    expect(JSON.stringify(result)).not.toContain('private');
  });

  it('어댑터가 잘못 만든 사용자 값 포함 오류 코드도 그대로 전달하지 않는다', async () => {
    const s = sample();
    await expect(
      collectSourceFiles(
        s.source,
        options,
        async () => {
          throw new SourceFileError('https://private.test/?token=secret');
        },
        s.recheck,
      ),
    ).rejects.toThrow(/^SOURCE_FILE_READ_FAILED$/);
  });

  it.each(['body', 'profile', 'switch', 'storage-time', 'object-id'])(
    '파일 읽기 중 %s 변경이 있으면 전체를 거절한다',
    async (kind) => {
      const s = sample();
      const fresh = structuredClone(s.source);
      if (kind === 'body') {
        fresh.snapshot.tables.guestbook_posts[0].body = '[QA] 변경된 본문';
      }
      if (kind === 'profile') {
        fresh.snapshot.tables.profiles[0].display_name = '[QA] 바뀐 이름';
      }
      if (kind === 'switch') {
        fresh.snapshot.tables.community_settings[0].media_views_enabled = false;
      }
      if (kind === 'storage-time') {
        fresh.objects[0].updated_at = '2026-12-16T00:00:00.123456Z';
      }
      if (kind === 'object-id') fresh.objects[0].object_id = id(3000);
      await expect(
        collectSourceFiles(s.source, options, s.reader, async () => fresh),
      ).rejects.toThrow('SOURCE_CHANGED_DURING_FILE_READ');
    },
  );

  it('새 조회 시각·스냅샷 ID·행 순서 변경은 원본 데이터 변경으로 오인하지 않는다', async () => {
    const s = sample();
    const fresh = structuredClone(s.source);
    fresh.sourceSnapshotId = '2:3:';
    fresh.snapshot.capturedAt = '2026-12-16T00:00:00.123456Z';
    fresh.snapshot.users.reverse();
    fresh.objects.reverse();
    for (const rows of Object.values(fresh.snapshot.tables)) rows.reverse();
    const result = await collectSourceFiles(
      s.source,
      options,
      s.reader,
      async () => fresh,
    );
    expect(result.sourceRechecked).toBe(true);
  });

  it('잘못된 목록·큰 파일 수는 읽기를 시작하기 전에 거절한다', async () => {
    const s = sample();
    let reads = 0;
    s.source.objects = Array.from({ length: 129 }, () => s.source.objects[0]);
    await expect(
      collectSourceFiles(
        s.source,
        options,
        async (object) => {
          reads++;
          return s.reader(object);
        },
        s.recheck,
      ),
    ).rejects.toThrow('SOURCE_FILE_BUDGET_EXCEEDED');
    expect(reads).toBe(0);
  });

  it('사진 0장도 새 DB 상태를 재확인하며 성공한다', async () => {
    const s = sample();
    s.source.objects = [];
    s.source.snapshot.tables.community_media = [];
    s.source.snapshot.tables.user_media_usage = [];
    s.source.snapshot.tables.community_settings[0].storage_used_bytes = 0;
    let read = false;
    const result = await collectSourceFiles(
      s.source,
      options,
      async (object) => {
        read = true;
        return s.reader(object);
      },
      s.recheck,
    );
    expect(result.summary).toMatchObject({ count: 0, bytes: 0 });
    expect(result.sourceRechecked).toBe(true);
    expect(read).toBe(false);
  });
});
