/** 합성 암호문을 별도 프로세스로 두 새 DB에 복구합니다. 실제 원본을 받지 않습니다. */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import path from 'node:path';
import {
  applyLocalSchema,
  createDatabase,
  databaseIdentity,
  localSql,
  originalCounts,
  removeDatabase,
  root,
} from './lib/local-rehearsal-db.mjs';

process.chdir(root);
if (Number(process.versions.node.split('.')[0]) < 24) {
  console.error('암호화 리허설에는 Node.js 24 이상이 필요합니다.');
  process.exit(1);
}
const run = randomBytes(6).toString('hex');
const directory = path.resolve(root, '.wrangler/encrypted-rehearsal', run);
mkdirSync(directory, { recursive: true });
writeFileSync(path.join(directory, '.owner'), `encrypted-rehearsal:${run}`, {
  flag: 'wx',
});
const targets = ['a', 'b'].map((slot) => ({
  slot,
  ...databaseIdentity(randomBytes(6).toString('hex')),
}));
const created = [];
const key = randomBytes(32);
let before;
let phase = 'baseline';
let failure = false;
let passedChecks = false;
const report = {
  scope: 'synthetic-encrypted-local-only',
  exportProcessExitedBeforeRestore: false,
  restores: [],
};

/** 키는 인자·환경·파일에 넣지 않고 익명 stdin 파이프로만 전달합니다. */
function child(operation, slot, inputKey, url, expectedError) {
  // 복구 프로세스에는 합성 원본 이미지·fixture를 읽을 권한도 주지 않습니다.
  const restorePermissions =
    operation === 'restore'
      ? [
          '--permission',
          ...[
            'archiveRehearsal.ts',
            'archivePayload.ts',
            'encryptedArchive.ts',
            'localRehearsal.ts',
            'localTarget.ts',
            'buildMigrationDraft.ts',
            'schema.ts',
            'community.ts',
            'syntheticPolicy.ts',
          ].map(
            (file) =>
              `--allow-fs-read=${path.join(root, 'workers/community-api/migration', file)}`,
          ),
          ...[
            'package.json',
            'workers/package.json',
            'workers/community-api/package.json',
            'workers/community-api/migration/package.json',
            'scripts/package.json',
            'scripts/migration-archive-child.mjs',
            'node_modules',
          ].map((file) => `--allow-fs-read=${path.join(root, file)}`),
          `--allow-fs-read=${directory}`,
          `--allow-fs-write=${path.join(directory, `files-${slot}`)}`,
          `--allow-fs-write=${path.join(directory, `files-${slot}`)}${path.sep}*`,
        ]
      : [];
  const result = spawnSync(
    process.execPath,
    [
      ...restorePermissions,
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
      timeout: 60000,
      env: { ...process.env, MIGRATION_TEST_DATABASE_URL: url ?? '' },
      maxBuffer: 1024 * 1024,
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
      'ARCHIVE_CHILD_FAILED';
    throw new Error('ARCHIVE_CHILD_FAILED');
  }
  return JSON.parse(result.stdout);
}

const freshCounts = (target) =>
  localSql(
    target.database,
    `select jsonb_build_object(
  'users', (select count(*) from "user"), 'posts', (select count(*) from guestbook_posts),
  'media', (select count(*) from community_media), 'settings', (select count(*) from community_settings));`,
  );

/** 복원한 합성 파일만 개별 정리합니다. 재귀 삭제나 사용자 원본 삭제는 하지 않습니다. */
function removeOwnFiles(slot) {
  const target = path.resolve(directory, `files-${slot}`);
  if (
    target !== path.join(directory, `files-${slot}`) ||
    !['a', 'b'].includes(slot) ||
    readFileSync(path.join(directory, '.owner'), 'utf8') !==
      `encrypted-rehearsal:${run}`
  )
    throw new Error('UNSAFE_CLEANUP');
  if (!existsSync(target)) return;
  for (const name of readdirSync(target)) {
    if (!/^[a-f0-9]{64}\.bin$/.test(name))
      throw new Error('UNEXPECTED_RESTORED_FILE');
    unlinkSync(path.join(target, name));
  }
  rmdirSync(target);
}

try {
  before = originalCounts();
  phase = 'export';
  report.export = child('export', '-', key);
  report.exportProcessExitedBeforeRestore = true;
  for (const target of targets) {
    phase = `create-${target.slot}`;
    createDatabase(target, () => {
      created.push(target);
    });
    applyLocalSchema(target);
  }
  phase = 'reject-corrupted-archive';
  const initial = freshCounts(targets[0]);
  const wrongKey = randomBytes(32);
  try {
    child(
      'restore',
      'wrong-key',
      wrongKey,
      targets[0].url,
      'ARCHIVE_AUTHENTICATION_FAILED',
    );
  } finally {
    wrongKey.fill(0);
  }
  const envelope = JSON.parse(
    readFileSync(path.join(directory, 'archive.enc'), 'utf8'),
  );
  const bytes = Buffer.from(envelope.ciphertext, 'base64');
  bytes[0] ^= 1;
  envelope.ciphertext = bytes.toString('base64');
  writeFileSync(
    path.join(directory, 'tampered.enc'),
    JSON.stringify(envelope),
    { flag: 'wx' },
  );
  child(
    'restore',
    'tampered',
    key,
    targets[0].url,
    'ARCHIVE_AUTHENTICATION_FAILED',
  );
  if (
    freshCounts(targets[0]) !== initial ||
    existsSync(path.join(directory, 'files-wrong-key')) ||
    existsSync(path.join(directory, 'files-tampered'))
  ) {
    throw new Error('REJECTED_RESTORE_CHANGED_DATA');
  }
  report.invalidArchivesBlockedBeforeSideEffects = true;
  for (const target of targets) {
    phase = `restore-${target.slot}`;
    report.restores.push(child('restore', target.slot, key, target.url));
  }
  const [a, b] = report.restores;
  if (
    JSON.stringify(a.first.tables) !== JSON.stringify(b.first.tables) ||
    JSON.stringify(a.files) !== JSON.stringify(b.files)
  )
    throw new Error('INDEPENDENT_RESTORES_DIFFER');
  report.independentRestoresIdentical = true;
  passedChecks = true;
} catch {
  console.error(`Encrypted rehearsal failed: ${phase}`);
  failure = true;
} finally {
  key.fill(0);
  report.keyPersisted = false;
  let databasesRemoved = true;
  for (const target of created) {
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
      removeOwnFiles(target.slot);
    } catch {
      restoredFilesRemoved = false;
      failure = true;
    }
  }
  let originalCountsUnchanged = false;
  try {
    originalCountsUnchanged =
      before !== undefined &&
      JSON.stringify(originalCounts()) === JSON.stringify(before);
  } catch {
    failure = true;
  }
  if (!originalCountsUnchanged) failure = true;
  Object.assign(report, {
    databasesRemoved,
    restoredFilesRemoved,
    originalLocalCounts: before,
    originalCountsUnchanged,
    passed: passedChecks && !failure,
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
