# Supabase 실제 내보내기 범위와 복구 키 보관안

상태: **검토용 실행 기준안, 2026-12-16**. 코드의 허용 필드와 읽기 전용으로 확인한 [12/15 원본 기준선](source-inventory-20261215.md)을 바탕으로 작성했습니다. 이 문서는 실제 자료 내보내기·키 생성·운영 변경을 실행하거나 승인한 기록이 아닙니다.

## 1. 목적과 현재 경계

기존 계정·작성자 연결·글·후기·사진·신고·이의제기를 새 백엔드에서 보존할 수 있는지 **별도 비공개 대상**에서 시험하는 것이 첫 목적입니다. 원본은 Supabase 프로젝트 `egeehlsxsibewarlvjhw`이며 계속 운영 원본으로 유지합니다. 기존 Worker QA 스테이징 계정과 섞거나 공개 사이트의 쓰기 원본을 바꾸지 않습니다.

현재 구현은 [합성 변환·암호화 리허설과 읽기 전용 조회·사진 검사 모듈](../../workers/community-api/migration/README.md)입니다. `exportSupabaseSnapshot`의 최소 필드·14개 표·연결 사진 목록을 가짜 응답과 별도 합성 PostgreSQL의 실제 SQL 실행으로 검증했습니다. 합성 사진 3장·12,174바이트의 복사·SHA-256·손상 거부·수집 중 메타데이터 변경 감지도 확인했습니다. **운영 DB 접속, 실제 자료 내보내기·외부 파일 다운로드·운영 대상 importer는 연결하지 않았습니다.** `migration:archive:test`는 합성 fixture·지정된 WebP만 사용하고 종료할 때 키를 폐기합니다. 로컬 DB 주소 제한을 풀어 운영으로 사용하는 방식도 택하지 않습니다. 보관함 자동 연동은 사용자 요청으로 보류했습니다.

이 기준안의 아카이브는 자체 백엔드 이관용 자료이며 Supabase 서비스 전체를 그대로 재구성하는 백업이 아닙니다. 실제 자료용 포맷/버전·keyId·검증 규칙을 별도로 정의해야 하며, 합성 전용 표시나 검사만 제거해 실제 자료를 넣지 않습니다.

12/15 원본 조회에서 사용자/identity/프로필 각각 4, 방명록 7, 후기 1, 사진 4장·11,987바이트를 확인했습니다. 이는 당시 기준선이며 현재 건수로 고정하거나 누락을 무시하는 기준으로 쓰지 않습니다. 최초 실제 실행 직전에 다시 집계합니다.

## 2. 내보낼 항목: 최소 허용 필드

원본 전체 덤프나 `select *`를 사용하지 않습니다. 아래 이름의 최소 투영만 메모리에서 만들고, 날짜는 시간대와 마이크로초를 보존하는 PostgreSQL JSON/text 표현을 사용합니다. UUID·provider ID를 숫자나 새 ID로 바꾸지 않습니다. 빈 표도 배열로 명시하며 모르는 필드를 자동 추가하지 않습니다.

### 계정: auth 원본 전체가 아닌 투영

| 투영 | 필드 | 용도·제한 |
|---|---|---|
| users | `id`, `email`, `email_confirmed_at`, `image_url`, `created_at`, `updated_at`, `deleted_at`, `banned_until` | 기존 UUID·생성 시각·활성 상태 보존. 이메일/확인 시각은 새 인증에서 필요한 Google 계정만 원문에서 선택하고 X/Kakao는 null로 최소화하는 안. 공개 이름은 profiles에서 읽음 |
| identities | `id`, `user_id`, `provider`, `provider_id`, `subject`, `created_at`, `updated_at` | `subject`는 `identity_data.sub`의 문자열 투영. 내부 UUID인 identity.id와 구별하고 provider_id/sub 일치·앱 문맥을 재검사 |

