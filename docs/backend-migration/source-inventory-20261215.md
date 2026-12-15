# Supabase 운영 원본 구조·집계 기준선

확인 시각: **2026-12-15 09:47:51 KST**. 대상은 Supabase 프로젝트 `egeehlsxsibewarlvjhw`이며 Worker 스테이징 자료가 아닙니다. 운영 쓰기를 멈추지 않은 읽기 전용 시점 자료이므로 실제 이전 직전에 다시 대조해야 합니다.

[구조 조회](source-schema-preflight.sql)와 [집계 조회](source-data-preflight.sql)의 SELECT를 SQL Editor에서 실행했습니다. 사용자 ID·이메일·토큰·본문·신고 사유·파일 경로의 실제 값은 출력하지 않았고 사진 파일도 다운로드하지 않았습니다. DB·Storage 설정이나 사용자 자료는 변경하지 않았습니다.

## 실제 원본 구조

예상한 18개 객체 모두 컬럼 정의를 조회했습니다. 이 중 커뮤니티 테이블 14개는 저장소의 Supabase 마이그레이션과 **컬럼 이름·타입·nullable 수준에서 일치**했습니다. DB 전체에 테이블이 18개뿐이라는 의미는 아닙니다.

- `auth.users`: 35개 컬럼. 이관 시 필요한 사용자 필드만 선택하며 비밀번호·확인/복구/재인증 토큰·기존 세션은 복사하지 않습니다.
- `auth.identities`: 9개 컬럼. `id`는 UUID 행 식별자이고, `provider_id`가 별도로 존재합니다. 실제 ID 값 없이 대조한 결과 4건 모두 `identity_data.sub`와 `provider_id`가 같았습니다.
- `storage.buckets`: 14개, `storage.objects`: 15개 컬럼. 버전·삭제 표식 컬럼이 있으므로 집계에서는 현재 파일과 과거/삭제 표식을 구분했습니다.
- 커뮤니티 14개 테이블의 RLS가 모두 켜져 있고 미검증 제약 조건은 0개였습니다. 개별 RLS 정책의 전체 동작을 다시 QA한 검사는 아닙니다.

## 건수 기준선

| 원본 테이블 | 건수 |
|---|---:|
| auth.users / auth.identities | 4 / 4 |
| profiles / admin_members | 4 / 1 |
| community_settings / user_media_usage | 1 / 3 |
| guestbook_posts / schedule_reviews / schedule_likes | 7 / 1 / 1 |
| community_media | 4 |
| content_reports / content_appeals / content_appeal_results | 6 / 1 / 0 |
| media_quota_reservations | 0 |
| community_rate_limits / community_public_rate_limits | 73 / 152 |

인증 연결은 Google 1·Kakao 1·X 2개입니다. 실제 원본 provider 문자열은 `google`, `kakao`, **`x`**입니다. provider 안의 중복/빈 계정 ID, 여러 provider가 연결된 사용자, identity/프로필 없는 사용자, 삭제 표시/현재 차단된 사용자는 모두 0명이었습니다. 이메일 충돌이나 새 앱에서의 로그인 연결까지 검증한 것은 아닙니다.

현재 숨김 방명록/후기·삭제 처리 중 콘텐츠·검토 중 이의제기·만료 결과 안내·만료 예약은 모두 0건입니다. 기존 이의제기 1건은 검토 중이 아닌 이력이며 그대로 보존해야 합니다. 사진 부모 연결 오류·사용자 없는 identity·대상 없는 검토 중 이의제기도 0건이었습니다. 이 결과를 근거로 기존 자료를 삭제하지 않았습니다.

## 사진과 사용량

`community-images` 버킷은 private, 파일당 1,048,576바이트, JPEG/PNG/WebP 허용, versioning `DISABLED`입니다. 전체/현재 객체 모두 4개이고 과거 버전·삭제 표식·versioned 객체는 0개였습니다.

