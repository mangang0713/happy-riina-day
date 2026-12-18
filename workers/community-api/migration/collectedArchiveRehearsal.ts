/** 합성 DB 조회 → HTTP 사진 수집 → 암호화와 독립 복구의 실행 단계입니다. */
import { createHash } from 'node:crypto';
import { mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  makeCollectedArchivePayload,
  validateCollectedArchivePayload,
} from './collectedArchive';
import { openArchive, sealArchive } from './encryptedArchive';
import { rehearseLocalDraft } from './localRehearsal';
import { localTarget, RehearsalError } from './localTarget';
import { options } from './syntheticPolicy';

const digest = (bytes: Buffer | string) =>
  createHash('sha256').update(bytes).digest('hex');

/** 실행 표식과 전용 출력 폴더를 검사합니다. */
async function ownedDirectory(directory: string) {
  const run = path.basename(directory);
  if (
    !/^[a-f0-9]{12}$/.test(run) ||
    path.resolve(directory) !==
      path.resolve('.wrangler/collected-archive-rehearsal', run) ||
    (await readFile(path.join(directory, '.owner'), 'utf8')) !==
      `collected-rehearsal:${run}`
  ) {
    throw new RehearsalError('COLLECTED_DIRECTORY_NOT_OWNED');
  }
}

/** 수집 전용 단계에서만 합성 원본과 loopback HTTP 서버를 준비합니다. */
async function collectAndEncrypt(directory: string, key: Buffer) {
  const { Client } = await import('pg');
  const { createServer } = await import('node:http');
  const { seedSyntheticSource } = await import('./sourceSqlFixture');
  const { exportSupabaseSnapshot } = await import('./supabaseExport');
  const { collectSourceFiles } = await import('./sourceFiles');
  const { createSourceHttpReader } = await import('./sourceHttpReader');
  const url = process.env.MIGRATION_SOURCE_TEST_DATABASE_URL ?? '';
  const target = localTarget(url);
  const seed = new Client(target.config);
  await seed.connect();
  try {
    await seedSyntheticSource(seed, url);
  } finally {
    await seed.end();
  }
  const snapshot = async () => {
    const db = new Client(target.config);
    try {
      await db.connect();
      return await exportSupabaseSnapshot(db, options);
    } finally {
      await db.end();
    }
  };
  const source = await snapshot();
  const image = await readFile(path.resolve('qa-synthetic-20261030.webp'));
  if (
    image.length !== 4058 ||
    digest(image) !==
      '715cd86d5c2b08805c4605bbb1df586694f6141a14d4119f4fd2716d456ab6d8'
  ) {
    throw new RehearsalError('SYNTHETIC_IMAGE_MISMATCH');
  }
  let requests = 0;
  const paths = new Set(
    source.objects.map(
      (object) =>
        `/storage/v1/object/community-images/${object.object_path.split('/').map(encodeURIComponent).join('/')}`,
    ),
  );
  const server = createServer((request, response) => {
    if (
      request.method !== 'GET' ||
      !paths.has(request.url ?? '') ||
      request.headers.apikey !== 'qa-collected-key'
    ) {
      response.writeHead(403);
      response.end();
      return;
    }
    requests++;
    response.writeHead(200, {
      'content-type': 'image/webp',
      'content-length': image.length,
      etag: `"${digest(image)}"`,
      'last-modified': 'Wed, 16 Dec 2026 12:00:00 GMT',
      'x-amz-version-id': 'qa-collected-version',
    });
    response.end(image);
  });
  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', () => {
        server.removeListener('error', reject);
        resolve();
      });
    });
    const address = server.address();
    if (!address || typeof address === 'string') {
      throw new RehearsalError('SYNTHETIC_HTTP_ADDRESS_INVALID');
    }
    const reader = createSourceHttpReader({
      endpoint: { localTestOrigin: `http://127.0.0.1:${address.port}` },
      getCredentials: () => ({ apiKey: 'qa-collected-key' }),
    });
    const collected = await collectSourceFiles(
      source,
      options,
      reader,
      snapshot,
    );
    try {
      const payload = makeCollectedArchivePayload(collected, options);
      const encrypted = sealArchive(payload, key);
      await writeFile(path.join(directory, 'archive.enc'), encrypted, {
        flag: 'wx',
        mode: 0o600,
      });
      // 올바른 키로 인증돼도 내용 검사에서 거절해야 하는 합성 실패 자료입니다.
      const badFiles = structuredClone(payload);
      badFiles.manifest[0].sha256 = '0'.repeat(64);
      await writeFile(
        path.join(directory, 'invalid-files.enc'),
        sealArchive(badFiles, key),
        { flag: 'wx', mode: 0o600 },
      );
      const badCapture = structuredClone(payload);
      badCapture.capture.snapshot.tables.guestbook_posts[0].body =
        '[QA] 캡처 이후 변경';
      await writeFile(
        path.join(directory, 'invalid-capture.enc'),
        sealArchive(badCapture, key),
        { flag: 'wx', mode: 0o600 },
      );
      return {
        summary: source.summary,
        files: collected.summary,
        captureSha256: collected.captureSha256,
        archiveBytes: encrypted.length,
        archiveSha256: digest(encrypted),
        httpRequests: requests,
        httpMetadataObjects: collected.manifest.filter(
          (entry) => entry.responseMetadata !== undefined,
        ).length,
      };
    } finally {
      collected.files.forEach((file) => file.bytes.fill(0));
    }
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    image.fill(0);
  }
}