`image_url`은 실제 auth.users 컬럼이 아닙니다. 현재 화면은 `raw_user_meta_data`의 `avatar_url` → `picture` → `profile_image_url` 중 비어 있지 않은 첫 값을 사용합니다(`src/features/auth/AuthProvider.tsx`). 조회 모듈도 이 세 후보 문자열만 읽고 같은 trim·우선순위로 **공개 프로필 URL 하나만** 최종 투영합니다. 허용한 제공자 호스트의 HTTPS 주소만 받으며 인증 정보·쿼리·fragment·불명확한 호스트는 중단합니다. 실제 provider별 URL이 이 조건에 맞는지는 운영 조회 전에 별도 확인해야 합니다. 임의로 주소를 자르거나 다른 사진으로 대체하지 않습니다. 메타데이터 전체는 조회·복사하지 않습니다.

X/Kakao 이메일·확인 시각은 조회 SQL에서 null로 제외하며 현재 변환기는 provider의 안정된 ID로 내부용 `.invalid` 주소를 만듭니다. 연락처 이메일 보존이 필요한 다른 기능이 생겼다면 먼저 범위를 재검토하며 이름/이메일로 계정을 병합하지 않습니다. deleted_at이 있거나 현재 차단된 계정, 다중 identity 등 현재 변환기가 지원하지 않는 상태는 자동 누락시키지 않고 중단합니다.

### 커뮤니티 14개 표

아래 공통 표기는 문서 편의이며 실제 배열에는 각 필드를 모두 명시합니다.

- `날짜`: `created_at`, `updated_at`.
- `글 공통`: `id`, `user_id`, `author_name`, `body`, `status`, `moderation_reason`, `hidden_at`, `purge_after`, 날짜.
- `대상`: `content_type`, `content_id`.

| 표 | 정확한 허용 필드 |
|---|---|
| profiles | `id`, `display_name`, `community_terms_accepted_at`, `community_terms_version`, 날짜 |
| admin_members | `user_id`, `created_at` |
| community_settings | `id`, `community_enabled`, `uploads_enabled`, `media_views_enabled`, `storage_limit_bytes`, `storage_used_bytes`, `storage_reserved_bytes`, `updated_at` |
| user_media_usage | `user_id`, `image_count`, `bytes_used`, `images_reserved`, `bytes_reserved`, `updated_at` |
| guestbook_posts | 글 공통 |
| schedule_likes | `id`, `schedule_id`, `user_id`, `created_at` |
| schedule_reviews | 글 공통, `schedule_id`, `rating` |
| community_media | `id`, `owner_id`, `guestbook_post_id`, `schedule_review_id`, `object_path`, `content_type`, `byte_size`, `created_at` |
| content_reports | `id`, `reporter_id`, 대상, `reason`, `details`, `target_excerpt`, `target_author`, `status`, `created_at` |
| media_quota_reservations | `id`, `user_id`, `byte_size`, `created_at`, `expires_at` |
| community_rate_limits | `user_id`, `action`, `window_start`, `request_count` |
| community_public_rate_limits | `ip_hash`, `action`, `window_start`, `request_count` |
| content_appeals | `id`, 대상, `author_id`, `reason`, `status`, `submitted_at`, `decided_at`, `decision_reason` |
| content_appeal_results | `id`, `author_id`, `content_type`, `content_created_at`, `decision_reason`, `decided_at`, `expires_at` |

계약 기준은 [schema.ts](../../workers/community-api/migration/schema.ts)의 `userShape`, `identityShape`, `tableShapes`입니다. 조회 모듈은 커뮤니티 14개 표의 컬럼 이름을 실제 조회 결과와 대조하도록 구현했습니다. 가짜 응답에서는 누락·추가·중복 거부를 확인했으며 운영 원본의 SQL 실행 결과는 아직 아닙니다.

보존 조건:

