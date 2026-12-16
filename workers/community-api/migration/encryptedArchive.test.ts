import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  makeArchivePayload,
  safeObjectPath,
  validateArchivePayload,
} from './archivePayload';
import { openArchive, sealArchive } from './encryptedArchive';
import { fixture, options } from './syntheticFixture';

const sample = () => {
  const snapshot = fixture();
  const files = snapshot.tables.community_media.map((row, index) => ({
    objectPath: row.object_path,
    bytes: Buffer.alloc(row.byte_size, 73 + index),
  }));
  return makeArchivePayload(snapshot, files, options).payload;
};
const encode = (value: unknown) => Buffer.from(JSON.stringify(value));

describe('인증된 암호문과 이관 자료의 경계', () => {
  it('같은 자료·키도 서로 다른 암호문을 만들고 원문·사진을 복원한다', () => {
    const key = randomBytes(32);
    const payload = sample();
    const before = JSON.stringify(payload);
    const first = sealArchive(payload, key);
    const second = sealArchive(payload, key);
    expect(first.equals(second)).toBe(false);
    expect(first.includes(Buffer.from('보존할 본문'))).toBe(false);
    expect(first.includes(Buffer.from(key.toString('base64')))).toBe(false);
    const opened = openArchive(first, key);
    expect(opened).toEqual(payload);
    const verified = validateArchivePayload(opened, options);
    expect(verified.fileSummary.count).toBe(3);
    expect(verified.fileSummary.bytes).toBe(12174);
    expect(
      verified.files.every((file, index) =>
        file.bytes.equals(Buffer.alloc(4058, 73 + index)),
      ),
    ).toBe(true);
    expect(JSON.stringify(payload)).toBe(before);
  });

  it('다른 키로 복호화하지 못하며 키 값을 오류에 넣지 않는다', () => {
    const encrypted = sealArchive(sample(), randomBytes(32));
    expect(() => openArchive(encrypted, randomBytes(32))).toThrow(
      /^ARCHIVE_AUTHENTICATION_FAILED$/,
    );
  });

  it.each(['nonce', 'tag', 'ciphertext'])(
    '%s 변조를 인증 단계에서 차단한다',
    (field) => {
      const key = randomBytes(32);
      const envelope = JSON.parse(sealArchive(sample(), key).toString());
      const changed = Buffer.from(envelope[field], 'base64');
      changed[0] ^= 1;
      envelope[field] = changed.toString('base64');
      expect(() => openArchive(encode(envelope), key)).toThrow(
        /^ARCHIVE_AUTHENTICATION_FAILED$/,
      );
    },
  );

  it.each([0, 16, 31, 33])('길이 %i인 키를 거부한다', (size) => {
    expect(() => sealArchive({}, Buffer.alloc(size))).toThrow(
      /^ARCHIVE_KEY_INVALID$/,
    );
    expect(() => openArchive(Buffer.alloc(0), Buffer.alloc(size))).toThrow(
      /^ARCHIVE_KEY_INVALID$/,
    );
  });

  it.each([
    (x: Record<string, unknown>) => {
      x.version = 2;
    },
    (x: Record<string, unknown>) => {
      x.cipher = 'aes-256-cbc';
    },
    (x: Record<string, unknown>) => {
      x.extra = 'not allowed';
    },
    (x: Record<string, unknown>) => {
      delete x.tag;
    },
    (x: Record<string, unknown>) => {
      x.tag = 'not base64';
    },
    (x: Record<string, unknown>) => {
      x.nonce = '';
    },
  ])('형식·버전·허용 필드를 검사한다 (%#)', (change) => {
    const key = randomBytes(32);
    const envelope = JSON.parse(sealArchive({}, key).toString());
    change(envelope);
    expect(() => openArchive(encode(envelope), key)).toThrow(
      /^ARCHIVE_FORMAT_INVALID$/,
    );
  });

  it('잘린 파일과 지나치게 큰 입력을 파싱 전에 거부한다', () => {
    const key = randomBytes(32);
    const encrypted = sealArchive(sample(), key);
    expect(() => openArchive(encrypted.subarray(0, -8), key)).toThrow(
      /^ARCHIVE_FORMAT_INVALID$/,
    );
    expect(() => openArchive(Buffer.alloc(24 * 1024 * 1024), key)).toThrow(
      /^ARCHIVE_SIZE_LIMIT$/,
    );
    expect(() => sealArchive('x'.repeat(17 * 1024 * 1024), key)).toThrow(
      /^ARCHIVE_SIZE_LIMIT$/,
    );
  });

  it.each([
    '../escape',
    '/absolute.webp',
    'a/../b',
    'a/./b',
    'a//b',
    'C:/x',
    'a\\x',
    'a/%2e%2e/x',
    'https://example.test/image',
    '',
  ])('외부·상위·인코딩 경로를 거부한다 (%#)', (path) => {
    expect(safeObjectPath(path)).toBe(false);
    const payload = sample();
    payload.files[0].objectPath = path;
    expect(() => validateArchivePayload(payload, options)).toThrow(
      /^ARCHIVE_FILE_PATH_INVALID$/,
    );
  });

  it('파일 누락·추가·중복을 거부한다', () => {
    const missing = sample();
    missing.files.pop();
    expect(() => validateArchivePayload(missing, options)).toThrow(
      /^ARCHIVE_FILE_COVERAGE_MISMATCH$/,
    );
    const extra = sample();
    extra.files.push(extra.files[0]);
    expect(() => validateArchivePayload(extra, options)).toThrow(
      /^ARCHIVE_FILE_COVERAGE_MISMATCH$/,
    );
    const duplicate = sample();
    duplicate.files[1] = duplicate.files[0];
    expect(() => validateArchivePayload(duplicate, options)).toThrow(
      /^ARCHIVE_FILE_PATH_INVALID$/,
    );
  });

  it.each(['data', 'byteSize', 'sha256', 'objectPath'])(
    '사진 %s가 메타데이터와 다르면 거부한다',
    (field) => {
      const payload = sample();
      const file = payload.files[0] as unknown as Record<string, unknown>;
      file[field] =
        field === 'byteSize'
          ? 99
          : field === 'data'
            ? Buffer.alloc(4058, 74).toString('base64')
            : field === 'sha256'
              ? 'a'.repeat(64)
              : 'qa/unlisted.webp';
      expect(() => validateArchivePayload(payload, options)).toThrow(
        /^ARCHIVE_FILE_MISMATCH$/,
      );
    },
  );

  it('암호문에 관리자 정책·토큰을 넣거나 별도 정책 없이 복구하지 못한다', () => {
    const payload = sample();
    expect(() =>
      validateArchivePayload({ ...payload, options }, options),
    ).toThrow(/^UNEXPECTED_FIELDS:/);
    const token = structuredClone(payload);
    (token.snapshot as Record<string, unknown>).sessions = ['not allowed'];
    expect(() => validateArchivePayload(token, options)).toThrow(
      /^UNEXPECTED_FIELDS:/,
    );
    const policy = structuredClone(options);
    policy.approvedAdminXSubjects = [];
    expect(() => validateArchivePayload(payload, policy)).toThrow(
      /^ADMIN_NOT_APPROVED:/,
    );
  });
});
