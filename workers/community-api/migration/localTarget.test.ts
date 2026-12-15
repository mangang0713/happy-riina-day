import { describe, expect, it } from 'vitest';
import { localTarget } from './localTarget';

const url =
  'postgresql://archive:local-development-only@127.0.0.1:5433/happy_riina_day_migration_qa_012345abcdef';

describe('합성 리허설의 접속 대상 제한', () => {
  it('해당 실행의 전용 로컬 DB만 허용한다', () => {
    expect(localTarget(url).marker).toBe('migration-rehearsal:012345abcdef');
    expect(localTarget(url).config.database).toBe(
      'happy_riina_day_migration_qa_012345abcdef',
    );
    expect(
      localTarget(url.replace('postgresql:', 'postgres:')).config.ssl,
    ).toBe(false);
  });

  it.each([
    'not a connection string',
    url.replace('127.0.0.1', 'example.com'),
    url.replace('127.0.0.1', 'localhost'),
    url.replace('5433', '5432'),
    url.replace('archive:', 'postgres:'),
    url.replace('local-development-only', 'different-password'),
    url.replace('postgresql:', 'https:'),
    url.replace('happy_riina_day_migration_qa_012345abcdef', 'happy_riina_day'),
    url.replace(
      'happy_riina_day_migration_qa_012345abcdef',
      'happy_riina_day_staging',
    ),
    url.replace('012345abcdef', 'not-owned'),
    `${url}?host=remote.example.com`,
    `${url}?options=-c%20search_path=other`,
    `${url}#fragment`,
  ])('연결 전에 안전하지 않은 입력을 값 노출 없이 거부한다 (%#)', (input) => {
    expect(() => localTarget(input)).toThrow(/^UNSAFE_LOCAL_TARGET$/);
  });
});
