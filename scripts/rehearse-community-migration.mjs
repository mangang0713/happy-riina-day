/** 합성 자료 전용 로컬 DB를 만들고 검증 뒤 이 실행의 DB만 정리합니다. */
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import {
  root,
  databaseIdentity,
  createDatabase,
  applyLocalSchema,
  removeDatabase,
  originalCounts,
} from './lib/local-rehearsal-db.mjs';

process.chdir(root);
const run = randomBytes(6).toString('hex');
const target = databaseIdentity(run);
const output = path.join(root, '.wrangler', 'migration-rehearsal', run);
const reportPath = path.join(output, 'report.json');
let created = false;
let before;
let phase = 'baseline';
let failure = false;
mkdirSync(output, { recursive: true });
try {
  before = originalCounts();
  phase = 'create-isolated-database';
  createDatabase(target, () => {
    created = true;
  });
  phase = 'local-schema';
  applyLocalSchema(target);
  phase = 'synthetic-integration-tests';
  const test = spawnSync(
    process.execPath,
    [
      path.join(root, 'node_modules/vitest/vitest.mjs'),
      'run',
      'workers/community-api/migration/localRehearsal.integration.test.ts',
    ],
    {
      cwd: root,
      windowsHide: true,
      stdio: 'inherit',
      timeout: 120000,
      env: {
        ...process.env,
        MIGRATION_TEST_DATABASE_URL: target.url,
        MIGRATION_REHEARSAL_REPORT: reportPath,
      },
    },
  );
  if (test.error || test.status !== 0)
    throw new Error('INTEGRATION_TEST_FAILED');
} catch {
  // 하위 프로세스의 SQL 상세나 접속 문자열 대신 실패한 단계만 표시합니다.
  console.error(`Migration rehearsal failed: ${phase}`);
  failure = true;
} finally {
  let cleanup = !created;
  let originalCountsUnchanged = false;
  try {
    if (created) {
      removeDatabase(target);
      cleanup = true;
    }
    originalCountsUnchanged =
      before !== undefined &&
      JSON.stringify(before) === JSON.stringify(originalCounts());
    if (!cleanup || !originalCountsUnchanged)
      throw new Error('CLEANUP_OR_BASELINE_FAILED');
  } catch {
    console.error(
      'Migration rehearsal cleanup or baseline check failed; inspect the marked local QA database.',
    );
    failure = true;
  }
  const report = (() => {
    try {
      return JSON.parse(readFileSync(reportPath, 'utf8'));
    } catch {
      return {};
    }
  })();
  writeFileSync(
    reportPath,
    JSON.stringify(
      {
        ...report,
        localDatabaseRemoved: cleanup,
        originalLocalCounts: before,
        originalCountsUnchanged,
        passed: !failure,
      },
      null,
      2,
    ),
  );
  console.log(
    JSON.stringify({
      passed: !failure,
      localDatabaseRemoved: cleanup,
      originalCountsUnchanged,
      report: path.relative(root, reportPath),
    }),
  );
}
if (failure) process.exitCode = 1;
