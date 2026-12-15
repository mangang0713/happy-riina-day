/** 합성 자료 전용 로컬 DB를 만들고 검증 뒤 이 실행의 DB만 정리합니다. */
import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
process.chdir(root);
const run = randomBytes(6).toString('hex');
const database = `happy_riina_day_migration_qa_${run}`;
const marker = `migration-rehearsal:${run}`;
const container = 'happy-riina-day-local-postgres';
const output = path.join(root, '.wrangler', 'migration-rehearsal', run);
const reportPath = path.join(output, 'report.json');
// 현재 Docker context/DOCKER_HOST가 원격을 가리키더라도 로컬 엔진만 사용합니다.
const daemon =
  process.platform === 'win32'
    ? 'npipe:////./pipe/docker_engine'
    : 'unix:///var/run/docker.sock';
const docker = (args, input) =>
  execFileSync('docker', ['--host', daemon, ...args], {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 60000,
    stdio: ['pipe', 'pipe', 'pipe'],
  }).trim();
const sql = (db, query) =>
  docker(
    [
      'exec',
      '-i',
      container,
      'psql',
      '-X',
      '-qAt',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'archive',
      '-d',
      db,
    ],
    query,
  );
// 원래 개발 DB는 주요 건수만 읽습니다. 내용·접속 비밀값은 보고서에 남기지 않습니다.
const baseline = () =>
  JSON.parse(
    sql(
      'happy_riina_day',
      `select jsonb_build_object(
  'users', (select count(*) from "user"),
  'guestbook', (select count(*) from guestbook_posts),
  'reviews', (select count(*) from schedule_reviews),
  'media', (select count(*) from community_media));`,
    ),
  );
let created = false;
let before;
let phase = 'baseline';
let failure = false;
mkdirSync(output, { recursive: true });
try {
  before = baseline();
  phase = 'create-isolated-database';
  // 실행 식별자는 고정 접두사+난수 hex라 SQL 식별자/리터럴로 안전하게 제한됩니다.
  docker([
    'exec',
    container,
    'createdb',
    '-U',
    'archive',
    '-T',
    'template0',
    database,
  ]);
  created = true;
  sql('postgres', `comment on database "${database}" is '${marker}';`);
  phase = 'local-schema';
  for (const name of [
    '0001_better_auth.sql',
    '0002_community.sql',
    '0003_media_upload_reservations.sql',
    '0004_media_daily_usage.sql',
  ]) {
    sql(
      database,
      readFileSync(
        path.join(root, 'workers/community-api/migrations', name),
        'utf8',
      ),
    );
  }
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
        MIGRATION_TEST_DATABASE_URL: `postgresql://archive:local-development-only@127.0.0.1:5433/${database}`,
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
      const owned = sql(
        'postgres',
        `select shobj_description(oid, 'pg_database') from pg_database where datname = '${database}';`,
      );
      if (owned !== marker) throw new Error('DATABASE_OWNER_MISMATCH');
      // 강제 종료·볼륨 삭제 없이 이 실행에서 만든 DB만 정리합니다.
      docker(['exec', container, 'dropdb', '-U', 'archive', database]);
      cleanup =
        sql(
          'postgres',
          `select count(*) from pg_database where datname = '${database}';`,
        ) === '0';
    }
    originalCountsUnchanged =
      before !== undefined &&
      JSON.stringify(before) === JSON.stringify(baseline());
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
