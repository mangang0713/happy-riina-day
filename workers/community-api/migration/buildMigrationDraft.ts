/** 합성 입력을 먼저 검증하는 순수 변환기입니다. 생성한 초안을 DB에 저장하는 기능은 없습니다. */
import {
  booleanValue,
  compare,
  assertUnique,
  fail,
  identityShape,
  micros,
  parseRow,
  parseTables,
  record,
  rows,
  text,
  timestamp,
  userShape,
  type CommunityTables,
  type RowOf,
  type SourceProvider,
} from './schema';
import { sortValidatedTables, validateCommunityTables } from './community';

/** 운영자가 별도로 대조한 앱 문맥과 관리자 X 계정만 승인된 연결로 사용합니다. */
export type MigrationOptions = {
  providerContexts: Partial<
    Record<
      SourceProvider,
      {
        sourceAppId: string;
        targetAppId: string;
        reviewed: boolean;
      }
    >
  >;
  approvedAdminXSubjects: readonly string[];
  validScheduleIds: readonly string[];
};

/** 기존 UUID·공개 이름과 인증용 이메일을 보존하는 Better Auth 사용자 행입니다. */
type AuthUserDraft = {
  id: string;
  name: string;
  email: string;
  emailVerified: boolean;
  image: string | null;
  createdAt: string;
  updatedAt: string;
};
/** 소셜 계정의 안정된 식별자를 연결하며 기존 OAuth 토큰은 포함하지 않는 행입니다. */
type AuthAccountDraft = {
  id: string;
  userId: string;
  accountId: string;
  providerId: 'google' | 'twitter' | 'kakao';
  createdAt: string;
  updatedAt: string;
};

/** 모든 행은 메모리 안의 검토 자료입니다. 파일 해시·실제 로그인·제한 정책이 남아 있어 실행 가능 판정은 내리지 않습니다. */
export type MigrationDraft = {
  formatVersion: 1;
  readyForImport: false;
  capturedAt: string;
  authUsers: AuthUserDraft[];
  authAccounts: AuthAccountDraft[];
  tables: CommunityTables;
  pendingChecks: readonly string[];
  summary: {
    users: number;
    accounts: number;
    guestbook: number;
    reviews: number;
    media: number;
    mediaBytes: number;
  };
};