/** 암호문 인증과 전체 내용 검사가 통과한 자료만 새 로컬 대상에 복구합니다. */
export async function runCollectedArchivePhase(
  phase: string,
  directory: string,
  slot: string,
  key: Buffer,
) {
  await ownedDirectory(directory);
  if (phase === 'collected-export' && slot === '-') {
    return collectAndEncrypt(directory, key);
  }
  if (
    phase !== 'collected-restore' ||
    ![
      'a',
      'b',
      'wrong-key',
      'tampered',
      'invalid-files',
      'invalid-capture',
    ].includes(slot)
  ) {
    throw new RehearsalError('COLLECTED_PHASE_INVALID');
  }
  for (const file of ['syntheticFixture.ts', 'sourceSqlFixture.ts']) {
    const source = fileURLToPath(new URL(`./${file}`, import.meta.url));
    if (!process.permission || process.permission.has('fs.read', source)) {
      throw new RehearsalError('RESTORE_SOURCE_ACCESS_NOT_BLOCKED');
    }
  }
  if (
    process.permission.has(
      'fs.read',
      path.resolve('qa-synthetic-20261030.webp'),
    )
  ) {
    throw new RehearsalError('RESTORE_SOURCE_ACCESS_NOT_BLOCKED');
  }
  const filename = ['tampered', 'invalid-files', 'invalid-capture'].includes(
    slot,
  )
    ? `${slot}.enc`
    : 'archive.enc';
  const archivePath = path.join(directory, filename);
  if ((await stat(archivePath)).size > 23 * 1024 * 1024) {
    throw new RehearsalError('ARCHIVE_SIZE_LIMIT');
  }
  const verified = validateCollectedArchivePayload(
    openArchive(await readFile(archivePath), key),
    options,
  );
  if (!['a', 'b'].includes(slot)) {
    throw new RehearsalError('INVALID_ARCHIVE_WAS_ACCEPTED');
  }
  const url = process.env.MIGRATION_TEST_DATABASE_URL ?? '';
  localTarget(url);
  const filesDirectory = path.join(directory, `files-${slot}`);
  await mkdir(filesDirectory);
  try {
    for (const file of verified.files) {
      const object = verified.manifest.find(
        (entry) => entry.media_id === file.mediaId,
      )!;
      const filename = path.join(
        filesDirectory,
        `${digest(object.object_path)}.bin`,
      );
      await writeFile(filename, file.bytes, { flag: 'wx', mode: 0o600 });
      if (!(await readFile(filename)).equals(file.bytes)) {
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
      captureSha256: verified.captureSha256,
      filesByteCompared: true,
      sourceReadPermissionDenied: true,
    };
  } finally {
    verified.files.forEach((file) => file.bytes.fill(0));
  }
}
