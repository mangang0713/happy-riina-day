import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { defineConfig, loadEnv } from 'vite';
import { fileURLToPath } from 'node:url';

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  const workerMode = mode === 'worker' || mode === 'worker-staging';
  // 스테이징이 루트 .env.local의 운영·로컬 키를 자동으로 가져오지 않게 합니다.
  const envDir =
    mode === 'worker-staging'
      ? fileURLToPath(
          new URL('./workers/community-api/staging/', import.meta.url),
        )
      : undefined;
  if (envDir) {
    const env = loadEnv(mode, envDir, 'VITE_');
    if (!env.VITE_TURNSTILE_SITE_KEY?.trim()) {
      throw new Error(
        '스테이징 Turnstile site key가 없습니다. workers/community-api/staging/.env.worker-staging.local에 VITE_TURNSTILE_SITE_KEY를 설정해 주세요.',
      );
    }
  }

  return {
    envDir,
    // GitHub Pages는 저장소 경로 아래에 배포하고, 로컬 개발은 기존 루트를 유지합니다.
    base: command === 'build' ? '/happy-riina-day/' : '/',
    plugins: [react(), tailwindcss()],
    // Worker 정적 번들에서는 Supabase SDK가 불필요하므로 비활성 대체 모듈로 연결합니다.
    resolve: {
      alias: workerMode
        ? [
            {
              find: '../../lib/supabase/client',
              replacement: fileURLToPath(
                new URL(
                  './src/lib/supabase/worker-disabled.ts',
                  import.meta.url,
                ),
              ),
            },
          ]
        : [],
    },
  };
});
