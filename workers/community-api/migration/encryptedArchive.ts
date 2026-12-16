/** 합성 이관 자료용 암호화 포맷입니다. 키 보관·운영 내보내기와는 분리합니다. */
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { RehearsalError } from './localTarget';

// 대용량 운영 백업 포맷이 아닙니다. 파싱 전에 메모리 사용량을 제한합니다.
const maxPlaintext = 16 * 1024 * 1024;
const maxEnvelope = 23 * 1024 * 1024;
const aad = Buffer.from('happy-riina-day:synthetic-migration:v1:aes-256-gcm');

/** 잘못된 키·손상·인증 실패에 실제 키나 복호화 중간 자료를 포함하지 않습니다. */
function assertKey(key: Buffer) {
  if (!Buffer.isBuffer(key) || key.length !== 32) {
    throw new RehearsalError('ARCHIVE_KEY_INVALID');
  }
}

/** base64의 일부만 디코딩하거나 비정상 문자를 조용히 무시하지 않습니다. */
export function decodeBase64(value: unknown, maxBytes: number): Buffer {
  if (typeof value !== 'string' || value.length > Math.ceil(maxBytes / 3) * 4) {
    throw new RehearsalError('ARCHIVE_FORMAT_INVALID');
  }
  const result = Buffer.from(value, 'base64');
  if (result.length > maxBytes || result.toString('base64') !== value) {
    throw new RehearsalError('ARCHIVE_FORMAT_INVALID');
  }
  return result;
}

/** 매번 새 nonce를 사용합니다. 키는 결과 파일이나 결과 객체에 포함하지 않습니다. */
export function sealArchive(payload: unknown, key: Buffer): Buffer {
  assertKey(key);
  const serialized = JSON.stringify(payload);
  if (!serialized || Buffer.byteLength(serialized) > maxPlaintext) {
    throw new RehearsalError('ARCHIVE_SIZE_LIMIT');
  }
  const plaintext = Buffer.from(serialized);
  try {
    const nonce = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(aad);
    const ciphertext = Buffer.concat([
      cipher.update(plaintext),
      cipher.final(),
    ]);
    return Buffer.from(
      JSON.stringify({
        format: 'happy-riina-day-synthetic-archive',
        version: 1,
        cipher: 'aes-256-gcm',
        nonce: nonce.toString('base64'),
        tag: cipher.getAuthTag().toString('base64'),
        ciphertext: ciphertext.toString('base64'),
      }),
    );
  } finally {
    // JS 문자열·런타임 내부 복사본까지 완전 소거한다고 보장하지는 않습니다.
    plaintext.fill(0);
  }
}

/** 인증 태그가 통과한 뒤에만 JSON을 읽어 호출자에게 넘깁니다. */
export function openArchive(envelope: Buffer, key: Buffer): unknown {
  assertKey(key);
  if (!Buffer.isBuffer(envelope) || envelope.length > maxEnvelope) {
    throw new RehearsalError('ARCHIVE_SIZE_LIMIT');
  }
  let fields: Record<string, unknown>;
  let nonce: Buffer;
  let tag: Buffer;
  let ciphertext: Buffer;
  try {
    fields = JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(envelope),
    );
    const keys = ['format', 'version', 'cipher', 'nonce', 'tag', 'ciphertext'];
    if (
      !fields ||
      typeof fields !== 'object' ||
      Array.isArray(fields) ||
      Object.keys(fields).length !== keys.length ||
      keys.some((key) => !Object.hasOwn(fields, key)) ||
      fields.format !== 'happy-riina-day-synthetic-archive' ||
      fields.version !== 1 ||
      fields.cipher !== 'aes-256-gcm'
    ) {
      throw new Error('INVALID');
    }
    nonce = decodeBase64(fields.nonce, 12);
    tag = decodeBase64(fields.tag, 16);
    ciphertext = decodeBase64(fields.ciphertext, maxPlaintext);
    if (nonce.length !== 12 || tag.length !== 16 || !ciphertext.length) {
      throw new Error('INVALID');
    }
  } catch {
    throw new RehearsalError('ARCHIVE_FORMAT_INVALID');
  }
  let partial: Buffer | undefined;
  let plaintext: Buffer;
  try {
    const decipher = createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(aad);
    decipher.setAuthTag(tag);
    partial = decipher.update(ciphertext);
    plaintext = Buffer.concat([partial, decipher.final()]);
  } catch {
    throw new RehearsalError('ARCHIVE_AUTHENTICATION_FAILED');
  } finally {
    partial?.fill(0);
  }
  try {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(plaintext),
    );
  } catch {
    throw new RehearsalError('ARCHIVE_PAYLOAD_INVALID');
  } finally {
    plaintext.fill(0);
  }
}
