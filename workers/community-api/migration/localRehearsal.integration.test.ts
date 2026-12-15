/** 실행 도구가 방금 만든 표식 있는 DB에서만 실행합니다. 실제 사용자 자료는 읽지 않습니다. */
import { writeFile } from 'node:fs/promises';
import { Client } from 'pg';
import { expect, it } from 'vitest';
import { rehearseLocalDraft } from './localRehearsal';
import { localTarget } from './localTarget';
import { fixture, id, options } from './syntheticFixture';

it('합성 초안의 반복 저장·충돌 거부·실패 롤백을 실제 PostgreSQL에서 확인한다', async () => {
  const url = process.env.MIGRATION_TEST_DATABASE_URL;
  if (!url) throw new Error('RUN_WITH_NPM_MIGRATION_DB_TEST');
  const target = localTarget(url);
  const db = new Client(target.config);
  await db.connect();
  try {
    const input = fixture();
    // 따옴표·SQL 모양의 본문도 명령으로 취급하지 않고 원문 그대로 보존해야 합니다.
    input.tables.guestbook_posts[0].body =
      "[QA] '); DROP TABLE profiles; -- 한글 🌹";
    const original = JSON.stringify(input);
    const first = await rehearseLocalDraft(input, options, url);
    expect(first.inserted).toBeGreaterThan(0);
    expect(first.tables.user.count).toBe(3);
    expect(first.tables.guestbook_posts.count).toBe(3);
    expect(first.tables.community_media.count).toBe(3);
    expect(first.tables.content_appeals.count).toBe(2);
    expect(first.tables.session.count).toBe(0);
    expect(first.tables.verification.count).toBe(0);
    expect(first.tables.media_daily_usage.count).toBe(0);
    expect(JSON.stringify(input)).toBe(original);

    // 실제 DB에 마이크로초·큰 소셜 ID·숨김 기한·익명 작성자가 보존됐는지 비교합니다.
    const {
      rows: [preserved],
    } = await db.query(
      `select
      (select "accountId" = '9007199254740993' and "providerId" = 'twitter'
        from account where "userId" = $1) as subject,
      (select extract(microseconds from "createdAt")::integer = 56123456
        from "user" where id = $1) as precision,
      (select purge_after = '2026-12-08T00:00:00.123456Z'::timestamptz
        and status = 'hidden' from guestbook_posts where id = $2) as hidden,
      (select user_id is null and author_name = '익명 사용자'
        from guestbook_posts where id = $3) as anonymous`,
      [id(1), id(22), id(23)],
    );
    expect(preserved).toEqual({
      subject: true,
      precision: true,
      hidden: true,
      anonymous: true,
    });

    const shuffled = structuredClone(input);
    shuffled.users.reverse();
    shuffled.identities.reverse();
    for (const rows of Object.values(shuffled.tables)) rows.reverse();
    const second = await rehearseLocalDraft(shuffled, options, url);
    expect(second.inserted).toBe(0);
    expect(second.tables).toEqual(first.tables);

    // 기존 행을 바꾸려는 입력은 무시하거나 덮어쓰지 않고 전체 요청을 취소합니다.
    const conflict = structuredClone(input);
    conflict.tables.guestbook_posts[0].body = '[QA] 허용하지 않은 변경';
    await expect(rehearseLocalDraft(conflict, options, url)).rejects.toThrow(
      /^TARGET_ROWS_MISMATCH$/,
    );
    expect((await rehearseLocalDraft(input, options, url)).tables).toEqual(
      first.tables,
    );

    // 앞쪽 새 글이 저장된 뒤 뒤쪽 집계에서 실제 DB 제약 오류를 발생시킵니다.
    // 새 글까지 없어져야 원자적 저장이며, catch에서 오류를 숨기는 것만으로는 통과하지 않습니다.
    await db.query(
      `alter table community_rate_limits add constraint migration_qa_reject check (action <> 'qa-reject')`,
    );
    try {
      const lateFailure = structuredClone(input);
      lateFailure.tables.guestbook_posts.push({
        ...input.tables.guestbook_posts[0],
        id: id(81),
      });
      lateFailure.tables.community_rate_limits.push({
        ...input.tables.community_rate_limits[0],
        action: 'qa-reject',
      });
      await expect(
        rehearseLocalDraft(lateFailure, options, url),
      ).rejects.toThrow(/^LOCAL_DATABASE_ERROR_23514$/);
      const {
        rows: [rolledBack],
      } = await db.query(
        `select
        (select count(*)::integer from guestbook_posts where id = $1) as posts,
        (select count(*)::integer from community_rate_limits where action = 'qa-reject') as limits`,
        [id(81)],
      );
      expect(rolledBack).toEqual({ posts: 0, limits: 0 });
    } finally {
      await db.query(
        'alter table community_rate_limits drop constraint migration_qa_reject',
      );
    }

    // 원본에 없는 행을 지우면서 맞추지 않습니다. 거부 후에도 그 행이 남아 있어야 합니다.
    await db.query(
      `insert into community_public_rate_limits (ip_hash, action, window_start, request_count) values ('qa-extra', 'read', now(), 1)`,
    );
    try {
      await expect(rehearseLocalDraft(input, options, url)).rejects.toThrow(
        /^TARGET_ROWS_MISMATCH$/,
      );
      const {
        rows: [extra],
      } = await db.query(
        `select count(*)::integer as count from community_public_rate_limits where ip_hash = 'qa-extra'`,
      );
      expect(extra.count).toBe(1);
    } finally {
      await db.query(
        `delete from community_public_rate_limits where ip_hash = 'qa-extra'`,
      );
    }

    // 빈 DB 판정 밖에서는 운영 스위치·사용량도 임의로 덮어쓰지 않습니다.
    const changedSettings = structuredClone(input);
    changedSettings.tables.community_settings[0].uploads_enabled = false;
    await expect(
      rehearseLocalDraft(changedSettings, options, url),
    ).rejects.toThrow(/^TARGET_ROWS_MISMATCH$/);

    // 대상에 인증 토큰이 이미 있으면 조회 결과나 오류에 값이 노출되지 않고 중단해야 합니다.
    await db.query(
      `update account set "accessToken" = 'qa-not-a-real-token' where "userId" = $1`,
      [id(1)],
    );
    try {
      await expect(rehearseLocalDraft(input, options, url)).rejects.toThrow(
        /^TARGET_ROWS_MISMATCH$/,
      );
    } finally {
      await db.query(
        `update account set "accessToken" = null where "userId" = $1`,
        [id(1)],
      );
    }

    await db.query('alter table profiles add column qa_unexpected text');
    try {
      await expect(rehearseLocalDraft(input, options, url)).rejects.toThrow(
        /^TARGET_SCHEMA_MISMATCH$/,
      );
    } finally {
      await db.query('alter table profiles drop column qa_unexpected');
    }

    const invalid = structuredClone(input);
    invalid.tables.guestbook_posts[0].user_id = id(999);
    await expect(rehearseLocalDraft(invalid, options, url)).rejects.toThrow(
      /^MISSING_USER:/,
    );

    // DB 이름이 맞아도 실행 표식이 다르면 DML 전에 중단합니다.
    await db.query(
      `comment on database "${target.config.database}" is 'wrong-owner'`,
    );
    try {
      await expect(rehearseLocalDraft(input, options, url)).rejects.toThrow(
        /^LOCAL_DATABASE_NOT_OWNED$/,
      );
    } finally {
      await db.query(
        `comment on database "${target.config.database}" is '${target.marker}'`,
      );
    }

    const final = await rehearseLocalDraft(input, options, url);
    expect(final.inserted).toBe(0);
    expect(final.tables).toEqual(first.tables);
    // 임시 실행 경로에 합성 자료의 표별 건수·해시만 기록합니다. DB 주소·행은 제외합니다.
    const reportPath = process.env.MIGRATION_REHEARSAL_REPORT;
    if (reportPath) {
      await writeFile(
        reportPath,
        JSON.stringify(
          {
            scope: 'synthetic-local-only',
            first,
            repeated: second,
            checks: {
              precision: true,
              unchangedInput: true,
              conflictRejected: true,
              lateConstraintRolledBack: true,
              extraRowPreserved: true,
              settingsPreserved: true,
              existingTokenRejected: true,
              schemaDriftRejected: true,
              invalidSourceRejected: true,
              wrongOwnerRejected: true,
              finalIdentical: true,
            },
          },
          null,
          2,
        ),
      );
    }
  } finally {
    await db.end();
  }
}, 60000);