- 익명 작성자 연결 null, 원래 본문/작성 당시 이름/동의 버전, 숨김 사유·기한·이의제기/처리 결과는 보존합니다. 만료된 원문을 자동 삭제하거나 기한을 새로 시작하지 않습니다.
- 처리 완료 신고/이의제기의 원글이 없으면 현재 변환기는 중단합니다. 삭제된 본문을 스냅샷에서 되살리거나 해당 이력을 몰래 버리는 대신 처리 기준을 먼저 정해야 합니다.
- 예약 행·계정/전역 예약량은 모두 0이어야 합니다. 원본에 없는 Worker 예약 필드 3개를 추정하지 않습니다. 진행 중 업로드나 `purging` 상태가 있으면 기다리거나 원인을 확인하며 이 작업으로 purge하지 않습니다.
- 기존 시간별 요청 제한 기록은 암호화된 원본 보존 범위에 포함하되 **새 운영 제한으로 그대로 활성화하는 정책은 미확정**입니다. IP 해시의 키·action·시간 창이 달라질 수 있으므로 자동 적용하지 않습니다. 새 `media_daily_usage`는 원본에 없으며 임의 초기화/복제하지 않습니다. 이전 파일 복사에 사용된 요청도 별도로 기록해 사용량을 숨기지 않아야 합니다.

### 사진 파일과 파일 목록

private `community-images`에서 `community_media.object_path`로 연결된 **현재 파일 바이트**만 대상입니다. Storage 테이블·버킷 전체를 덤프하거나 미연결 파일을 자동 다운로드/삭제하지 않습니다. 숨김 자료의 연결 사진도 관계와 원래 보존 기한을 함께 유지합니다.

암호화된 파일 목록은 미디어 ID·버킷 이름·원본 경로·content type·실측 byte size·SHA-256을 포함합니다. 비교에 필요한 Storage 생성/수정 시각과 응답 ETag/version이 실제 제공되면 함께 기록하되, 그 값만으로 바이트 동일성을 대신하지 않습니다. 서명 URL·요청 Authorization 헤더·Storage 메타데이터 전체는 넣지 않습니다. 상세 파일 경로와 사용자 식별값은 Git·Notion·공개 보고서로 출력하지 않습니다.

현재 사진 수집 모듈은 주입한 바이트 읽기 함수와 새 원본 조회 함수만 사용합니다. 연결 경로만 순서대로 읽어 크기·기존 Worker의 이미지 서명·SHA-256을 검사하고, 수집 후 새 DB/Storage 행과 비교합니다. 상세 목록에는 조회한 생성/수정 시각을 포함하지만 ETag/version은 아직 외부 응답에서 받지 않으므로 만들어 넣지 않습니다. 사진 최대 128개·총 16MiB의 메모리 시험 도구이며 실제 대용량 내보내기나 DB/Storage 원자적 스냅샷을 제공하는 기능은 아닙니다.

