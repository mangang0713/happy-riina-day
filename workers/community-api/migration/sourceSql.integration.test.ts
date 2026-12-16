/** 실행 표식이 있는 새 합성 DB에서만 SQL을 실행합니다. 환경 미설정을 성공으로 취급하지 않습니다. */
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { exportSupabaseSnapshot, SourceExportError } from './supabaseExport';
import { localTarget } from './localTarget';
import { micros } from './schema';
import { collectSourceFiles, verifySourceFileBytes } from './sourceFiles';
import { created, id, options, xSubject } from './syntheticFixture';
import {
  seedSyntheticSource,
  secretCanary,
  syntheticAvatar,
} from './sourceSqlFixture';

it('합성 PostgreSQL 조회 SQL·사진 바이트·해시·원본 변경 감지를 확인한다', async () => {
  const url = process.env.MIGRATION_SOURCE_TEST_DATABASE_URL;
  const report = process.env.MIGRATION_SOURCE_REHEARSAL_REPORT;
  if (!url || !report) throw new Error('RUN_WITH_NPM_MIGRATION_SOURCE_DB_TEST');
  const { config } = localTarget(url);
  const writer = new Client(config);
  await writer.connect();
  const checks: Record<string, boolean> = {};
  /** 매번 전용 연결을 만들어 시험끼리 트랜잭션을 공유하지 않습니다. */
  const run = async (hook?: (sql: string, db: Client) => Promise<void>) => {
    const reader = new Client(config);
    await reader.connect();
    try {
      const result = await exportSupabaseSnapshot(
        {
          query: async (sql) => {
            await hook?.(sql, reader);
            return reader.query(sql);
          },
        },
        options,
      );
      return result;
    } finally {
      await reader.end();
    }
  };
  try {
    const expected = await seedSyntheticSource(writer, url);
    let readonlyRejected = false;
    const first = await run(async (sql, reader) => {
      if (sql !== 'fetch forward 128 from "source_users"') return;
      await reader.query('savepoint qa_read_only');
      try {
        await reader.query(
          'update public.community_settings set community_enabled = false',
        );
      } catch (error) {
        readonlyRejected = (error as { code?: string }).code === '25006';
      } finally {
        await reader.query('rollback to savepoint qa_read_only');
      }
    });
    expect(readonlyRejected).toBe(true);
    checks.readOnlyWriteRejected = true;
    expect(first.summary).toMatchObject({
      users: 3,
      accounts: 3,
      guestbook: 3,
      reviews: 1,
      media: 3,
      mediaBytes: 12174,
      communityTables: 14,
      storageObjects: 3,
    });
    expect(first.snapshot.tables.community_public_rate_limits).toHaveLength(
      129,
    );
    expect(first.snapshot.users.map((user) => user.email)).toEqual([
      null,
      expected.users[1].email,
      null,
    ]);
    expect(
      first.snapshot.users.map((user) => user.email_confirmed_at === null),
    ).toEqual([true, false, true]);
    expect(first.snapshot.users[0].image_url).toBe(syntheticAvatar);
    expect(first.snapshot.identities[0].provider_id).toBe(xSubject);
    expect(micros(first.snapshot.users[0].created_at)).toBe(micros(created));
    expect(first.snapshot.tables.guestbook_posts[0].body).toBe(
      expected.tables.guestbook_posts[0].body,
    );
    expect(first.snapshot.tables.guestbook_posts[1].status).toBe('hidden');
    expect(first.snapshot.tables.guestbook_posts[2].user_id).toBeNull();
    expect(first.snapshot.tables.content_appeals).toHaveLength(2);
    expect(first.snapshot.tables.content_appeal_results).toHaveLength(1);
    expect(JSON.stringify(first)).not.toContain(secretCanary);
    expect(JSON.stringify(first)).not.toContain('exclude-this@example.test');
    checks.fullProjectionAndPrecision = true;
    checks.unlinkedAndArchivedObjectsExcluded = true;

    // 스냅샷이 정해진 뒤 다른 연결에서 갱신해도 진행 중 조회에는 변경 전 행이 보여야 합니다.
    const changedBody = '[QA] 다른 연결에서 변경한 본문';
    try {
      let changed = false;
      const stable = await run(async (sql) => {
        if (!changed && sql === 'fetch forward 128 from "source_users"') {
          await writer.query(
            'update public.guestbook_posts set body = $1 where id = $2',
            [changedBody, id(21)],
          );
          changed = true;
        }
      });
      expect(changed).toBe(true);
      expect(stable.snapshot.tables.guestbook_posts[0].body).toBe(
        expected.tables.guestbook_posts[0].body,
      );
      expect(
        (
          await writer.query(
            'select body from public.guestbook_posts where id = $1',
            [id(21)],
          )
        ).rows[0].body,
      ).toBe(changedBody);
      checks.repeatableReadAcrossConnections = true;
    } finally {
      await writer.query(
        'update public.guestbook_posts set body = $1 where id = $2',
        [expected.tables.guestbook_posts[0].body, id(21)],
      );
    }

    await writer.query(
      'alter table public.profiles add column qa_new_private_field text',
    );
    try {
      await expect(run()).rejects.toMatchObject({
        code: 'SOURCE_VALIDATION_FAILED',
        validationCode: 'SOURCE_SCHEMA_MISMATCH',
      });
      checks.schemaDriftRejected = true;
    } finally {
      await writer.query(
        'alter table public.profiles drop column qa_new_private_field',
      );
    }

    await writer.query(
      'update storage.objects set archived_at = now() where id = $1',
      [id(1000)],
    );
    try {
      await expect(run()).rejects.toBeInstanceOf(SourceExportError);
      checks.missingObjectRejected = true;
    } finally {
      await writer.query(
        'update storage.objects set archived_at = null where id = $1',
        [id(1000)],
      );
    }

    // pg_read_all_data는 기본 제공 읽기 역할입니다. 클러스터에 새 역할을 만들지 않습니다.
    await writer.query(`alter table public.guestbook_posts enable row level security;
      create policy qa_published_only on public.guestbook_posts using (status = 'published')`);
    try {
      await expect(
        run(async (sql, reader) => {
          if (sql.startsWith('set local statement_timeout')) {
            await reader.query('set local role pg_read_all_data');
          }
        }),
      ).rejects.toMatchObject({
        code: 'SOURCE_QUERY_FAILED',
        stage: 'guestbook_posts',
      });
      checks.rlsPartialReadRejected = true;
    } finally {
      await writer.query(`drop policy qa_published_only on public.guestbook_posts;
        alter table public.guestbook_posts disable row level security`);
    }
    const last = await run();
    expect(last.snapshot.tables).toEqual(first.snapshot.tables);
    expect(last.objects).toEqual(first.objects);
    checks.afterFailuresUnchanged = true;

    // SQL 검사를 모두 통과한 뒤 지정한 합성 원본만 읽습니다. 다른 사진으로 대체하지 않습니다.
    const image = await readFile('qa-synthetic-20261030.webp');
    expect(image.length).toBe(4058);
    expect(createHash('sha256').update(image).digest('hex')).toBe(
      '715cd86d5c2b08805c4605bbb1df586694f6141a14d4119f4fd2716d456ab6d8',
    );
    const requested = new Set<string>();
    const reader = async (object: (typeof last.objects)[number]) => {
      expect(last.objects.some((row) => row.media_id === object.media_id)).toBe(
        true,
      );
      requested.add(object.media_id);
      return (async function* () {
        yield image.subarray(0, 123);
        yield image.subarray(123);
      })();
    };
    const collected = await collectSourceFiles(last, options, reader, run);
    expect(requested.size).toBe(3);
    expect(collected.summary).toMatchObject({ count: 3, bytes: 12174 });
    const copies = collected.files.map((file) => ({
      ...file,
      bytes: Buffer.from(file.bytes),
    }));
    expect(verifySourceFileBytes(collected.manifest, copies)).toEqual(
      collected.summary,
    );
    expect(copies.every((file) => file.bytes.equals(image))).toBe(true);
    copies[0].bytes[100] ^= 1;
    expect(() => verifySourceFileBytes(collected.manifest, copies)).toThrow(
      'SOURCE_FILE_HASH_MISMATCH',
    );
    checks.fileBytesAndHashVerified = true;
    checks.sameLengthCorruptionRejected = true;

    try {
      let changed = false;
      await expect(
        collectSourceFiles(
          last,
          options,
          async (object) => {
            if (!changed) {
              await writer.query(
                'update storage.objects set updated_at = now() where id = $1',
                [id(1000)],
              );
              changed = true;
            }
            return reader(object);
          },
          run,
        ),
      ).rejects.toThrow('SOURCE_CHANGED_DURING_FILE_READ');
      checks.storageChangeDuringReadRejected = true;
    } finally {
      await writer.query(
        'update storage.objects set updated_at = $1 where id = $2',
        [created, id(1000)],
      );
    }
    const restored = await run();
    expect(restored.snapshot.tables).toEqual(first.snapshot.tables);
    expect(restored.objects).toEqual(first.objects);
    checks.afterFileProbeUnchanged = true;
    expect(
      createHash('sha256')
        .update(await readFile('qa-synthetic-20261030.webp'))
        .digest('hex'),
    ).toBe(createHash('sha256').update(image).digest('hex'));
    checks.syntheticOriginalUnchanged = true;
    await writeFile(
      report,
      JSON.stringify(
        {
          scope: 'synthetic-only',
          checks,
          summary: last.summary,
          fileSummary: collected.summary,
          readyForImport: false,
        },
        null,
        2,
      ),
    );
  } finally {
    await writer.end();
  }
}, 60000);
