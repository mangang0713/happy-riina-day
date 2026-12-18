/** 합성 수집 프로세스 종료 후 암호문을 두 새 로컬 DB에 독립 복구합니다. */
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  root,
  databaseIdentity,
  createDatabase,
  applyLocalSchema,
  removeDatabase,
  originalCounts,
  localSql,
} from './lib/local-rehearsal-db.mjs';

process.chdir(root);
if (Number(process.versions.node.split('.')[0]) < 24)
  throw new Error('NODE_24_REQUIRED');
const run = randomBytes(6).toString('hex');
const directory = path.resolve(
  root,
  '.wrangler/collected-archive-rehearsal',
  run,
);
mkdirSync(directory, { recursive: true });
writeFileSync(path.join(directory, '.owner'), `collected-rehearsal:${run}`, {
  flag: 'wx',
});
const source = databaseIdentity(randomBytes(6).toString('hex'));
const targets = ['a', 'b'].map((slot) => ({
  slot,
  ...databaseIdentity(randomBytes(6).toString('hex')),
}));
const remaining = new Map();
const key = randomBytes(32);
const report = { scope: 'synthetic-collected-encrypted-only', restores: [] };
let before;
let phase = 'baseline';
let failure = false;
let completed = false;

/** 실제 키는 익명 stdin으로만 전달하고 결과에는 코드·집계만 받습니다. */
function child(operation, slot, inputKey, databaseUrl, expectedError) {
  const restore = operation === 'collected-restore';
  const permissions = restore
    ? [
        '--permission',
        ...[
          'collectedArchiveRehearsal.ts',
          'collectedArchive.ts',
          'encryptedArchive.ts',
          'sourceFiles.ts',
          'sourceMedia.ts',
          'localRehearsal.ts',
          'localTarget.ts',
          'buildMigrationDraft.ts',
          'schema.ts',
          'community.ts',
          'syntheticPolicy.ts',
        ].map(
          (name) =>
            `--allow-fs-read=${path.join(root, 'workers/community-api/migration', name)}`,
        ),
        ...[
          'package.json',
          'workers/package.json',
          'workers/community-api/package.json',
          'workers/community-api/migration/package.json',
          'scripts/package.json',
          'scripts/migration-archive-child.mjs',
          'workers/community-api/src/media.ts',
          'node_modules',
        ].map((name) => `--allow-fs-read=${path.join(root, name)}`),
        `--allow-fs-read=${directory}`,
        `--allow-fs-write=${path.join(directory, `files-${slot}`)}`,
        `--allow-fs-write=${path.join(directory, `files-${slot}`)}${path.sep}*`,
      ]
    : [];
  const result = spawnSync(
    process.execPath,
    [
      ...permissions,
      '--experimental-transform-types',
      path.join(root, 'scripts/migration-archive-child.mjs'),
      operation,
      directory,
      slot,
    ],
    {
      cwd: root,
      windowsHide: true,
      input: inputKey,
      encoding: 'utf8',
      timeout: 90000,
      maxBuffer: 1024 * 1024,
      env: {
        ...process.env,
        MIGRATION_SOURCE_TEST_DATABASE_URL: restore ? '' : databaseUrl,
        MIGRATION_TEST_DATABASE_URL: restore ? databaseUrl : '',
      },
    },
  );
  if (expectedError) {
    if (
      result.status === 0 ||
      !result.stderr?.trim().endsWith(expectedError) ||
      result.stdout?.trim()
    )
      throw new Error('NEGATIVE_PROBE_FAILED');
    return;
  }
  if (result.error || result.status !== 0) {
    report.failureCode =
      /(?:^|\n)([A-Z][A-Z0-9_]+)$/.exec(result.stderr?.trim() ?? '')?.[1] ??
      'COLLECTED_CHILD_FAILED';
    throw new Error('COLLECTED_CHILD_FAILED');
  }
  return JSON.parse(result.stdout);
}

/** 실패 시험 전후로 새 복구 DB 19개 표의 건수와 내용 해시를 비교합니다. */
function targetState(target) {
  const names = [
    'user',
    'account',
    'profiles',
    'admin_members',
    'community_settings',
    'user_media_usage',
    'guestbook_posts',
    'schedule_likes',
    'schedule_reviews',
    'community_media',
    'content_reports',
    'media_quota_reservations',
    'community_rate_limits',
    'community_public_rate_limits',
    'content_appeals',
    'content_appeal_results',
    'session',
    'verification',
    'media_daily_usage',
  ];
  return localSql(
    target.database,
    `select jsonb_build_object(${names
      .map(
        (name) => `'${name}',
    (select jsonb_build_object('count', count(*), 'digest', md5(coalesce(jsonb_agg(to_jsonb(t) order by to_jsonb(t)::text)::text, '[]')))
      from public."${name}" t)`,
      )
      .join(',')});`,
  );
}

/** 자기 실행 폴더의 해시 파일만 지우고 링크나 예상 밖 파일은 정리 오류로 남깁니다. */
function removeFiles(slot) {
  const folder = path.resolve(directory, `files-${slot}`);
  if (
    folder !== path.join(directory, `files-${slot}`) ||
    !['a', 'b'].includes(slot) ||
    readFileSync(path.join(directory, '.owner'), 'utf8') !==
      `collected-rehearsal:${run}`
  )
    throw new Error('UNSAFE_CLEANUP');
  if (!existsSync(folder)) return;
  if (lstatSync(folder).isSymbolicLink()) throw new Error('UNSAFE_CLEANUP');
  for (const name of readdirSync(folder)) {
    const file = path.join(folder, name);
    if (
      !/^[a-f0-9]{64}\.bin$/.test(name) ||
      !lstatSync(file).isFile() ||
      lstatSync(file).isSymbolicLink()
    )
      throw new Error('UNEXPECTED_RESTORED_FILE');
    unlinkSync(file);
  }
  rmdirSync(folder);
}

