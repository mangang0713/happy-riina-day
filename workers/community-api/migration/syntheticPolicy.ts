/** 실제 운영자 승인과 무관한 합성 실행 정책입니다. 백업 파일 안에서는 읽지 않습니다. */
import type { MigrationOptions } from './buildMigrationDraft';

export const xSubject = '9007199254740993';
export const options: MigrationOptions = {
  providerContexts: {
    x: { sourceAppId: 'qa-x-app', targetAppId: 'qa-x-app', reviewed: true },
    google: {
      sourceAppId: 'qa-google-source',
      targetAppId: 'qa-google-target',
      reviewed: true,
    },
    kakao: {
      sourceAppId: 'qa-kakao-app',
      targetAppId: 'qa-kakao-app',
      reviewed: true,
    },
  },
  approvedAdminXSubjects: [xSubject],
  validScheduleIds: ['schedule-2026-05-02-01'],
};
