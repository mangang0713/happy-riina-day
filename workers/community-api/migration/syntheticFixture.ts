// DB·OAuth·사진 파일을 사용하지 않는 합성 이관 자료와 운영자 검토 옵션입니다.
import type { MigrationOptions } from './buildMigrationDraft';
import type {
  CommunityTables,
  RowOf,
  userShape,
  identityShape,
} from './schema';

const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const created = '2026-02-21T12:34:56.123456+09:00';
const captured = '2026-12-15T00:47:51.997298+00:00';
// Number로 변환하면 손상되는 ID를 사용해 소셜 계정 식별값을 문자열로 보존하는지 검사합니다.
const xSubject = '9007199254740993';
const providers = ['x', 'google', 'kakao'] as const;
const subjects = [xSubject, '109999999999999999999', '12345678'];
const options: MigrationOptions = {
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

type Fixture = {
  formatVersion: number;
  capturedAt: string;
  users: RowOf<typeof userShape>[];
  identities: RowOf<typeof identityShape>[];
  tables: CommunityTables;
};

function content(
  n: number,
  user: string | null,
): CommunityTables['guestbook_posts'][number] {
  return {
    id: id(n),
    user_id: user,
    author_name: user ? '작성 당시 이름' : '익명 사용자',
    body: '[QA] 보존할 본문입니다.',
    status: 'published',
    moderation_reason: null,
    hidden_at: null,
    purge_after: null,
    created_at: created,
    updated_at: created,
  };
}

/** 공개/숨김/익명 글과 후기·사진·처리 이력을 함께 가진 최소 투영 계약입니다. */
function fixture(): Fixture {
  return {
    formatVersion: 1,
    capturedAt: captured,
    users: providers.map((provider, i) => ({
      id: id(i + 1),
      email: provider === 'google' ? 'QA.Google@Example.test' : null,
      email_confirmed_at: provider === 'google' ? created : null,
      image_url: null,
      created_at: created,
      updated_at: null,
      deleted_at: null,
      banned_until: null,
    })),
    identities: providers.map((provider, i) => ({
      id: id(i + 11),
      user_id: id(i + 1),
      provider,
      provider_id: subjects[i],
      subject: subjects[i],
      created_at: null,
      updated_at: null,
    })),
    tables: {
      profiles: providers.map((provider, i) => ({
        id: id(i + 1),
        display_name: `${provider} QA`,
        community_terms_accepted_at: created,
        community_terms_version: '2026-10-19',
        created_at: created,
        updated_at: created,
      })),
      admin_members: [{ user_id: id(1), created_at: created }],
      community_settings: [
        {
          id: true,
          community_enabled: true,
          uploads_enabled: true,
          media_views_enabled: true,
          storage_limit_bytes: 838860800,
          storage_used_bytes: 12174,
          storage_reserved_bytes: 0,
          updated_at: created,
        },
      ],
      user_media_usage: [
        {
          user_id: id(2),
          image_count: 2,
          bytes_used: 8116,
          images_reserved: 0,
          bytes_reserved: 0,
          updated_at: created,
        },
        {
          user_id: id(3),
          image_count: 1,
          bytes_used: 4058,
          images_reserved: 0,
          bytes_reserved: 0,
          updated_at: created,
        },
      ],
      guestbook_posts: [
        content(21, id(2)),
        {
          ...content(22, id(2)),
          status: 'hidden',
          moderation_reason: '[QA] 숨김 사유',
          hidden_at: '2026-12-01T00:00:00.123456Z',
          purge_after: '2026-12-08T00:00:00.123456Z',
        },
        content(23, null),
      ],
      schedule_likes: [
        {
          id: id(25),
          user_id: id(2),
          schedule_id: 'schedule-2026-05-02-01',
          created_at: created,
        },
      ],
      schedule_reviews: [
        {
          ...content(24, id(3)),
          schedule_id: 'schedule-2026-05-02-01',
          rating: 5,
        },
      ],
      community_media: [
        {
          id: id(31),
          owner_id: id(2),
          guestbook_post_id: id(21),
          schedule_review_id: null,
          object_path: 'qa/source/public.webp',
          content_type: 'image/webp',
          byte_size: 4058,
          created_at: created,
        },
        {
          id: id(32),
          owner_id: id(2),
          guestbook_post_id: id(22),
          schedule_review_id: null,
          object_path: 'qa/source/hidden.webp',
          content_type: 'image/webp',
          byte_size: 4058,
          created_at: created,
        },
        {
          id: id(33),
          owner_id: id(3),
          guestbook_post_id: null,
          schedule_review_id: id(24),
          object_path: 'qa/source/review.webp',
          content_type: 'image/webp',
          byte_size: 4058,
          created_at: created,
        },
      ],
      content_reports: [
        {
          id: id(41),
          reporter_id: id(3),
          content_type: 'guestbook',
          content_id: id(21),
          reason: '[QA] 신고',
          details: null,
          target_excerpt: '[QA] 원문 일부',
          target_author: '작성 당시 이름',
          status: 'actioned',
          created_at: created,
        },
      ],
      media_quota_reservations: [],
      community_rate_limits: [
        {
          user_id: id(2),
          action: 'create-guestbook',
          window_start: created,
          request_count: 2,
        },
      ],
      community_public_rate_limits: [
        {
          ip_hash: 'qa-synthetic-hash',
          action: 'guestbook-read',
          window_start: created,
          request_count: 1,
        },
      ],
      content_appeals: [
        {
          id: id(61),
          content_type: 'guestbook',
          content_id: id(22),
          author_id: id(2),
          reason: '[QA] 검토 요청',
          status: 'pending',
          submitted_at: '2026-12-02T00:00:00.123456Z',
          decided_at: null,
          decision_reason: null,
        },
        {
          id: id(62),
          content_type: 'guestbook',
          content_id: id(21),
          author_id: id(2),
          reason: '[QA] 과거 요청',
          status: 'approved',
          submitted_at: created,
          decided_at: created,
          decision_reason: '[QA] 복원',
        },
      ],
      content_appeal_results: [
        {
          id: id(51),
          author_id: id(2),
          content_type: 'review',
          content_created_at: created,
          decision_reason: '[QA] 기각 사유',
          decided_at: '2026-12-13T00:00:00.123456Z',
          expires_at: '2026-12-20T00:00:00.123456Z',
        },
      ],
    },
  };
}

export { id, created, captured, xSubject, options, fixture };
export type { Fixture };
