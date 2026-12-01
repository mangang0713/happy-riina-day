/**
 * GitHub Pages 기본 빌드는 기존 Supabase를 사용하고,
 * 로컬·스테이징 Worker 빌드만 새 백엔드에 연결합니다.
 */
export const isWorkerBackend =
  import.meta.env.MODE === 'worker' ||
  import.meta.env.MODE === 'worker-staging';