DB 백업에는 Storage의 실제 파일이 들어 있지 않으므로 DB와 파일 목록/바이트를 함께 보존해야 합니다. [Supabase Database Backups](https://supabase.com/docs/guides/platform/backups)

정적 일정·장소·곡·공식/X 게시물 연결은 Git의 코드 커밋으로 참조합니다. 공개 데이터 파일을 중복해서 사용자 자료 백업에 넣지 않으며, 실제 일정 브랜치의 확정 커밋을 `validScheduleIds` 검토 기준으로 명시합니다.

## 3. 제외할 항목

- Supabase 세션·refresh token·OAuth access/refresh/id token·사용자 비밀번호 해시·인증/초대/OTP/복구 토큰·MFA 비밀값.
- auth.users/identities의 전체 raw metadata·전체 identity_data·로그인 이력·IP/기기/브라우저 보안 로그.
- Supabase service role/secret key·DB 암호·CLI PAT·JWT 서명 비밀값·Vault/Edge Function secret.
- Cloudflare API token·R2 자격 증명·OAuth client secret·Turnstile secret·Better Auth 암호화/서명 secret.
- 기존 처리 서비스의 내부 관리 테이블·권한/소유 역할·확장 스키마·네트워크 설정·원본 RLS/RPC의 실행 권한 덤프.

소셜 로그인의 새 세션과 필요한 서버 비밀값은 별도 비밀 저장소에서 준비합니다. 백업에는 필요한 **버전 참조**만 기록하며 실제 비밀값은 섞지 않습니다. 기존 로그인 세션을 복구한다는 약속을 하지 않습니다. 스키마/RLS/RPC의 구현 기록은 기존 Git·Notion에 보존합니다.

## 4. 첫 실제 내보내기의 일관성·중단 조건

1. **읽기 전용 준비:** 실제 source 프로젝트·허용 표/파일·키·대상/기간을 확인한 뒤 실행 범위를 승인받습니다. 기존 자격 증명은 로컬 비밀 입력으로만 받고 문서·채팅·명령 인자에 넣지 않습니다. 새 역할/유료 자원 생성이나 운영 스위치 변경은 포함하지 않습니다.
2. **DB 시점 고정:** 한 read-only Repeatable Read 트랜잭션에서 계정·14개 표·파일 목록용 메타데이터를 투영합니다. 첫 데이터 조회로 정해진 DB 스냅샷과 서버 기준 시각을 함께 남깁니다. 쿼리 결과를 콘솔/SQL Editor에 평문으로 출력하는 방식은 사용하지 않습니다. PostgreSQL의 Repeatable Read는 트랜잭션의 후속 조회가 같은 DB 스냅샷을 보도록 합니다. [PostgreSQL 문서](https://www.postgresql.org/docs/17/transaction-iso.html#XACT-REPEATABLE-READ)
3. **사진 대조:** 제한된 동시 요청·총 바이트·재시도 상한 아래 선택한 사진을 읽고 SHA-256·크기를 계산합니다. DB와 Storage 바이트는 같은 원자적 스냅샷이 아니므로 별도 새 조회에서 선택 파일의 누락·수정과 부모 관계를 재대조합니다. 404/403·크기/해시 차이·관계 변화는 실패로 기록하고 그 백업을 유효 판정하지 않습니다.
4. **암호화 후 확정:** 평문 DB 파일·사용자 사진 폴더를 남기지 않는 전용 exporter가 인증 암호화를 마쳐야 최종 파일로 표시합니다. 중단된 파일은 완료 파일로 재사용하지 않습니다. 파일 수/평문 16MiB·10파일이라는 현재 리허설 상한을 넘으면 새 형식을 검토하고 자동 완화하지 않는 안입니다.
5. **후속 변화 구분:** 실행 중 생긴 새 글·삭제·탈퇴와 스냅샷 시점의 차이를 별도 확인합니다. 초기 시험은 시점 자료일 뿐 최신 전체 상태의 최종 이전으로 간주하지 않습니다. 실제 전환 때의 쓰기/예약 정지는 별도 승인 단계입니다. 오래된 백업으로 이미 삭제된 계정/본문/사진을 되살리지 않도록 최신 삭제 반영을 확인할 수 없으면 운영 복구를 막습니다.
6. **분리 복구:** 먼저 비어 있는 별도 대상에서 계정·관계·시간·상태·파일 바이트를 반복 검증합니다. R2 비공개 저장/조회 권한과 실제 provider 로그인까지 확인하기 전에는 공개하지 않습니다. 기존 로컬 전용 writer의 제한을 풀거나 QA 스테이징 계정에 병합하지 않습니다.

복사 전후 DB/Storage 사용량·요청 횟수·예상 전송량도 집계합니다. 결제/요금제 변경이나 무제한 자동 재시도는 포함하지 않습니다. 실제 원본의 스키마 변화·예약/삭제 처리 중 자료·누락/충돌·다른 Kakao 앱·관리자 불일치가 있으면 확인 목록만 남기고 중단합니다.

## 5. 복구 키 보관 권장안

원칙은 **암호문과 복구 키를 분리하고, 나중에 꺼내 쓸 수 있는지 실제로 확인하는 것**입니다. 키는 소스/빌드 산출물에 넣지 않고, 키 손실 시 암호문만으로 복구할 수 없다는 점은 OWASP의 키 보관·백업 지침과 같습니다. 아래 저장 위치·기간·순서는 이 프로젝트의 제안이지 해당 지침의 인증을 받았다는 의미는 아닙니다. [OWASP Key Management](https://cheatsheetseries.owasp.org/cheatsheets/Key_Management_Cheat_Sheet.html#storage)

| 보관 대상 | 권장 위치와 접근 | 넣지 않을 곳 |
|---|---|---|
| 암호화 백업 | Git/작업 폴더/자동 동기화 폴더 밖의 전용 로컬 폴더. 예: `C:\Users\manga\HappyRiinaDayBackups\exports\<실행 ID>`. 실제 쓰기 전 경로·사용자 접근 권한·동기화 여부 확인. 필요할 때 다른 장치에 암호문 사본 1개 보관 | 저장소·Notion 첨부·공개 클라우드 링크·사진 공개 버킷 |
| 복구 키 | 사용자가 이미 신뢰하는 암호관리자의 별도 잠금 보안 항목을 우선 제안. 별도 `keyId`와 백업 ID로 연결 | 암호문과 같은 폴더·Git/.env/.dev.vars·터미널 이력·채팅·Notion·평문 메모장 |
| 키의 비상 복구 수단 | 암호관리자의 복구 수단 또는 별도로 암호화한 오프라인 키 사본. 암호문과 같은 매체에 함께 두지 않고 접근 방법도 분리 | 동일 암호문 옆의 key.txt, 잠긴 저장소 안에만 있는 유일한 복구 수단 |
| 계정/관리자 검토 정책 | 실제 앱 ID·승인된 X subject를 사용자가 별도 잠금 항목에서 검토. 실행 시 별도로 제공하며 코드에는 필드 이름·정책 버전만 보관 | 공개 문서의 실제 사용자 ID 목록, 백업이 스스로 제시한 관리자 승인 옵션 |
| 보고서 | 건수·성공/실패·암호문 해시·도구 커밋·시각·만료일만 담은 요약. 상세 오류/개인별 대응은 암호화 영역 | 실제 이메일·사용자 ID·본문·신고 사유·파일 경로·비밀값 |

별도 유료 서비스 가입을 전제로 하지 않습니다. 로컬 SecretStore의 합성 키 저장 시험은 진행했지만 새 프로세스의 잠금 해제·독립 복구는 미완료이며 자동 연동은 보류했습니다. 기존 시험 자료와 코드는 보존합니다. 이는 이번 조회 모듈의 가짜 응답 검증과 별도이며 실제 자료용 보관 방식을 확정한 결과도 아닙니다. `.gitignore`는 암호화나 비밀 저장소가 아닙니다.

### 생성·사용·손실 대응 순서

1. **보관 방식부터 선택:** 사용자만 접근할 키 보관처와 비상 복구 수단을 정합니다. 이번 합성 시험의 폐기된 키/남은 암호문은 사용하지 않습니다.
2. **새 키와 ID:** 검증된 암호 라이브러리의 안전한 난수로 실행별 32바이트 키를 생성·보관하는 기능을 별도로 준비합니다. 직접 외우기 쉬운 문자열을 만들거나 OAuth/Better Auth/DB 암호를 재사용하지 않습니다. `keyId`는 비밀이 아닌 연결 이름이며 키 자체/키 해시는 보고서에 넣지 않습니다.
3. **보관 확인 후 내보내기:** 보관처에서 다시 읽은 키를 로컬 숨김 입력/비밀 저장소 연계로만 exporter의 메모리·stdin에 전달합니다. 채팅·명령 인자·환경 변수에 넣지 않습니다. 합성 시험용 stdin 전달 경계는 검사했지만 저장 키 재조회·독립 복구 연동은 미완료로 보류했습니다. 실제 자료용 전달은 아직 연결하지 않았습니다.
4. **독립 재조회로 복구:** exporter를 끝낸 뒤 사용자가 보관처에서 다시 꺼낸 키로 별도 프로세스·새 대상에 복구합니다. 생성 프로세스 메모리에 남은 키만 재사용한 시험으로는 보관 성공을 판정하지 않습니다. 키·암호문 누락/변조·잘못된 키 때 쓰기가 없는지도 다시 확인합니다.
5. **보관 기간과 폐기:** 첫 비공개 이관 시험 사본은 생성 후 7일 이내, 실제 전환 복구 지점은 전환 후 30일을 기본 보관안으로 제안합니다. 연장은 별도 결정하며 자동 연장하지 않습니다. 서비스가 고지한 2027-12-31 이후 폐기 대상에는 직접 관리하는 백업·복원 사본·키도 포함합니다. 현재 이 일정의 자동 삭제 구현은 없으며 제공자 백업/로그의 삭제 주기는 별도입니다.
6. **키 분실·유출:** 분실 시 보호된 비상 사본으로 시험하고 복구 수단이 없으면 원본이 유지된 동안 새 키로 다시 내보냅니다. 새 키로 기존 암호문이 열리지는 않습니다. 유출 시 새 보호 자료를 만들 때 키를 바꾸고 유출된 암호문/사본 접근을 조사합니다. 필요 사본의 복구 검증 전 기존 키를 성급히 폐기하거나 원본 프로젝트를 지우지 않습니다. 마지막에는 암호문 사본과 보관처/비상 사본의 키를 함께 정리하고 결과만 기록합니다.

## 6. 실제 실행 전에 남은 결정과 구현

| 항목 | 권장 방향 | 현재 상태 |
|---|---|---|
| 실제 암호문 폴더·사본·기간 | 위 전용 폴더 + 필요 시 다른 장치의 암호문 사본, 시험 7일/전환 30일 | 합성 시험 사본만 생성, 실제 자료 없음 |
| 키 보관처·비상 복구 | 자동 보관함 연동은 보류, 실제 자료 실행 전에 전달·복구 방식 확인 | 합성 키 저장 시험 진행, 재조회·복구 미완료 |
| 내보내기 허용 필드·아바타 | schema.ts 대조, Google 이메일만·아바타 최소 추출 | 가짜 응답 40개와 합성 PostgreSQL SQL 검사 통과, 운영 조회 안 함 |
| 원본/새 OAuth 앱 문맥 | Kakao는 같은 앱을 우선 검토. Google/X도 실제 안정 ID·복귀로 확인 | 운영 설정 변경 안 함 |
| 관리자 검토 | 승인된 기존 X subject와 admin_members를 별도 보안 문맥에서 함께 대조 | 실제 식별값을 문서에 수집하지 않음 |
| 요청 제한·새 일일 사용량 | 기존 기록 보존과 새 정책 적용을 분리 | 정책 미확정, 전환 차단 조건 유지 |
| 실제 파일 복구·공개 권한 | private R2·작성자/신고자/관리자·숨김/만료 범위 검증 | 합성 바이트 수집·해시·새 DB 대조 완료, 실제 파일/R2 시험 아님 |

이번 단계에서 **합성 PostgreSQL의 조회 SQL과 합성 사진 바이트·해시·수집 중 DB/Storage 변경 감지**까지 검증했습니다. 다음에는 외부 읽기 어댑터의 시간 제한·취소·응답 메타데이터와 실제 자료용 암호화 전달·복구 연결을 준비해야 합니다. 실제 내보낼 최신 건수·위치·기간·복구 전달 방식을 제시한 뒤 첫 실제 내보내기를 별도로 확인받습니다. Supabase 원본 삭제·스키마 변경·새 공개 배포·GitHub Pages 전달·운영 전환은 포함하지 않습니다.
