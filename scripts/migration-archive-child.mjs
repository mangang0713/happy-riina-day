/** 키를 익명 표준 입력으로 받아 한 단계만 실행하고 종료하는 별도 프로세스입니다. */
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Node 24의 TS 변환을 로컬 도구에서만 사용합니다. 확장자 없는 이 폴더의 import만 해석합니다.
const migrationRoot = new URL(
  '../workers/community-api/migration/',
  import.meta.url,
).href;
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (
      context.parentURL?.startsWith(migrationRoot) &&
      specifier.startsWith('.') &&
      !path.extname(specifier)
    ) {
      return nextResolve(`${specifier}.ts`, context);
    }
    return nextResolve(specifier, context);
  },
});
const key = readFileSync(0);
try {
  if (key.length !== 32) throw new Error('ARCHIVE_KEY_INVALID');
  const [phase, directory, slot] = process.argv.slice(2);
  const entry = ['collected-export', 'collected-restore'].includes(phase)
    ? (
        await import(
          '../workers/community-api/migration/collectedArchiveRehearsal.ts'
        )
      ).runCollectedArchivePhase
    : (await import('../workers/community-api/migration/archiveRehearsal.ts'))
        .runArchivePhase;
  const result = await entry(phase, directory, slot, key);
  process.stdout.write(JSON.stringify(result));
} catch (error) {
  const code = error?.code;
  process.stderr.write(
    typeof code === 'string' && /^[A-Z0-9_]+$/.test(code)
      ? code
      : 'ARCHIVE_PHASE_FAILED',
  );
  process.exitCode = 1;
} finally {
  key.fill(0);
}
