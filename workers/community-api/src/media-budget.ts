import type { WorkerVariables } from './env';
import { MediaError } from './media';

/** 이 Worker를 통하는 모든 계정·익명 방문자의 R2 유료 작업 시도를 함께 셉니다. */
export type MediaBudgetOperation = 'read' | 'write';

/** 한국 시간 하루 기준입니다. 개인별 업로드 제한·전체 800MiB 제한과 별도로 적용합니다. */
export const DAILY_MEDIA_REQUEST_LIMITS = {
  read: 50_000,
  write: 1_000,
} as const;

/**
 * R2 호출 직전에 요청 한 건을 먼저 사용 처리합니다.
 * 한 SQL 문장의 조건부 증가로 동시 요청도 상한을 넘지 않으며, DB 시각으로 날짜를 정합니다.
 * 저장소 오류도 과금 대상일 수 있으므로 R2 호출 이후 실패해도 이 횟수는 돌려주지 않습니다.
 */
export async function consumeMediaRequestBudget(
  database: Pick<WorkerVariables['database'], 'query'>,
  operation: MediaBudgetOperation,
): Promise<void> {
  const limit = DAILY_MEDIA_REQUEST_LIMITS[operation];
  let count: number | undefined;
  try {
    const { rows } = await database.query<{ request_count: number }>(
      `
        insert into media_daily_usage (usage_day, operation, request_count)
        values (
          (statement_timestamp() at time zone 'Asia/Seoul')::date,
          $1,
          1
        )
        on conflict (usage_day, operation) do update
          set request_count = media_daily_usage.request_count + 1
          where media_daily_usage.request_count < $2
        returning request_count
      `,
      [operation, limit],
    );
    if (!rows.length) {
      throw new MediaError(
        429,
        operation === 'read'
          ? 'MEDIA_DAILY_READ_LIMIT_REACHED'
          : 'MEDIA_DAILY_WRITE_LIMIT_REACHED',
        operation === 'read'
          ? '오늘 사진 조회 한도에 도달했습니다. 한국 시간 자정 이후 다시 이용해 주세요.'
          : '오늘 사진 업로드 한도에 도달했습니다. 한국 시간 자정 이후 다시 이용해 주세요.',
      );
    }
    count = rows[0]?.request_count;
  } catch (error) {
    if (error instanceof MediaError) throw error;
    // 테이블 미적용·접속 장애 때 제한을 건너뛰지 않고 R2 호출 전에 중단합니다.
    throw new MediaError(
      503,
      'MEDIA_USAGE_UNAVAILABLE',
      '사진 사용량을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    );
  }

  if (!Number.isSafeInteger(count) || !count || count < 1 || count > limit) {
    throw new MediaError(
      503,
      'MEDIA_USAGE_UNAVAILABLE',
      '사진 사용량을 확인하지 못했습니다. 잠시 후 다시 시도해 주세요.',
    );
  }
}
