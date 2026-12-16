/** 네트워크·DB·사진 파일 대신 가짜 조회 응답만 사용해 실제 내보내기 전의 실패 조건을 검사합니다. */
import { describe, expect, it } from 'vitest';
import {
  exportSupabaseSnapshot,
  SourceExportError,
  type SourceQueryClient,
} from './supabaseExport';
import { captureQuery, columnsQuery, sourceQueries } from './sourceProjection';
import { tableShapes } from './schema';
import {
  captured,
  created,
  fixture,
  id,
  options,
  xSubject,
} from './syntheticFixture';

/** SQL을 실행하지 않는 가짜 연결입니다. 실제 SQL 문법·운영 권한 검사로 간주하지 않습니다. */
function fakeSource(input = fixture()) {
  const sets: Record<string, unknown[]> = {
    columns: Object.entries(tableShapes).flatMap(([table_name, shape]) =>
      Object.keys(shape).map((column_name) => ({ table_name, column_name })),
    ),
    users: input.users.map(({ image_url, ...user }) => ({
      ...user,
      avatar_url: image_url,
      picture: null,
      profile_image_url: null,
    })),
    identities: structuredClone(input.identities),
    ...structuredClone(input.tables),
    bucket: [
      {
        id: 'community-images',
        public: false,
        file_size_limit: 1048576,
        allowed_mime_types: ['image/jpeg', 'image/png', 'image/webp'],
        versioning_status: 'DISABLED',
      },
    ],
    objects: input.tables.community_media.map((media, i) => ({
      media_id: media.id,
      object_id: id(100 + i),
      bucket_id: 'community-images',
      object_path: media.object_path,
      byte_size: String(media.byte_size),
      content_type: media.content_type,
      created_at: created,
      updated_at: created,
      is_versioned: false,
    })),
  };
  const capture = {
    captured_at: captured,
    snapshot_id: '123:126:124,125',
    isolation: 'repeatable read',
    read_only: 'on',
    row_security: 'off',
  };
  const calls: string[] = [];
  const positions = new Map<string, number>();
  let hook: ((sql: string) => void) | undefined;
  let encode: (value: unknown) => unknown = (value) => ({
    row_json: JSON.stringify(value),
  });
  const client: SourceQueryClient = {
    async query(sql) {
      calls.push(sql);
      hook?.(sql);
      if (sql === captureQuery) return { rows: [encode(capture)] };
      const declaration = /^declare "source_(\w+)" no scroll cursor for /.exec(
        sql,
      );
      if (declaration) {
        const name = declaration[1];
        if (
          sql !==
          `declare "source_${name}" no scroll cursor for ${name === 'columns' ? columnsQuery : (sourceQueries as Record<string, string>)[name]}`
        ) {
          throw new Error('허용하지 않은 조회');
        }
        if (!sets[name]) throw new Error('조회할 표가 없습니다.');
        positions.set(name, 0);
        return { rows: [] };
      }
      const fetch = /^fetch forward 128 from "source_(\w+)"$/.exec(sql);
      if (fetch) {
        const name = fetch[1];
        const offset = positions.get(name)!;
        const rows = sets[name].slice(offset, offset + 128).map(encode);
        positions.set(name, offset + rows.length);
        return { rows };
      }
      if (/^(begin |set local |close |commit$|rollback$)/.test(sql)) {
        return { rows: [] };
      }
      throw new Error('알 수 없는 가짜 조회');
    },
  };
  return {
    client,
    sets,
    capture,
    calls,
    onQuery(value: typeof hook) {
      hook = value;
    },
    encode(value: typeof encode) {
      encode = value;
    },
  };
}

/** 상세 SQL 오류나 원본 값이 예외에 섞이지 않았는지도 공통으로 확인합니다. */
async function rejected(db: ReturnType<typeof fakeSource>, code: string) {
  const result = await exportSupabaseSnapshot(db.client, options).catch(
    (error: unknown) => error,
  );
  expect(result).toBeInstanceOf(SourceExportError);
  const error = result as SourceExportError;
  expect(error.validationCode ?? error.code).toBe(code);
  expect(db.calls.at(-1)).toBe('rollback');
  expect(db.calls).not.toContain('commit');
  return error;
}

