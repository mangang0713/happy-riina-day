/** 파일을 다운로드하지 않고 같은 DB 스냅샷의 연결 사진 목록과 Storage 메타데이터를 대조합니다. */
import {
  booleanValue,
  fail,
  integer,
  parseRow,
  record,
  text,
  timestamp,
  uuid,
  type CommunityTables,
  type RowOf,
} from './schema';

const mimeTypes = ['image/jpeg', 'image/png', 'image/webp'];
const objectShape = {
  media_id: uuid,
  object_id: uuid,
  bucket_id: text(1, 100),
  object_path: text(1, 1024),
  // Storage는 JSON 문자열로 크기를 넘깁니다. 소수·지수·이미 손상된 숫자는 받아들이지 않습니다.
  byte_size: text(1, 16),
  content_type: text(1, 100),
  created_at: timestamp,
  updated_at: timestamp,
  is_versioned: booleanValue,
};
/** 암호화 목록에서도 조회된 객체의 동일한 허용 필드를 사용합니다. */
export const sourceMediaObjectFields = Object.keys(objectShape);

/** 상세 목록은 개인정보를 포함하는 메모리 자료이며 로그·공개 보고서에 넣지 않습니다. */
export type SourceMediaObject = Omit<RowOf<typeof objectShape>, 'byte_size'> & {
  byte_size: number;
};

/** 현재 private 버킷 정책과 달라졌다면 자동 수정하지 않고 내보내기를 중단합니다. */
function validateBucket(rows: unknown[]) {
  if (rows.length !== 1) fail('SOURCE_BUCKET_MISMATCH', 'storage.bucket');
  const bucket = record(
    rows[0],
    [
      'id',
      'public',
      'file_size_limit',
      'allowed_mime_types',
      'versioning_status',
    ],
    'storage.bucket',
  );
  if (
    bucket.id !== 'community-images' ||
    bucket.public !== false ||
    bucket.file_size_limit !== 1048576 ||
    bucket.versioning_status !== 'DISABLED' ||
    !Array.isArray(bucket.allowed_mime_types) ||
    bucket.allowed_mime_types.length !== mimeTypes.length ||
    !mimeTypes.every((mime) =>
      (bucket.allowed_mime_types as unknown[]).includes(mime),
    )
  ) {
    fail('SOURCE_BUCKET_MISMATCH', 'storage.bucket');
  }
}

/** 향후 파일 복사에서도 경로를 그대로 사용할 수 있는지 검사하고 임의로 정규화하지 않습니다. */
export function validateSourceObjectPath(path: string, at: string) {
  if (
    /[\\%?#:]/.test(path) ||
    [...path].some(
      (char) => char.charCodeAt(0) < 32 || char.charCodeAt(0) === 127,
    ) ||
    path.split('/').some((part) => !part || part === '.' || part === '..')
  ) {
    fail('SOURCE_OBJECT_PATH_REVIEW_REQUIRED', at);
  }
}

/** 숨긴 글의 사진도 포함하며 누락·중복·용량 차이는 부분 성공으로 처리하지 않습니다. */
export function validateSourceMedia(
  buckets: unknown[],
  rows: unknown[],
  media: CommunityTables['community_media'],
): SourceMediaObject[] {
  validateBucket(buckets);
  return validateSourceMediaObjects(rows, media);
}

/** 이미 조회한 목록도 파일 수집 전에 같은 관계·크기·경로 규칙으로 다시 확인합니다. */
export function validateSourceMediaObjects(
  rows: unknown[],
  media: CommunityTables['community_media'],
): SourceMediaObject[] {
  if (rows.length !== media.length) {
    fail('SOURCE_OBJECT_COVERAGE_MISMATCH', 'storage.objects');
  }
  const byMedia = new Map(media.map((row) => [row.id, row]));
  const seenMedia = new Set<string>();
  const seenObjects = new Set<string>();
  return rows.map((value, i) => {
    const path = `storage.objects[${i}]`;
    const row = parseRow(value, objectShape, path);
    const parent = byMedia.get(row.media_id);
    if (
      !parent ||
      seenMedia.has(row.media_id) ||
      seenObjects.has(row.object_id) ||
      row.bucket_id !== 'community-images' ||
      row.object_path !== parent.object_path ||
      row.content_type !== parent.content_type ||
      row.is_versioned ||
      !/^[1-9]\d*$/.test(row.byte_size)
    ) {
      fail('SOURCE_OBJECT_MISMATCH', path);
    }
    const bytes = integer(1, 1048576)(
      Number(row.byte_size),
      `${path}.byte_size`,
    );
    if (bytes !== parent.byte_size) fail('SOURCE_OBJECT_SIZE_MISMATCH', path);
    validateSourceObjectPath(row.object_path, `${path}.object_path`);
    seenMedia.add(row.media_id);
    seenObjects.add(row.object_id);
    return { ...row, byte_size: bytes };
  });
}
