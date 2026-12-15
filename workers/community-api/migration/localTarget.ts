/** 운영 주소·기존 로컬 DB를 받지 않는 합성 리허설 전용 경계입니다. */
export class RehearsalError extends Error {
  constructor(readonly code: string) {
    // 접속 문자열·원본 행·PostgreSQL 상세 오류는 메시지에 넣지 않습니다.
    super(code);
    this.name = 'RehearsalError';
  }
}

/** URL 대신 명시적 접속 옵션을 반환해 pg의 쿼리 옵션으로 호스트가 바뀌지 않게 합니다. */
export function localTarget(value: string) {
  try {
    const url = new URL(value);
    const database = url.pathname.slice(1);
    const match = /^happy_riina_day_migration_qa_([a-f0-9]{12})$/.exec(
      database,
    );
    if (
      !['postgres:', 'postgresql:'].includes(url.protocol) ||
      url.hostname !== '127.0.0.1' ||
      url.port !== '5433' ||
      decodeURIComponent(url.username) !== 'archive' ||
      decodeURIComponent(url.password) !== 'local-development-only' ||
      url.search ||
      url.hash ||
      !match
    ) {
      throw new RehearsalError('UNSAFE_LOCAL_TARGET');
    }
    return {
      config: {
        host: '127.0.0.1',
        port: 5433,
        user: 'archive',
        password: 'local-development-only',
        database,
        ssl: false as const,
        connectionTimeoutMillis: 5000,
        options: '-c search_path=public -c timezone=UTC',
        application_name: 'synthetic-migration-rehearsal',
      },
      marker: `migration-rehearsal:${match[1]}`,
    };
  } catch {
    throw new RehearsalError('UNSAFE_LOCAL_TARGET');
  }
}
