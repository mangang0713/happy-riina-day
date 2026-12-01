import { afterEach, describe, expect, it, vi } from 'vitest';

describe('Worker administrator setup', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.resetModules();
  });

  it.each(['worker', 'worker-staging'])(
    'skips Supabase auto-claim in %s mode',
    async (mode) => {
      vi.stubEnv('MODE', mode);
      vi.resetModules();

      const { claimHessxlAdmin } = await import('./adminApi');

      await expect(claimHessxlAdmin()).resolves.toBe(false);
    },
  );
});
