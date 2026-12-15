// 실제 사용자·OAuth·DB·Storage에 접속하지 않는 이관 변환 계약 검사입니다.
import { describe, expect, it } from 'vitest';
import { buildMigrationDraft } from './buildMigrationDraft';
import { MigrationValidationError } from './schema';
import {
  id,
  created,
  captured,
  xSubject,
  options,
  fixture,
  type Fixture,
} from './syntheticFixture';

function expectFailure(input: unknown, code: string, config = options) {
  try {
    buildMigrationDraft(input, config);
  } catch (error) {
    expect(error).toBeInstanceOf(MigrationValidationError);
    expect((error as MigrationValidationError).code).toBe(code);
    return error as MigrationValidationError;
  }
  throw new Error('검증 오류가 필요한 입력을 허용했습니다.');
}

describe('합성 Supabase 투영의 Worker 변환 초안', () => {
  it('시간대 표기가 달라도 같은 시각의 요청 집계 키는 중복으로 본다', () => {
    const source = fixture();
    source.tables.community_rate_limits.push({
      ...source.tables.community_rate_limits[0],
      window_start: '2026-02-21T03:34:56.123456Z',
    });
    expectFailure(source, 'DUPLICATE_ROW');
  });

  it('익명 행을 제외하는 고유성 검사도 원래 입력 위치를 반환한다', () => {
    const source = fixture();
    source.tables.schedule_reviews.unshift({
      ...source.tables.schedule_reviews[0],
      id: id(26),
      user_id: null,
      author_name: '익명 사용자',
    });
    source.tables.schedule_reviews.push({
      ...source.tables.schedule_reviews[1],
      id: id(27),
    });
    expect(expectFailure(source, 'DUPLICATE_ROW').path).toBe(
      'tables.schedule_reviews[2]',
    );
  });

  it('검토 중 이의제기 오류도 원래 입력 위치를 반환한다', () => {
    const source = fixture();
    source.tables.content_appeals.reverse();
    source.tables.content_appeals[1].author_id = id(3);
    expect(expectFailure(source, 'INVALID_PENDING_APPEAL').path).toBe(
      'tables.content_appeals[1]',
    );
  });

  it('실패 위치는 출력 정렬 순서가 아닌 입력 행 번호를 가리킨다', () => {
    const source = fixture();
    source.users.reverse();
    source.users[2].banned_until = '2027-01-01T00:00:00Z';
    expect(expectFailure(source, 'INACTIVE_USER').path).toBe('users[2]');
  });

  it('요청 집계가 대상 DB 정수 범위를 넘으면 거절한다', () => {
    const source = fixture();
    source.tables.community_rate_limits[0].request_count = 2147483648;
    expectFailure(source, 'INVALID_INTEGER');
  });

  it('계정 식별자가 숫자로 잘못 변환된 입력은 거절한다', () => {
    const source = fixture();
    expectFailure(
      {
        ...source,
        identities: [
          { ...source.identities[0], provider_id: Number(xSubject) },
          ...source.identities.slice(1),
        ],
      },
      'INVALID_TEXT',
    );
  });

  it('정상 아바타 주소는 보존하고 실행 가능한 주소는 거절한다', () => {
    const source = fixture();
    source.users[0].image_url = 'https://avatar.example.test/qa.webp';
    expect(buildMigrationDraft(source, options).authUsers[0].image).toBe(
      source.users[0].image_url,
    );
    source.users[0].image_url = 'javascript:alert(1)';
    expectFailure(source, 'INVALID_IMAGE_URL');
  });

  it('이미 만료된 결과 안내도 기간을 새로 늘리거나 조용히 제거하지 않는다', () => {
    const source = fixture();
    source.tables.content_appeal_results[0].expires_at =
      '2026-12-14T00:00:00.123456Z';
    expect(
      buildMigrationDraft(source, options).tables.content_appeal_results,
    ).toEqual(source.tables.content_appeal_results);
  });

  it('기존 UUID·정밀한 날짜·연결을 보존하고 X 이름과 내부 이메일을 변환한다', () => {
    const source = fixture();
    const draft = buildMigrationDraft(source, options);
    expect(draft.summary).toEqual({
      users: 3,
      accounts: 3,
      guestbook: 3,
      reviews: 1,
      media: 3,
      mediaBytes: 12174,
    });
    expect(draft.authAccounts.find((row) => row.userId === id(1))).toEqual({
      id: `supabase:${id(11)}`,
      userId: id(1),
      accountId: xSubject,
      providerId: 'twitter',
      createdAt: created,
      updatedAt: created,
    });
    expect(draft.authUsers.find((row) => row.id === id(1))).toMatchObject({
      email: `x-${xSubject}@accounts.invalid`,
      emailVerified: false,
    });
    expect(draft.authUsers.find((row) => row.id === id(2))).toMatchObject({
      name: 'google QA',
      email: 'qa.google@example.test',
      emailVerified: true,
      createdAt: created,
    });
    expect(draft.authUsers.find((row) => row.id === id(3))).toMatchObject({
      email: 'kakao-12345678@accounts.invalid',
      emailVerified: false,
    });
    expect(draft.tables.guestbook_posts).toEqual(source.tables.guestbook_posts);
    expect(draft.tables.content_appeals).toEqual(source.tables.content_appeals);
    expect(draft.tables.content_appeal_results).toEqual(
      source.tables.content_appeal_results,
    );
    expect(draft.tables.community_media.map((row) => row.id).sort()).toEqual([
      id(31),
      id(32),
      id(33),
    ]);
    expect(draft.tables.community_rate_limits).toEqual(
      source.tables.community_rate_limits,
    );
    expect(draft.readyForImport).toBe(false);
    expect(draft.pendingChecks).toContain('RATE_LIMIT_POLICY_PENDING');
    expect(draft.pendingChecks).toContain(
      'FILE_HASH_AND_ACCESS_REHEARSAL_REQUIRED',
    );
    expect(draft).not.toHaveProperty('sessions');
  });

  it('입력 순서가 달라도 같은 초안을 만들고 원본을 바꾸지 않는다', () => {
    const source = fixture();
    const before = structuredClone(source);
    const shuffled = structuredClone(source);
    shuffled.users.reverse();
    shuffled.identities.reverse();
    for (const values of Object.values(shuffled.tables)) values.reverse();
    expect(buildMigrationDraft(shuffled, options)).toEqual(
      buildMigrationDraft(source, options),
    );
    expect(source).toEqual(before);
  });

  it('다른 제공자의 같은 subject를 병합하지 않는다', () => {
    const source = fixture();
    source.identities[2].provider_id = xSubject;
    source.identities[2].subject = xSubject;
    const draft = buildMigrationDraft(source, options);
    expect(draft.authUsers).toHaveLength(3);
    expect(draft.authUsers.find((row) => row.id === id(3))?.email).toBe(
      `kakao-${xSubject}@accounts.invalid`,
    );
  });

  it('중복 이메일을 발견해도 계정을 합치거나 이름으로 판단하지 않는다', () => {
    const source = fixture();
    source.users.push({
      ...source.users[1],
      id: id(4),
      email: 'qa.google@example.test',
    });
    source.identities.push({
      ...source.identities[1],
      id: id(14),
      user_id: id(4),
      provider_id: 'other-google-subject',
      subject: 'other-google-subject',
    });
    source.tables.profiles.push({ ...source.tables.profiles[1], id: id(4) });
    expectFailure(source, 'EMAIL_CONFLICT');
  });

  it('운영 앱과 다른 카카오 앱은 검토 표시가 있어도 막는다', () => {
    const config = structuredClone(options);
    config.providerContexts.kakao!.targetAppId = 'different-app';
    expectFailure(fixture(), 'KAKAO_APP_MISMATCH', config);
  });

  it('앱 문맥과 관리자 subject는 별도 확인이 필요하다', () => {
    const config = structuredClone(options);
    config.providerContexts.google!.reviewed = false;
    expectFailure(fixture(), 'PROVIDER_CONTEXT_UNREVIEWED', config);
    expectFailure(fixture(), 'ADMIN_NOT_APPROVED', {
      ...options,
      approvedAdminXSubjects: [],
    });
    const source = fixture();
    source.tables.admin_members[0].user_id = id(2);
    expectFailure(source, 'ADMIN_NOT_APPROVED');
  });

  it('세션·토큰이나 예상하지 않은 필드가 섞이면 값 없이 위치만 알린다', () => {
    const source = fixture();
    const secret = 'PRIVATE-SENTINEL-DO-NOT-COPY';
    const error = expectFailure(
      {
        ...source,
        users: [
          { ...source.users[0], access_token: secret },
          ...source.users.slice(1),
        ],
      },
      'UNEXPECTED_FIELDS',
    );
    expect(error.message).toBe('UNEXPECTED_FIELDS: users[0]');
    expect(error.message).not.toContain(secret);
    expect(error.message).not.toContain(source.users[0].id);
    expectFailure(
      { ...source, sessions: [{ token: secret }] },
      'UNEXPECTED_FIELDS',
    );
  });

  it.each([
    [
      '중복 사용자',
      'DUPLICATE_ROW',
      (s: Fixture) => {
        s.users.push({ ...s.users[0] });
      },
    ],
    [
      '중복 provider subject',
      'DUPLICATE_ROW',
      (s: Fixture) => {
        s.identities.push({ ...s.identities[0], id: id(90) });
      },
    ],
    [
      'provider subject 불일치',
      'INVALID_PROVIDER_SUBJECT',
      (s: Fixture) => {
        s.identities[0].subject = 'different';
      },
    ],
    [
      '사용자 없는 identity',
      'MISSING_USER',
      (s: Fixture) => {
        s.identities[0].user_id = id(999);
      },
    ],
    [
      '프로필 누락',
      'PROFILE_COVERAGE_MISMATCH',
      (s: Fixture) => {
        s.tables.profiles.pop();
      },
    ],
    [
      '공백 표시 이름',
      'MISSING_DISPLAY_NAME',
      (s: Fixture) => {
        s.tables.profiles[0].display_name = ' ';
      },
    ],
    [
      'identity 누락',
      'MISSING_IDENTITY',
      (s: Fixture) => {
        s.identities.pop();
      },
    ],
    [
      '현재 차단된 사용자',
      'INACTIVE_USER',
      (s: Fixture) => {
        s.users[0].banned_until = '2027-01-01T00:00:00Z';
      },
    ],
    [
      '삭제 표시 사용자',
      'INACTIVE_USER',
      (s: Fixture) => {
        s.users[0].deleted_at = created;
      },
    ],
    [
      '알 수 없는 일정',
      'UNKNOWN_SCHEDULE',
      (s: Fixture) => {
        s.tables.schedule_likes[0].schedule_id = 'missing-schedule';
      },
    ],
    [
      '중복 후기',
      'DUPLICATE_ROW',
      (s: Fixture) => {
        s.tables.schedule_reviews.push({
          ...s.tables.schedule_reviews[0],
          id: id(91),
        });
      },
    ],
    [
      '사용자 없는 글',
      'MISSING_USER',
      (s: Fixture) => {
        s.tables.guestbook_posts[0].user_id = id(999);
      },
    ],
    [
      '익명 이름 불일치',
      'ANONYMOUS_NAME_MISMATCH',
      (s: Fixture) => {
        s.tables.guestbook_posts[2].author_name = '과거 이름';
      },
    ],
    [
      '사진 부모 누락',
      'MISSING_CONTENT',
      (s: Fixture) => {
        s.tables.community_media[0].guestbook_post_id = id(999);
      },
    ],
    [
      '사진 부모 두 개',
      'INVALID_MEDIA_PARENT',
      (s: Fixture) => {
        s.tables.community_media[0].schedule_review_id = id(24);
      },
    ],
    [
      '사진 소유자 불일치',
      'MEDIA_OWNER_MISMATCH',
      (s: Fixture) => {
        s.tables.community_media[0].owner_id = id(3);
      },
    ],
    [
      '중복 사진 경로',
      'DUPLICATE_ROW',
      (s: Fixture) => {
        s.tables.community_media[0].object_path =
          s.tables.community_media[1].object_path;
      },
    ],
    [
      '신고 대상 누락',
      'MISSING_CONTENT',
      (s: Fixture) => {
        s.tables.content_reports[0].content_id = id(999);
      },
    ],
    [
      '이의제기 대상 누락',
      'MISSING_CONTENT',
      (s: Fixture) => {
        s.tables.content_appeals[1].content_id = id(999);
      },
    ],
    [
      '잘못된 이의제기 작성자',
      'INVALID_PENDING_APPEAL',
      (s: Fixture) => {
        s.tables.content_appeals[0].author_id = id(3);
      },
    ],
    [
      '사진 사용량 불일치',
      'MEDIA_USAGE_MISMATCH',
      (s: Fixture) => {
        s.tables.user_media_usage[0].bytes_used += 1;
      },
    ],
    [
      '사진 사용량 행 누락',
      'MISSING_MEDIA_USAGE',
      (s: Fixture) => {
        s.tables.user_media_usage.pop();
      },
    ],
    [
      '전역 사용량 불일치',
      'MEDIA_USAGE_MISMATCH',
      (s: Fixture) => {
        s.tables.community_settings[0].storage_used_bytes += 1;
      },
    ],
    [
      '설정 행 누락',
      'INVALID_SETTINGS',
      (s: Fixture) => {
        s.tables.community_settings = [];
      },
    ],
    [
      '계정 예약량 남음',
      'UPLOADS_IN_FLIGHT',
      (s: Fixture) => {
        s.tables.user_media_usage[0].images_reserved = 1;
      },
    ],
    [
      '진행 중 업로드',
      'UPLOADS_IN_FLIGHT',
      (s: Fixture) => {
        s.tables.media_quota_reservations.push({
          id: id(71),
          user_id: id(2),
          byte_size: 4058,
          created_at: created,
          expires_at: captured,
        });
      },
    ],
    [
      '삭제 처리 중 글',
      'CONTENT_PURGE_IN_PROGRESS',
      (s: Fixture) => {
        s.tables.guestbook_posts[0].status = 'purging';
      },
    ],
    [
      '마이크로초 단위 보존 기한 역전',
      'INVALID_RETENTION',
      (s: Fixture) => {
        s.tables.guestbook_posts[1].purge_after = '2026-12-01T00:00:00.123455Z';
      },
    ],
    [
      '잘못된 달력 날짜',
      'INVALID_TIMESTAMP',
      (s: Fixture) => {
        s.users[0].created_at = '2026-02-30T00:00:00Z';
      },
    ],
  ])('%s 입력을 거절한다', (_label, code, mutate) => {
    const source = fixture();
    mutate(source);
    expectFailure(source, code);
  });

  it('원본에 다중 제공자 연결이 생기면 정책 검토 전까지 중단한다', () => {
    const source = fixture();
    source.identities.push({
      ...source.identities[1],
      id: id(15),
      user_id: id(1),
      provider_id: 'another-google-subject',
      subject: 'another-google-subject',
    });
    expectFailure(source, 'MULTIPLE_IDENTITIES_UNSUPPORTED');
  });

  it('사진 네 장을 한 글에 연결하려 해도 일부를 버리지 않고 중단한다', () => {
    const source = fixture();
    for (let n = 34; n <= 36; n++) {
      source.tables.community_media.push({
        ...source.tables.community_media[0],
        id: id(n),
        object_path: `qa/extra-${n}.webp`,
      });
    }
    source.tables.user_media_usage[0].image_count = 5;
    source.tables.user_media_usage[0].bytes_used = 20290;
    source.tables.community_settings[0].storage_used_bytes = 24348;
    expectFailure(source, 'POST_IMAGE_LIMIT');
  });
});