| 대조 항목 | 결과 |
|---|---:|
| DB 사진 메타데이터 / 현재 Storage 객체 | 4 / 4 |
| 메타데이터 용량 합 / Storage size 합 | 11,987 / 11,987바이트 |
| 계정 용량 합 / 전역 사용량 | 11,987 / 11,987바이트 |
| 계정 사진 수 합 | 4 |
| DB 사진의 파일 누락 / 미연결 Storage 파일 | 0 / 0 |
| 파일 크기 불일치 / 크기 메타데이터 누락 | 0 / 0 |
| 계정·전역 예약량 / 진행 중 업로드 예약 | 모두 0 |

세 운영 스위치는 true이고 전역 저장 한도는 838,860,800바이트입니다. **이번 일치는 메타데이터 대조입니다. 실제 파일 바이트·SHA-256·새 R2의 접근 권한은 이전 시험에서 확인해야 합니다.**

## 확인된 변환 규칙과 남은 조건

| 원본 → Worker | 처리 기준 |
|---|---|
| 사용자 UUID → Better Auth user.id와 커뮤니티 사용자 참조 text | UUID 문자열을 보존하고 작성자·관리자·신고·이의제기 관계를 함께 연결 |
| identity.provider `x` → account.providerId `twitter` | Google/Kakao는 이름 유지. 표시 이름/이메일로 병합하지 않음 |
| identity.provider_id → account.accountId | 원본 4건의 sub 일치는 확인했으나 동일 앱 문맥과 실제 재로그인은 별도 검증. identity.id를 provider ID로 사용하지 않음 |
| auth.users → 새 사용자 기본 정보 | 필요한 필드만 허용 목록으로 변환. X/Kakao 내부 이메일은 현재 auth.ts의 정책과 맞추며 세션·OAuth 토큰은 새 로그인으로 발급 |
| 업로드 예약 5개 컬럼 → Worker 예약 8개 컬럼 | Worker의 parent_type·parent_id·object_path가 원본에는 없음. 이번 예약은 0건이며 실제 이전 때도 완료/정리 후 0인지 재확인. 남은 예약을 추측해 변환하지 않음 |
| 요청 제한 기록 → 새 제한·media_daily_usage | 새 일일 사진 집계는 Worker 전용. 기존 시간대·action·IP 해시 방식과 유효 구간을 대조한 뒤 처리 기준을 정하며 무조건 복사/초기화하지 않음 |
| 사진·글·후기·신고·이의제기 | 기존 ID·시간·익명 상태·연결·보존 기한과 처리 이력 유지. 파일 복사 후 바이트 해시·접근 권한 대조 |

특히 Kakao는 개발 앱과 운영 앱의 회원번호를 동일 사용자로 추측하지 않습니다. 기존 운영 앱에 최종 callback을 추가하는 방안을 우선 검토하되, 현재 provider 설정은 바꾸지 않았습니다. 현재 QA 스테이징 계정과 운영 원본 계정도 합치지 않습니다.

이 조회는 이관 도구나 암호화된 운영 백업이 아닙니다. 다음은 이 필드 변환을 합성 자료로 구현·검증하고, 실제 내보내기에 필요한 최소 필드·암호키 보관·분리된 이관 대상을 확정하는 단계입니다. 실제 데이터 복사·신규 DB 마이그레이션·공개 주소 전환은 실행하지 않았습니다.

조회 근거는 Supabase의 구조 쿼리 `234c7e1e-7ac8-41e2-b0a1-9529bc0311d9`와 집계 쿼리 `91dd338d-d75c-4ce9-94e5-60743ba46586`입니다. 세션·원본 데이터 행을 저장한 파일은 만들지 않았습니다. 과거 개발 과정과 현재 전환 조건은 [기존 기록](current-state-and-pilot.md)·[이관 준비](rehearsal-and-cutover.md)를 따릅니다.