try {
  before = originalCounts();
  phase = 'create-synthetic-source';
  createDatabase(source, () => remaining.set(source.database, source));
  phase = 'collect-and-encrypt';
  report.export = child('collected-export', '-', key, source.url);
  report.exportProcessExitedBeforeRestore = true;
  if (
    report.export.httpRequests !== report.export.summary.media ||
    report.export.httpMetadataObjects !== report.export.summary.media
  )
    throw new Error('HTTP_COLLECTION_MISMATCH');
  phase = 'remove-synthetic-source';
  removeDatabase(source);
  remaining.delete(source.database);
  report.sourceDatabaseRemovedBeforeRestore = true;
  for (const target of targets) {
    phase = `create-target-${target.slot}`;
    createDatabase(target, () => remaining.set(target.database, target));
    applyLocalSchema(target);
  }
  phase = 'negative-restore-probes';
  const baseline = targetState(targets[0]);
  const wrong = randomBytes(32);
  try {
    child(
      'collected-restore',
      'wrong-key',
      wrong,
      targets[0].url,
      'ARCHIVE_AUTHENTICATION_FAILED',
    );
  } finally {
    wrong.fill(0);
  }
  const envelope = JSON.parse(
    readFileSync(path.join(directory, 'archive.enc'), 'utf8'),
  );
  const changed = Buffer.from(envelope.ciphertext, 'base64');
  changed[0] ^= 1;
  envelope.ciphertext = changed.toString('base64');
  writeFileSync(
    path.join(directory, 'tampered.enc'),
    JSON.stringify(envelope),
    { flag: 'wx' },
  );
  child(
    'collected-restore',
    'tampered',
    key,
    targets[0].url,
    'ARCHIVE_AUTHENTICATION_FAILED',
  );
  child(
    'collected-restore',
    'invalid-files',
    key,
    targets[0].url,
    'SOURCE_FILE_HASH_MISMATCH',
  );
  child(
    'collected-restore',
    'invalid-capture',
    key,
    targets[0].url,
    'COLLECTED_CAPTURE_MISMATCH',
  );
  if (
    targetState(targets[0]) !== baseline ||
    ['wrong-key', 'tampered', 'invalid-files', 'invalid-capture'].some((slot) =>
      existsSync(path.join(directory, `files-${slot}`)),
    )
  )
    throw new Error('REJECTED_RESTORE_CHANGED_DATA');
  report.invalidArchivesBlockedBeforeWrites = true;
  for (const target of targets) {
    phase = `restore-${target.slot}`;
    report.restores.push(
      child('collected-restore', target.slot, key, target.url),
    );
  }
  const [a, b] = report.restores;
  if (
    JSON.stringify(a.first.tables) !== JSON.stringify(b.first.tables) ||
    JSON.stringify(a.files) !== JSON.stringify(b.files) ||
    JSON.stringify(a.files) !== JSON.stringify(report.export.files) ||
    a.captureSha256 !== report.export.captureSha256 ||
    b.captureSha256 !== report.export.captureSha256
  )
    throw new Error('INDEPENDENT_RESTORES_DIFFER');
  report.independentRestoresIdentical = true;
  report.syntheticOriginalUnchanged =
    createHash('sha256')
      .update(readFileSync(path.join(root, 'qa-synthetic-20261030.webp')))
      .digest('hex') ===
    '715cd86d5c2b08805c4605bbb1df586694f6141a14d4119f4fd2716d456ab6d8';
  if (!report.syntheticOriginalUnchanged)
    throw new Error('SYNTHETIC_IMAGE_MISMATCH');
  completed = true;
} catch {
  failure = true;
  console.error(`Collected archive rehearsal failed: ${phase}`);
} finally {
  key.fill(0);
  report.keyBufferCleared = true;
  let databasesRemoved = true;
  for (const target of remaining.values()) {
    try {
      removeDatabase(target);
    } catch {
      databasesRemoved = false;
      failure = true;
    }
  }
  let restoredFilesRemoved = true;
  for (const target of targets) {
    try {
      removeFiles(target.slot);
    } catch {
      restoredFilesRemoved = false;
      failure = true;
    }
  }
  let originalCountsUnchanged = false;
  try {
    originalCountsUnchanged =
      before !== undefined &&
      JSON.stringify(before) === JSON.stringify(originalCounts());
  } catch {
    failure = true;
  }
  if (!originalCountsUnchanged) failure = true;
  Object.assign(report, {
    databasesRemoved,
    restoredFilesRemoved,
    originalLocalCounts: before,
    originalCountsUnchanged,
    passed: completed && !failure,
  });
  writeFileSync(
    path.join(directory, 'report.json'),
    JSON.stringify(report, null, 2),
  );
  console.log(
    JSON.stringify({
      passed: report.passed,
      databasesRemoved,
      restoredFilesRemoved,
      originalCountsUnchanged,
      report: path.relative(root, path.join(directory, 'report.json')),
    }),
  );
}
if (failure) process.exitCode = 1;
