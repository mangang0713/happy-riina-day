/** 합성 exporter와 독립 restorer의 실행 로직입니다. 운영 서비스에서는 사용하지 않습니다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeArchivePayload, validateArchivePayload } from './archivePayload';
import { openArchive, sealArchive } from './encryptedArchive';
import { rehearseLocalDraft } from './localRehearsal';
import { localTarget, RehearsalError } from './localTarget';
import { options } from './syntheticPolicy';

const sha256 = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');

/** 실행 표식·폴더 범위를 먼저 검사하고 임의 경로에 원문을 쓰지 않습니다. */
async function ownDirectory(directory: string) {
  const run = path.basename(directory);
  if (
    !/^[a-f0-9]{12}$/.test(run) ||
    path.resolve(directory) !==
      path.resolve(process.cwd(), '.wrangler/encrypted-rehearsal', run) ||
    (await readFile(path.join(directory, '.owner'), 'utf8')) !==
      `encrypted-rehearsal:${run}`
  ) {
    throw new RehearsalError('ARCHIVE_DIRECTORY_NOT_OWNED');
  }
}

export async function runArchivePhase(
  phase: string,
  directory: string,
  slot: string,
  key: Buffer,
) {
  await ownDirectory(directory);
  if (phase === 'export') {
    // 이 분기에서만 원본 합성 fixture와 이미지에 접근합니다. 복구 분기는 불러오지 않습니다.
    const { fixture } = await import('./syntheticFixture');
    const snapshot = fixture();
    const image = await readFile(path.resolve('qa-synthetic-20261030.webp'));
    if (
      image.length !== 4058 ||
      sha256(image) !==
        '715cd86d5c2b08805c4605bbb1df586694f6141a14d4119f4fd2716d456ab6d8'
    ) {
      // 정확한 합성 원본만 사용합니다. 실제 사용자 사진으로 자동 대체하지 않습니다.
      throw new RehearsalError('SYNTHETIC_IMAGE_MISMATCH');
    }
    const { payload, summary } = makeArchivePayload(
      snapshot,
      snapshot.tables.community_media.map((row) => ({
        objectPath: row.object_path,
        bytes: image,
      })),
      options,
    );
    const encrypted = sealArchive(payload, key);
    await writeFile(path.join(directory, 'archive.enc'), encrypted, {
      flag: 'wx',
      mode: 0o600,
    });
    return {
      scope: 'synthetic-only',
      summary,
      archiveBytes: encrypted.length,
      archiveSha256: sha256(encrypted),
      plaintextSnapshotWritten: false,
    };
  }
  if (
    phase !== 'restore' ||
    !['a', 'b', 'tampered', 'wrong-key'].includes(slot)
  ) {
    throw new RehearsalError('ARCHIVE_PHASE_INVALID');
  }
  const sourceImage = path.resolve('qa-synthetic-20261030.webp');
  const sourceFixture = fileURLToPath(
    new URL('./syntheticFixture.ts', import.meta.url),
  );
  if (
    !process.permission ||
    process.permission.has('fs.read', sourceImage) ||
    process.permission.has('fs.read', sourceFixture)
  ) {
    throw new RehearsalError('RESTORE_SOURCE_ACCESS_NOT_BLOCKED');
  }
  const filename = slot === 'tampered' ? 'tampered.enc' : 'archive.enc';
  const source = path.join(directory, filename);
  if ((await stat(source)).size > 23 * 1024 * 1024) {
    throw new RehearsalError('ARCHIVE_SIZE_LIMIT');
  }
  // 인증·본문·사진을 모두 검사한 뒤에만 DB 연결과 파일 생성을 진행합니다.
  const verified = validateArchivePayload(
    openArchive(await readFile(source), key),
    options,
  );
  const url = process.env.MIGRATION_TEST_DATABASE_URL ?? '';
  localTarget(url);
  const filesDirectory = path.join(directory, `files-${slot}`);
  await mkdir(filesDirectory); // 새 전용 폴더만 사용하며 기존 폴더는 재사용하지 않습니다.
  for (const file of verified.files) {
    // 원래 object_path를 실제 디스크 경로에 넣지 않고 해시 이름으로 보관합니다.
    await writeFile(
      path.join(filesDirectory, `${sha256(file.objectPath)}.bin`),
      file.bytes,
      { flag: 'wx', mode: 0o600 },
    );
  }
  for (const file of verified.files) {
    const restored = await readFile(
      path.join(filesDirectory, `${sha256(file.objectPath)}.bin`),
    );
    if (!restored.equals(file.bytes)) {
      throw new RehearsalError('RESTORED_FILE_MISMATCH');
    }
  }
  const first = await rehearseLocalDraft(verified.snapshot, options, url);
  const repeated = await rehearseLocalDraft(verified.snapshot, options, url);
  if (
    repeated.inserted !== 0 ||
    JSON.stringify(first.tables) !== JSON.stringify(repeated.tables)
  ) {
    throw new RehearsalError('RESTORED_ROWS_MISMATCH');
  }
  return {
    first,
    repeated,
    files: verified.fileSummary,
    filesByteCompared: true,
    originalFixtureRead: false,
    sourceImageRead: false,
    sourceReadPermissionDenied: true,
  };
}