/** 최소 투영을 검사한 뒤에만 변환하며 세션·비밀값을 출력에 포함하지 않습니다. */
export function buildMigrationDraft(
  input: unknown,
  options: MigrationOptions,
): MigrationDraft {
  const config = record(
    options,
    ['providerContexts', 'approvedAdminXSubjects', 'validScheduleIds'],
    'options',
  );
  const contexts = config.providerContexts;
  if (
    !contexts ||
    typeof contexts !== 'object' ||
    Array.isArray(contexts) ||
    Object.keys(contexts).some((key) => !['google', 'x', 'kakao'].includes(key))
  ) {
    fail('INVALID_PROVIDER_CONTEXTS', 'options.providerContexts');
  }
  const approvedAdmins = new Set(
    rows(config.approvedAdminXSubjects, 'options.approvedAdminXSubjects').map(
      (id, i) => text(1, 200)(id, `options.approvedAdminXSubjects[${i}]`),
    ),
  );
  const schedules = new Set(
    rows(config.validScheduleIds, 'options.validScheduleIds').map((id, i) =>
      text(1, 100)(id, `options.validScheduleIds[${i}]`),
    ),
  );
  const root = record(
    input,
    ['formatVersion', 'capturedAt', 'users', 'identities', 'tables'],
    'snapshot',
  );
  if (root.formatVersion !== 1) {
    fail('UNSUPPORTED_FORMAT_VERSION', 'formatVersion');
  }
  const capturedAt = timestamp(root.capturedAt, 'capturedAt');
  const users = rows(root.users, 'users').map((row, i) =>
    parseRow(row, userShape, `users[${i}]`),
  );
  const identities = rows(root.identities, 'identities').map((row, i) =>
    parseRow(row, identityShape, `identities[${i}]`),
  );
  const tables = parseTables(root.tables);
  assertUnique(users, ['id'], 'users');
  assertUnique(identities, ['id'], 'identities');
  assertUnique(identities, ['provider', 'provider_id'], 'identities');
  const userIds = new Set(users.map((row) => row.id));
  const bytes = validateCommunityTables(tables, userIds, schedules);
  const profiles = new Map(tables.profiles.map((row) => [row.id, row]));
  if (profiles.size !== users.length) {
    fail('PROFILE_COVERAGE_MISMATCH', 'tables.profiles');
  }
  const byUser = new Map<string, RowOf<typeof identityShape>>();
  identities.forEach((identity, index) => {
    const path = `identities[${index}]`;
    if (!userIds.has(identity.user_id)) fail('MISSING_USER', path);
    if (
      identity.subject !== identity.provider_id ||
      !/^[A-Za-z0-9_-]+$/.test(identity.provider_id)
    ) {
      fail('INVALID_PROVIDER_SUBJECT', path);
    }
    // 이번 원본은 계정당 한 연결입니다. 다중 연결 입력은 정책을 먼저 검토하도록 중단합니다.
    if (byUser.has(identity.user_id)) {
      fail('MULTIPLE_IDENTITIES_UNSUPPORTED', path);
    }
    const contextPath = `options.providerContexts.${identity.provider}`;
    const rawContext = Object.hasOwn(contexts, identity.provider)
      ? (contexts as Record<string, unknown>)[identity.provider]
      : undefined;
    if (!rawContext) fail('PROVIDER_CONTEXT_UNREVIEWED', contextPath);
    const context = parseRow(
      rawContext,
      {
        sourceAppId: text(1, 300),
        targetAppId: text(1, 300),
        reviewed: booleanValue,
      },
      contextPath,
    );
    if (
      context.reviewed !== true ||
      !context.sourceAppId.trim() ||
      !context.targetAppId.trim()
    ) {
      fail('PROVIDER_CONTEXT_UNREVIEWED', contextPath);
    }
    if (
      identity.provider === 'kakao' &&
      context.sourceAppId !== context.targetAppId
    ) {
      fail('KAKAO_APP_MISMATCH', 'options.providerContexts.kakao');
    }
    byUser.set(identity.user_id, identity);
  });
  const emails = new Set<string>();
  const authUsers: AuthUserDraft[] = users.map((user, index) => {
    const path = `users[${index}]`;
    const identity = byUser.get(user.id);
    const profile = profiles.get(user.id);
    if (!identity) fail('MISSING_IDENTITY', path);
    if (!profile || !profile.display_name.trim()) {
      fail('MISSING_DISPLAY_NAME', path);
    }
    if (
      user.deleted_at ||
      (user.banned_until && micros(user.banned_until) > micros(capturedAt))
    ) {
      fail('INACTIVE_USER', path);
    }
    const email =
      identity.provider === 'google'
        ? user.email?.trim().toLowerCase()
        : `${identity.provider}-${identity.provider_id}@accounts.invalid`;
    if (
      !email ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
      email.length > 254 ||
      (identity.provider === 'google' && email.endsWith('.invalid'))
    ) {
      fail('INVALID_EMAIL', path);
    }
    if (emails.has(email)) fail('EMAIL_CONFLICT', path);
    emails.add(email);
    if (user.image_url) {
      try {
        const image = new URL(user.image_url);
        if (
          !['http:', 'https:'].includes(image.protocol) ||
          image.username ||
          image.password
        ) {
          fail('INVALID_IMAGE_URL', `${path}.image_url`);
        }
      } catch {
        fail('INVALID_IMAGE_URL', `${path}.image_url`);
      }
    }
    return {
      id: user.id,
      name: profile.display_name,
      email,
      emailVerified:
        identity.provider === 'google' && user.email_confirmed_at !== null,
      image: user.image_url,
      createdAt: user.created_at,
      updatedAt: user.updated_at ?? user.created_at,
    };
  });
  tables.admin_members.forEach((admin, index) => {
    const identity = byUser.get(admin.user_id);
    if (
      !identity ||
      identity.provider !== 'x' ||
      !approvedAdmins.has(identity.provider_id)
    ) {
      fail('ADMIN_NOT_APPROVED', `tables.admin_members[${index}]`);
    }
  });
  const userMap = new Map(users.map((row) => [row.id, row]));
  const authAccounts: AuthAccountDraft[] = identities
    .map<AuthAccountDraft>((identity) => {
      const user = userMap.get(identity.user_id)!;
      return {
        id: `supabase:${identity.id}`,
        userId: user.id,
        accountId: identity.provider_id,
        providerId: identity.provider === 'x' ? 'twitter' : identity.provider,
        createdAt: identity.created_at ?? user.created_at,
        updatedAt: identity.updated_at ?? user.updated_at ?? user.created_at,
      };
    })
    .sort((a, b) => compare(a.id, b.id));
  return {
    formatVersion: 1,
    readyForImport: false,
    capturedAt,
    authUsers: authUsers.sort((a, b) => compare(a.id, b.id)),
    authAccounts,
    tables: sortValidatedTables(tables),
    pendingChecks: [
      'OAUTH_LOGIN_REHEARSAL_REQUIRED',
      'FILE_HASH_AND_ACCESS_REHEARSAL_REQUIRED',
      'RATE_LIMIT_POLICY_PENDING',
      'ENCRYPTED_EXPORT_AND_ISOLATED_TARGET_REQUIRED',
    ],
    summary: {
      users: authUsers.length,
      accounts: authAccounts.length,
      guestbook: tables.guestbook_posts.length,
      reviews: tables.schedule_reviews.length,
      media: tables.community_media.length,
      mediaBytes: bytes,
    },
  };
}