describe('Supabase 최소 스냅샷 내보내기: 가짜 응답 검증', () => {
  it('14개 표·작성자·익명·숨김·이의제기·사진 목록을 보존하고 실행 가능으로 표시하지 않는다', async () => {
    const input = fixture();
    const before = structuredClone(input);
    const db = fakeSource(input);
    const output = await exportSupabaseSnapshot(db.client, options);
    expect(output.snapshot).toEqual(input);
    expect(input).toEqual(before);
    expect(output.readyForImport).toBe(false);
    expect(output.sourceSnapshotId).toBe('123:126:124,125');
    expect(output.summary).toMatchObject({
      users: 3,
      accounts: 3,
      communityTables: 14,
      media: 3,
      mediaBytes: 12174,
      storageObjects: 3,
    });
    expect(output.pendingChecks).toContain(
      'SOURCE_FILE_BYTES_AND_HASH_REQUIRED',
    );
    expect(output.pendingChecks).toContain('FRESH_SOURCE_RECHECK_REQUIRED');
    expect(Object.keys(output.snapshot.tables)).toEqual(
      Object.keys(tableShapes),
    );
    expect(JSON.stringify(output.summary)).not.toContain(input.users[1].email);
    expect(JSON.stringify(output.summary)).not.toContain(input.users[0].id);
  });

  it('첫 조회 전 읽기 전용 설정을 고정하고 모든 커서를 닫은 뒤 마지막에 커밋한다', async () => {
    const db = fakeSource();
    await exportSupabaseSnapshot(db.client, options);
    expect(db.calls[0]).toBe('begin isolation level repeatable read read only');
    expect(db.calls.slice(1, 6)).toEqual([
      "set local statement_timeout = '15s'",
      "set local idle_in_transaction_session_timeout = '30s'",
      "set local timezone = 'UTC'",
      'set local row_security = off',
      "set local search_path = 'pg_catalog'",
    ]);
    expect(db.calls[6]).toBe(captureQuery);
    expect(db.calls.filter((sql) => sql.startsWith('close '))).toHaveLength(19);
    expect(db.calls.at(-1)).toBe('commit');
    expect(db.calls).not.toContain('rollback');
  });

  it('비밀 컬럼·전체 메타데이터·세션을 읽는 SQL을 만들지 않는다', () => {
    const sql = Object.values(sourceQueries).join('\n');
    expect(sql).not.toMatch(
      /select\s+\*|to_jsonb\s*\(|row_to_json|encrypted_password|access_token|refresh_token|auth\.sessions|auth\.mfa/i,
    );
    expect(sql).not.toMatch(/'raw_user_meta_data'\s*,|'identity_data'\s*,/);
    expect(sourceQueries.users.match(/then u\.email else null/g)).toHaveLength(
      1,
    );
    expect(sourceQueries.users).toContain("i.provider = 'google'");
    expect(sourceQueries.identities).toContain("i.identity_data ->> 'sub'");
    expect(sql).toContain('::text as row_json');
    expect(sourceQueries.objects).toContain('left join storage.objects');
    expect(sourceQueries.objects).toContain(
      'and not o.is_delete_marker and o.archived_at is null',
    );
  });

  it('큰 OAuth ID와 날짜의 마이크로초를 JS 숫자·Date로 바꾸지 않는다', async () => {
    const result = await exportSupabaseSnapshot(fakeSource().client, options);
    expect(result.snapshot.identities[0].provider_id).toBe(xSubject);
    expect(result.snapshot.users[0].created_at).toBe(created);
    expect(result.snapshot.capturedAt).toBe(captured);
    expect(result.objects[0].updated_at).toBe(created);
  });

  it('사진이 없는 빈 표도 명시하며 누락된 표와 구분한다', async () => {
    const input = fixture();
    input.users = [];
    input.identities = [];
    for (const name of Object.keys(input.tables)) {
      Reflect.set(input.tables, name, []);
    }
    input.tables.community_settings = [
      { ...fixture().tables.community_settings[0], storage_used_bytes: 0 },
    ];
    const result = await exportSupabaseSnapshot(
      fakeSource(input).client,
      options,
    );
    expect(result.summary.users).toBe(0);
    expect(result.snapshot.tables.media_quota_reservations).toEqual([]);
    expect(result.objects).toEqual([]);
  });

  it('128행을 넘는 표도 커서 다음 묶음을 읽어 누락하지 않는다', async () => {
    const input = fixture();
    input.tables.community_public_rate_limits = Array.from(
      { length: 129 },
      (_, i) => ({
        ...input.tables.community_public_rate_limits[0],
        ip_hash: `qa-hash-${i}`,
      }),
    );
    const db = fakeSource(input);
    const result = await exportSupabaseSnapshot(db.client, options);
    expect(result.snapshot.tables.community_public_rate_limits).toHaveLength(
      129,
    );
    expect(
      db.calls.filter(
        (sql) =>
          sql ===
          'fetch forward 128 from "source_community_public_rate_limits"',
      ),
    ).toHaveLength(2);
  });

  it.each(['추가', '누락', '중복'])(
    '원본 컬럼 %s 시 인증/본문 조회 전 중단한다',
    async (mode) => {
      const db = fakeSource();
      if (mode === '추가') {
        db.sets.columns.push({
          table_name: 'profiles',
          column_name: 'new_private_column',
        });
      }
      if (mode === '누락') db.sets.columns.pop();
      if (mode === '중복') db.sets.columns.push(db.sets.columns[0]);
      await rejected(db, 'SOURCE_SCHEMA_MISMATCH');
      expect(
        db.calls.some(
          (sql) =>
            sql.includes('cursor for') && sql.includes('from auth.users'),
        ),
      ).toBe(false);
    },
  );

  it.each([
    ['isolation', 'read committed'],
    ['read_only', 'off'],
    ['row_security', 'on'],
  ])('실제 트랜잭션 설정 %s가 다르면 중단한다', async (field, value) => {
    const db = fakeSource();
    Reflect.set(db.capture, field, value);
    await rejected(db, 'SOURCE_TRANSACTION_MISMATCH');
  });

  it('RLS·권한·연결 오류의 사용자 값과 비밀값을 예외에 전달하지 않는다', async () => {
    const db = fakeSource();
    db.onQuery((sql) => {
      if (sql === 'fetch forward 128 from "source_users"') {
        throw new Error(
          'postgres://private-password qa-user@example.test [QA] private body',
        );
      }
    });
    const error = await rejected(db, 'SOURCE_QUERY_FAILED');
    expect(error.stage).toBe('users');
    expect(`${error.stack}${JSON.stringify(error)}`).not.toMatch(
      /private-password|qa-user|private body/,
    );
    expect(error.cause).toBeUndefined();
  });

  it('누락 표를 빈 배열로 대신하지 않는다', async () => {
    const db = fakeSource();
    delete db.sets.schedule_reviews;
    await rejected(db, 'SOURCE_QUERY_FAILED');
  });

  it('롤백 자체 실패는 호출자가 연결을 폐기하도록 별도 코드로 반환한다', async () => {
    const db = fakeSource();
    db.onQuery((sql) => {
      if (
        sql === 'rollback' ||
        sql === 'fetch forward 128 from "source_users"'
      ) {
        throw new Error('private');
      }
    });
    await rejected(db, 'SOURCE_ROLLBACK_FAILED');
  });

  it('이미 변환된 JSON 객체나 Date를 드라이버가 반환하면 받지 않는다', async () => {
    const db = fakeSource();
    db.encode((row) => ({ row_json: row }));
    await rejected(db, 'SOURCE_JSON_TEXT_REQUIRED');
  });

  it('파싱할 수 없는 JSON도 본문을 오류에 담지 않는다', async () => {
    const db = fakeSource();
    db.encode(() => ({ row_json: '{"private-body":' }));
    const error = await rejected(db, 'SOURCE_INVALID_JSON');
    expect(error.message).not.toContain('private-body');
  });

  it('화면과 같은 아바타 후보 순서를 사용하고 출력에는 하나의 URL만 남긴다', async () => {
    const db = fakeSource();
    Object.assign(db.sets.users[0]!, {
      avatar_url: '\t\n ',
      picture: ' https://pbs.twimg.com/profile_images/qa.png ',
      profile_image_url: 'https://pbs.twimg.com/profile_images/unused.png',
    });
    const result = await exportSupabaseSnapshot(db.client, options);
    expect(result.snapshot.users[0].image_url).toBe(
      'https://pbs.twimg.com/profile_images/qa.png',
    );
    expect(Object.keys(result.snapshot.users[0])).toHaveLength(8);
    expect(JSON.stringify(result.snapshot)).not.toContain('unused.png');
  });

  it.each([
    'https://pbs.twimg.com/qa.png?token=secret',
    'https://user:secret@pbs.twimg.com/qa.png',
    'http://pbs.twimg.com/qa.png',
    'https://localhost/qa.png',
    'https://pbs.twimg.com.evil.test/qa.png',
    'https://pbs.twimg.com/qa.png#secret',
  ])(
    '불명확하거나 인증 정보가 붙은 아바타를 자동 변형하지 않는다 (%#)',
    async (url) => {
      const db = fakeSource();
      Object.assign(db.sets.users[0]!, { avatar_url: url });
      const error = await rejected(db, 'AVATAR_REVIEW_REQUIRED');
      expect(error.message).not.toContain(url);
    },
  );

  it.each([
    ['public', true],
    ['versioning_status', 'ENABLED'],
    ['file_size_limit', 2097152],
  ])('private 버킷 정책 %s가 달라지면 중단한다', async (field, value) => {
    const db = fakeSource();
    Object.assign(db.sets.bucket[0]!, { [field]: value });
    await rejected(db, 'SOURCE_BUCKET_MISMATCH');
  });

  it('숨김 글에 연결된 사진도 목록에서 제거하지 않는다', async () => {
    const input = fixture();
    const result = await exportSupabaseSnapshot(
      fakeSource(input).client,
      options,
    );
    const hidden = input.tables.guestbook_posts.find(
      (post) => post.status === 'hidden',
    )!;
    const photo = input.tables.community_media.find(
      (media) => media.guestbook_post_id === hidden.id,
    )!;
    expect(result.objects.some((row) => row.media_id === photo.id)).toBe(true);
  });

  it.each([
    ['object_id', null, 'INVALID_TEXT'],
    ['byte_size', '4059', 'SOURCE_OBJECT_SIZE_MISMATCH'],
    ['byte_size', '4.058e3', 'SOURCE_OBJECT_MISMATCH'],
    ['content_type', 'image/png', 'SOURCE_OBJECT_MISMATCH'],
    ['is_versioned', true, 'SOURCE_OBJECT_MISMATCH'],
  ])(
    'Storage %s 불일치 시 부분 결과를 반환하지 않는다',
    async (field, value, code) => {
      const db = fakeSource();
      Object.assign(db.sets.objects[0]!, { [field]: value });
      await rejected(db, code as string);
    },
  );

  it('사진 목록 누락·중복을 거절한다', async () => {
    const missing = fakeSource();
    missing.sets.objects.pop();
    await rejected(missing, 'SOURCE_OBJECT_COVERAGE_MISMATCH');
    const duplicate = fakeSource();
    duplicate.sets.objects[1] = structuredClone(duplicate.sets.objects[0]);
    await rejected(duplicate, 'SOURCE_OBJECT_MISMATCH');
  });

  it.each([
    '../escape.webp',
    '/absolute.webp',
    'qa/%2e%2e/a.webp',
    'qa\\a.webp',
  ])(
    '변경 없이 복사할 수 없는 경로는 검토 대상으로 남긴다 (%#)',
    async (path) => {
      const input = fixture();
      input.tables.community_media[0].object_path = path;
      await rejected(fakeSource(input), 'SOURCE_OBJECT_PATH_REVIEW_REQUIRED');
    },
  );

  it('관계가 깨진 사용자·사진은 기존 변환기의 검사를 거쳐 중단한다', async () => {
    const db = fakeSource();
    Object.assign(db.sets.profiles[0]!, { id: id(999) });
    const error = await exportSupabaseSnapshot(db.client, options).catch(
      (value: unknown) => value,
    );
    expect(error).toBeInstanceOf(SourceExportError);
    expect((error as SourceExportError).code).toBe('SOURCE_VALIDATION_FAILED');
    expect(db.calls.at(-1)).toBe('rollback');
  });

  it('단일 행·전체 크기·행 수 한도 초과는 잘라서 성공하지 않는다', async () => {
    const row = fakeSource();
    row.sets.users = [{ private: '가'.repeat(22000) }];
    await rejected(row, 'SOURCE_SIZE_LIMIT');
    const bytes = fakeSource();
    bytes.sets.profiles = Array.from({ length: 260 }, () => ({
      body: '가'.repeat(11000),
    }));
    await rejected(bytes, 'SOURCE_SIZE_LIMIT');
    const count = fakeSource();
    count.sets.profiles = Array.from({ length: 10001 }, () => ({}));
    await rejected(count, 'SOURCE_ROW_LIMIT');
  });
});
