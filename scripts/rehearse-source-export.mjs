/** 고정된 로컬 Docker의 새 DB에서 합성 SQL·사진 바이트를 검증하고 이 실행의 DB만 정리합니다. */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import {
  root,
  databaseIdentity,
  createDatabase,
  removeDatabase,
  originalCounts,
} from './lib/local-rehearsal-db.mjs';

const run = randomBytes(6).toString('hex');
const target = databaseIdentity(run);
const output = path.join(root, '.wrangler/source-sql-rehearsal', run);
const reportPath = path.join(output, 'report.json');
mkdirSync(output, { recursive: true });
let created = false;
let before;
let failed = false;
let phase = 'baseline';
try {
  before = originalCounts();
  phase = 'create-isolated-database';
  createDatabase(target, () => {
    created = true;
  });
  phase = 'source-sql-and-file-tests';
  const test = spawnSync(
    process.execPath,
    [
      path.join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      'workers/community-api/migration/sourceSql.integration.test.ts',
    ],
    {
      cwd: root,
      windowsHide: true,
      stdio: 'inherit',
      timeout: 120000,
      env: {
        ...process.env,
        MIGRATION_SOURCE_TEST_DATABASE_URL: target.url,
        MIGRATION_SOURCE_REHEARSAL_REPORT: reportPath,
      },
    },
  );
  if (test.error || test.status !== 0)
    throw new Error('SOURCE_SQL_TEST_FAILED');
} catch {
  console.error(`Source SQL rehearsal failed: ${phase}`);
  failed = true;
} finally {
  let cleanup = !created;
  let unchanged = false;
  try {
    if (created) {
      removeDatabase(target);
      cleanup = true;
    }
    unchanged =
      before !== undefined &&
      JSON.stringify(before) === JSON.stringify(originalCounts());
    if (!cleanup || !unchanged) throw new Error('CLEANUP_OR_BASELINE_FAILED');
  } catch {
    failed = true;
    console.error('Source SQL rehearsal cleanup or baseline check failed.');
  }
  let report = {};
  try {
    report = JSON.parse(readFileSync(reportPath, 'utf8'));
  } catch {
    /* 보고서가 없는 실패도 기록합니다. */
  }
  writeFileSync(
    reportPath,
    JSON.stringify(
      {
        ...report,
        passed: !failed,
        localDatabaseRemoved: cleanup,
        originalLocalCounts: before,
        originalCountsUnchanged: unchanged,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({
      passed: !failed,
      localDatabaseRemoved: cleanup,
      originalCountsUnchanged: unchanged,
      report: path.relative(root, reportPath),
    }),
  );
}
if (failed) process.exitCode = 1;
