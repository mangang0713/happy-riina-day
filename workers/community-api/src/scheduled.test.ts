import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import worker, { app, scheduled } from './index';
import { createDatabase } from './database';
import { purgeExpiredCommunityContent } from './moderation';
import type { WorkerEnv } from './env';

// 실제 Neon·R2에 연결하지 않고 배포 진입점과 예약 작업의 연결·종료만 검사합니다.
vi.mock('./database', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./database')>()),
  createDatabase: vi.fn(),
}));
vi.mock('./moderation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./moderation')>()),
  purgeExpiredCommunityContent: vi.fn(),
}));

const end = vi.fn(async () => undefined);
const database = { end } as unknown as Pool;
const env = {
  MEDIA_BUCKET: {},
} as unknown as WorkerEnv;
const controller = { cron: '*/15 * * * *' } as ScheduledController;

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(createDatabase).mockReturnValue(database);
  vi.mocked(purgeExpiredCommunityContent).mockResolvedValue({
    purged: 0,
    waitingForAppeal: 0,
    failed: 0,
    appealResultsRemoved: 0,
  });
});

describe('Worker scheduled entrypoint', () => {
  it('exports the scheduled handler alongside the existing HTTP application', async () => {
    // 함수가 파일에 있는 것만으로는 부족하며 Cloudflare가 읽는 기본 객체에 포함돼야 합니다.
    expect(Reflect.get(worker, 'scheduled')).toBe(scheduled);
    expect(worker.fetch).toBe(app.fetch);
    const response = await worker.fetch(
      new Request('https://worker.test/health'),
      env,
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok' });
    expect(createDatabase).not.toHaveBeenCalled();
  });

  it('waits for expiry cleanup and then closes its database pool', async () => {
    let finishCleanup!: () => void;
    vi.mocked(purgeExpiredCommunityContent).mockReturnValueOnce(
      new Promise((resolve) => {
        finishCleanup = () =>
          resolve({
            purged: 0,
            waitingForAppeal: 0,
            failed: 0,
            appealResultsRemoved: 0,
          });
      }),
    );
    const running = scheduled(controller, env);
    expect(createDatabase).toHaveBeenCalledWith(env);
    expect(purgeExpiredCommunityContent).toHaveBeenCalledWith(
      database,
      env.MEDIA_BUCKET,
    );
    // 정리가 진행 중인 동안 연결을 닫지 않고, 완료된 뒤에만 반환하는지 확인합니다.
    expect(end).not.toHaveBeenCalled();
    finishCleanup();
    await running;
    expect(end).toHaveBeenCalledOnce();
  });

  it('closes its pool and propagates cleanup failure to the scheduler', async () => {
    const failure = new Error('mock cleanup failure');
    vi.mocked(purgeExpiredCommunityContent).mockRejectedValueOnce(failure);
    await expect(scheduled(controller, env)).rejects.toBe(failure);
    expect(end).toHaveBeenCalledOnce();
  });
});
