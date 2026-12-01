/** 사진별 새 토큰과 부분 실패 재시도가 본문·첨부 중복을 만들지 않는지 확인합니다. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { WorkerApiError } from './workerApi';
import {
  GuestbookPhotoUploadError,
  ScheduleReviewPhotoUploadError,
  resumeGuestbookPhotoUploads,
  saveGuestbookPost,
  saveScheduleReview,
} from './api';

const writes = vi.hoisted(() => ({
  createWorkerGuestbookPost: vi.fn(),
  editWorkerGuestbookPost: vi.fn(),
  createWorkerScheduleReview: vi.fn(),
  editWorkerScheduleReview: vi.fn(),
  uploadWorkerCommunityMedia: vi.fn(),
}));

// 네트워크·소셜 로그인 없이 Worker 모드의 화면 요청 흐름만 검증합니다.
vi.mock('./backendMode', () => ({ isWorkerBackend: true }));
vi.mock('../../lib/supabase/client', () => ({
  supabase: null,
  supabaseConfig: { isConfigured: false },
}));
vi.mock('../auth/workerAuthClient', () => ({ deleteWorkerAuthUser: vi.fn() }));
vi.mock('./workerCommunityWrites', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./workerCommunityWrites')>()),
  ...writes,
}));

// 파일 변환이 필요 없는 작은 모의 파일입니다. 이미지 형식 검사는 서버 테스트가 담당합니다.
function photo(name: string) {
  return new File(['qa-placeholder'], name, { type: 'image/webp' });
}

describe('Worker photo upload flow', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    writes.createWorkerGuestbookPost.mockResolvedValue({ id: 'qa-post' });
    writes.editWorkerScheduleReview.mockResolvedValue({ id: 'qa-review' });
    writes.uploadWorkerCommunityMedia.mockResolvedValue({
      mediaId: 'qa-media',
    });
  });

  it('uses a fresh token per attachment instead of reusing the post token', async () => {
    const files = [photo('first.webp'), photo('second.webp')];
    const freshToken = vi
      .fn()
      .mockResolvedValueOnce('photo-token-1')
      .mockResolvedValueOnce('photo-token-2');

    await saveGuestbookPost(
      'QA body',
      files,
      undefined,
      'post-token',
      freshToken,
    );

    expect(writes.createWorkerGuestbookPost).toHaveBeenCalledExactlyOnceWith(
      'QA body',
      'post-token',
    );
    expect(writes.uploadWorkerCommunityMedia.mock.calls).toEqual([
      [files[0], 'guestbook', 'qa-post', 'photo-token-1'],
      [files[1], 'guestbook', 'qa-post', 'photo-token-2'],
    ]);
    expect(freshToken).toHaveBeenCalledTimes(2);
  });

  it('resumes only remaining attachments after a partial upload failure', async () => {
    const files = [
      photo('first.webp'),
      photo('second.webp'),
      photo('third.webp'),
    ];
    let sequence = 0;
    const freshToken = vi.fn(async () => `photo-token-${++sequence}`);
    writes.uploadWorkerCommunityMedia
      .mockResolvedValueOnce({ mediaId: 'first-media' })
      .mockRejectedValueOnce(
        new WorkerApiError(
          'MEDIA_STORAGE_UNAVAILABLE',
          'QA storage failure',
          503,
        ),
      );

    const error: unknown = await saveGuestbookPost(
      'QA body',
      files,
      undefined,
      'post-token',
      freshToken,
    ).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(GuestbookPhotoUploadError);
    if (!(error instanceof GuestbookPhotoUploadError)) throw error;
    expect(error).toMatchObject({
      postId: 'qa-post',
      createdPost: true,
      uploadedPhotoCount: 1,
      totalPhotoCount: 3,
      code: 'MEDIA_STORAGE_UNAVAILABLE',
      status: 503,
    });

    // 폼이 전달받은 성공 수로 남은 파일만 재전송하는 흐름을 재현합니다.
    await resumeGuestbookPhotoUploads(
      files.slice(error.uploadedPhotoCount),
      error.postId,
      freshToken,
    );
    expect(writes.createWorkerGuestbookPost).toHaveBeenCalledTimes(1);
    expect(writes.editWorkerGuestbookPost).not.toHaveBeenCalled();
    expect(writes.uploadWorkerCommunityMedia.mock.calls).toEqual([
      [files[0], 'guestbook', 'qa-post', 'photo-token-1'],
      [files[1], 'guestbook', 'qa-post', 'photo-token-2'],
      [files[1], 'guestbook', 'qa-post', 'photo-token-3'],
      [files[2], 'guestbook', 'qa-post', 'photo-token-4'],
    ]);
  });

  it('keeps the saved post ID when no fresh token can be obtained', async () => {
    const freshToken = vi.fn().mockRejectedValue(new Error('QA token timeout'));

    await expect(
      saveGuestbookPost(
        'QA body',
        [photo('first.webp')],
        undefined,
        'post-token',
        freshToken,
      ),
    ).rejects.toMatchObject({
      postId: 'qa-post',
      createdPost: true,
      uploadedPhotoCount: 0,
      totalPhotoCount: 1,
      code: 'REQUEST_FAILED',
    });
    expect(writes.uploadWorkerCommunityMedia).not.toHaveBeenCalled();
    expect(writes.createWorkerGuestbookPost).toHaveBeenCalledTimes(1);
  });

  it('preserves the edited review and error details after photo verification fails', async () => {
    const files = [photo('first.webp'), photo('second.webp')];
    const freshToken = vi
      .fn()
      .mockResolvedValueOnce('photo-token-1')
      .mockResolvedValueOnce('photo-token-2');
    writes.uploadWorkerCommunityMedia
      .mockResolvedValueOnce({ mediaId: 'first-media' })
      .mockRejectedValueOnce(
        new WorkerApiError('BOT_CHECK_FAILED', 'QA bot check failure', 403),
      );

    const error: unknown = await saveScheduleReview(
      'qa-schedule',
      'QA review',
      5,
      files,
      'qa-review',
      'review-token',
      freshToken,
    ).catch((reason: unknown) => reason);
    expect(error).toBeInstanceOf(ScheduleReviewPhotoUploadError);
    expect(error).toMatchObject({
      reviewId: 'qa-review',
      uploadedPhotoCount: 1,
      totalPhotoCount: 2,
      code: 'BOT_CHECK_FAILED',
      status: 403,
    });
    expect(writes.editWorkerScheduleReview).toHaveBeenCalledExactlyOnceWith(
      'qa-schedule',
      'qa-review',
      'QA review',
      5,
      'review-token',
    );
    expect(writes.createWorkerScheduleReview).not.toHaveBeenCalled();
    expect(freshToken).toHaveBeenCalledTimes(2);
  });
});
