/** 두 로컬 리허설에서 공유하는 Docker DB 경계입니다. 운영 주소를 받지 않습니다. */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const root = fileURLToPath(new URL('../..', import.meta.url));
const container = 'happy-riina-day-local-postgres';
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
export const localSql = (database, query) =>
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
      database,
    ],
    query,
  );

/** DB 이름과 표식은 고정 접두사와 실행 난수로만 만듭니다. */
export function databaseIdentity(run) {
  if (!/^[a-f0-9]{12}$/.test(run)) throw new Error('INVALID_REHEARSAL_ID');
  const database = `happy_riina_day_migration_qa_${run}`;
  return {
    database,
    marker: `migration-rehearsal:${run}`,
    url: `postgresql://archive:local-development-only@127.0.0.1:5433/${database}`,
  };
}

function assertTarget(target) {
  const match = /^happy_riina_day_migration_qa_([a-f0-9]{12})$/.exec(
    target.database,
  );
  if (!match) throw new Error('UNSAFE_LOCAL_TARGET');
  const expected = databaseIdentity(match[1]);
  if (target.marker !== expected.marker || target.url !== expected.url)
    throw new Error('UNSAFE_LOCAL_TARGET');
}

export function createDatabase(target, onCreated = () => {}) {
  assertTarget(target);
  docker([
    'exec',
    container,
    'createdb',
    '-U',
    'archive',
    '-T',
    'template0',
    target.database,
  ]);
  // DB 생성 후 표식 저장이 실패해도 호출자가 남은 DB를 정리 실패로 기록할 수 있게 합니다.
  onCreated();
  localSql(
    'postgres',
    `comment on database "${target.database}" is '${target.marker}';`,
  );
}

export function applyLocalSchema(target) {
  assertTarget(target);
  for (const name of [
    '0001_better_auth.sql',
    '0002_community.sql',
    '0003_media_upload_reservations.sql',
    '0004_media_daily_usage.sql',
  ]) {
    localSql(
      target.database,
      readFileSync(
        path.join(root, 'workers/community-api/migrations', name),
        'utf8',
      ),
    );
  }
}

/** 자기 표식이 없으면 정리를 멈춥니다. 강제 종료·볼륨 삭제는 하지 않습니다. */
export function removeDatabase(target) {
  assertTarget(target);
  const marker = localSql(
    'postgres',
    `select shobj_description(oid, 'pg_database') from pg_database where datname = '${target.database}';`,
  );
  if (marker !== target.marker) throw new Error('DATABASE_OWNER_MISMATCH');
  docker(['exec', container, 'dropdb', '-U', 'archive', target.database]);
  if (
    localSql(
      'postgres',
      `select count(*) from pg_database where datname = '${target.database}';`,
    ) !== '0'
  )
    throw new Error('DATABASE_CLEANUP_FAILED');
}

/** 원래 개발 DB는 주요 건수만 읽습니다. 전체 내용의 해시 확인은 아닙니다. */
export const originalCounts = () =>
  JSON.parse(
    localSql(
      'happy_riina_day',
      `select jsonb_build_object(
  'users', (select count(*) from "user"), 'guestbook', (select count(*) from guestbook_posts),
  'reviews', (select count(*) from schedule_reviews), 'media', (select count(*) from community_media));`,
    ),
  );
