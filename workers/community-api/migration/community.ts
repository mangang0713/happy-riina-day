/** 글·사진·신고·이의제기 관계와 저장량을 대조하며 원본 상태를 바꾸지 않습니다. */
import {
  fail,
  compare,
  micros,
  assertUnique,
  type CommunityTables,
  type MigrationScalar,
  type TableName,
} from './schema';
type DataRow = Record<string, MigrationScalar>;

const composite: Partial<Record<TableName, string[]>> = {
  admin_members: ['user_id'],
  user_media_usage: ['user_id'],
  community_rate_limits: ['user_id', 'action', 'window_start'],
  community_public_rate_limits: ['ip_hash', 'action', 'window_start'],
};

export function validateCommunityTables(
  tables: CommunityTables,
  userIds: Set<string>,
  schedules: Set<string>,
) {
  for (const name of Object.keys(tables) as TableName[]) {
    const list = tables[name] as DataRow[];
    assertUnique(list, composite[name] ?? ['id'], `tables.${name}`);
    list.forEach((row, index) => {
      // 인증 연결뿐 아니라 글·신고·사진의 사용자 참조도 같은 기존 UUID로 유지합니다.
      for (const field of ['user_id', 'owner_id', 'reporter_id', 'author_id']) {
        const value = row[field];
        if (
          value !== undefined &&
          value !== null &&
          !userIds.has(value as string)
        ) {
          fail('MISSING_USER', `tables.${name}[${index}].${field}`);
        }
      }
      if ('schedule_id' in row && !schedules.has(row.schedule_id as string)) {
        fail('UNKNOWN_SCHEDULE', `tables.${name}[${index}].schedule_id`);
      }
    });
  }
  assertUnique(
    tables.schedule_likes,
    ['schedule_id', 'user_id'],
    'tables.schedule_likes',
  );
  assertUnique(
    tables.schedule_reviews,
    ['schedule_id', 'user_id'],
    'tables.schedule_reviews',
    (row) => row.user_id !== null,
  );
  assertUnique(
    tables.content_reports,
    ['reporter_id', 'content_type', 'content_id'],
    'tables.content_reports',
    (row) => row.reporter_id !== null,
  );

  const posts = new Map(tables.guestbook_posts.map((row) => [row.id, row]));
  const reviews = new Map(tables.schedule_reviews.map((row) => [row.id, row]));
  const findContent = (type: 'guestbook' | 'review', id: string) =>
    type === 'guestbook' ? posts.get(id) : reviews.get(id);
  for (const name of ['guestbook_posts', 'schedule_reviews'] as const) {
    tables[name].forEach((row, index) => {
      const path = `tables.${name}[${index}]`;
      if (row.status === 'purging') fail('CONTENT_PURGE_IN_PROGRESS', path);
      if (row.user_id === null && row.author_name !== '익명 사용자') {
        fail('ANONYMOUS_NAME_MISMATCH', path);
      }
      if (
        row.status === 'hidden' &&
        (!row.hidden_at ||
          !row.purge_after ||
          !row.moderation_reason ||
          micros(row.purge_after) < micros(row.hidden_at))
      ) {
        fail('INVALID_RETENTION', path);
      }
    });
  }
  assertUnique(
    tables.community_media,
    ['object_path'],
    'tables.community_media',
  );
  const parentCounts = new Map<string, number>();
  const owned = new Map<string, { images: number; bytes: number }>();
  tables.community_media.forEach((row, index) => {
    const path = `tables.community_media[${index}]`;
    if (
      (row.guestbook_post_id === null) ===
      (row.schedule_review_id === null)
    ) {
      fail('INVALID_MEDIA_PARENT', path);
    }
    const type = row.guestbook_post_id !== null ? 'guestbook' : 'review';
    const id = row.guestbook_post_id ?? row.schedule_review_id!;
    const parent = findContent(type, id);
    if (!parent) fail('MISSING_CONTENT', path);
    if (row.owner_id !== null && row.owner_id !== parent.user_id) {
      fail('MEDIA_OWNER_MISMATCH', path);
    }
    const parentKey = `${type}:${id}`;
    const count = (parentCounts.get(parentKey) ?? 0) + 1;
    if (count > 3) fail('POST_IMAGE_LIMIT', path);
    parentCounts.set(parentKey, count);
    if (row.owner_id !== null) {
      const total = owned.get(row.owner_id) ?? { images: 0, bytes: 0 };
      total.images += 1;
      total.bytes += row.byte_size;
      owned.set(row.owner_id, total);
    }
  });
  tables.content_reports.forEach((row, index) => {
    // 삭제된 원글의 스냅샷이 다시 살아나지 않도록 처리 완료 신고도 대상을 확인합니다.
    if (!findContent(row.content_type, row.content_id)) {
      fail('MISSING_CONTENT', `tables.content_reports[${index}]`);
    }
  });
  tables.content_appeals.forEach((row, index) => {
    if (!findContent(row.content_type, row.content_id)) {
      fail('MISSING_CONTENT', `tables.content_appeals[${index}]`);
    }
  });
  assertUnique(
    tables.content_appeals,
    ['content_type', 'content_id'],
    'tables.content_appeals',
    (row) => row.status === 'pending',
  );
  tables.content_appeals.forEach((row, index) => {
    if (row.status !== 'pending') return;
    const parent = findContent(row.content_type, row.content_id);
    if (
      !parent ||
      parent.status !== 'hidden' ||
      !row.author_id ||
      row.author_id !== parent.user_id ||
      row.decided_at !== null ||
      row.decision_reason !== null
    ) {
      fail('INVALID_PENDING_APPEAL', `tables.content_appeals[${index}]`);
    }
  });
  tables.content_appeal_results.forEach((row, index) => {
    if (micros(row.expires_at) < micros(row.decided_at)) {
      fail('INVALID_RETENTION', `tables.content_appeal_results[${index}]`);
    }
  });

  if (
    tables.community_settings.length !== 1 ||
    tables.community_settings[0].id !== true
  ) {
    fail('INVALID_SETTINGS', 'tables.community_settings');
  }
  const settings = tables.community_settings[0];
  if (
    tables.media_quota_reservations.length ||
    settings.storage_reserved_bytes
  ) {
    fail('UPLOADS_IN_FLIGHT', 'tables.media_quota_reservations');
  }
  const usage = new Map(
    tables.user_media_usage.map((row) => [row.user_id, row]),
  );
  for (const userId of owned.keys()) {
    if (!usage.has(userId)) {
      fail('MISSING_MEDIA_USAGE', 'tables.user_media_usage');
    }
  }
  tables.user_media_usage.forEach((row, index) => {
    if (row.images_reserved || row.bytes_reserved) {
      fail('UPLOADS_IN_FLIGHT', `tables.user_media_usage[${index}]`);
    }
    const actual = owned.get(row.user_id) ?? { images: 0, bytes: 0 };
    if (actual.images !== row.image_count || actual.bytes !== row.bytes_used) {
      fail('MEDIA_USAGE_MISMATCH', `tables.user_media_usage[${index}]`);
    }
  });
  const bytes = tables.community_media.reduce(
    (sum, row) => sum + row.byte_size,
    0,
  );
  if (
    !Number.isSafeInteger(bytes) ||
    bytes !== settings.storage_used_bytes ||
    bytes > settings.storage_limit_bytes
  ) {
    fail('MEDIA_USAGE_MISMATCH', 'tables.community_settings');
  }
  return bytes;
}

/** 모든 검사 후 새로 투영한 행만 정렬하므로 재실행 결과가 같고 원본 순서는 유지됩니다. */
export function sortValidatedTables(tables: CommunityTables): CommunityTables {
  for (const name of Object.keys(tables) as TableName[]) {
    const keys = composite[name] ?? ['id'];
    const key = (row: DataRow) =>
      JSON.stringify(keys.map((field) => row[field]));
    (tables[name] as DataRow[]).sort((a, b) => compare(key(a), key(b)));
  }
  return tables;
}
