# 계정·커뮤니티 이관 변환 초안

`buildMigrationDraft(input, options)`는 최소 투영으로 받은 원본을 **메모리에서만** 검사·변환합니다. Supabase/Neon/Storage/R2 접속, 파일 읽기/쓰기, SQL 생성·실행, OAuth 요청 기능은 없습니다. 운영 API에서도 불러오지 않습니다.

```sh
npm run migration:test
npm run worker:typecheck
```

2026-12-15 합성 검사 **46개 통과**. 전체 앱 build·lint와 포맷 검사는 저장소 루트 명령을 사용합니다. 기존 Worker의 DB 통합 테스트나 실제 원본 이관을 통과했다는 의미는 아닙니다.

## 파일별 책임

| 파일 | 역할 |
|---|---|
| schema.ts | 허용 필드·타입·길이·숫자 범위·정밀한 날짜와 중복 키 검사 |
| buildMigrationDraft.ts | 사용자·소셜 계정 변환, 앱 문맥·관리자 검토와 초안 조립 |
| community.ts | 작성자·일정·사진·신고·이의제기 관계와 저장량 대조 |
| syntheticFixture.ts | 실제 이용자와 무관한 공개/숨김/익명 합성 자료 |
| buildMigrationDraft.test.ts | 정상 보존과 충돌·누락·권한·보존 기한 거절 검사 |

## 입력 계약

루트 필드는 `formatVersion: 1`, `capturedAt`, `users`, `identities`, `tables`입니다. 실제 입력 예시는 합성 fixture를 참고합니다. `users`와 `identities`는 Supabase 행 전체가 아니라 아래 필드만 뽑은 투영이며, `tables`에는 원본 커뮤니티 14개 표가 모두 필요합니다. 비어 있는 표도 빈 배열로 명시합니다.

- users: `id`, `email`, `email_confirmed_at`, `image_url`, `created_at`, `updated_at`, `deleted_at`, `banned_until`. `image_url`은 원본 메타데이터에서 선택할 공개 아바타 주소이지 auth.users의 실제 컬럼 이름이 아닙니다.
- identities: `id`, `user_id`, `provider`, `provider_id`, `subject`, `created_at`, `updated_at`. `subject`는 원본 `identity_data.sub`의 투영입니다.
- community: `schema.ts`의 표별 허용 필드와 정확히 일치해야 합니다. 세션·토큰·비밀번호·예상하지 않은 필드가 포함되면 오류를 반환합니다.

날짜는 시간대를 포함한 문자열로 받고 마이크로초까지 원문 그대로 보존합니다. 향후 내보내기는 PostgreSQL JSON/text 투영을 사용해야 하며, pg 드라이버의 Date 변환이나 JavaScript Date 재직렬화로 정밀도를 먼저 잃지 않도록 해야 합니다. 조회 시점과 소셜 계정 ID도 입력이 제공해야 하며 현재 시각이나 숫자로 임의 대체하지 않습니다.

## 변환·보존 규칙

- 기존 사용자 UUID 문자열을 사용자·프로필·글·사진·신고·관리자 참조에 연결합니다. 새 사용자 UUID를 만들거나 이름/이메일로 계정을 합치지 않습니다.
- 원본 `x`는 Better Auth `twitter`로, Google/Kakao는 동일 이름으로 변환합니다. `accountId`는 `provider_id`이며 `identity.id`가 아닙니다. 계정 행 자체 ID는 재실행해도 같은 `supabase:{identity.id}`입니다.
- X/Kakao 이메일은 현재 로그인 코드와 같은 `x-{id}@accounts.invalid`, `kakao-{id}@accounts.invalid`입니다. Google 이메일은 공백 제거·소문자 정규화 후 충돌을 검사하며, 누락/중복은 중단합니다. 내부용 주소는 연락처가 아닙니다.
- 공개 이름은 profiles에서 사용하되 게시물의 원래 author_name도 보존합니다. Google의 이메일 확인 시각이 있을 때만 확인 상태를 옮기고 X/Kakao는 false입니다.
- 사용자 updated_at이 없으면 알려진 사용자 created_at을 사용합니다. identity 생성/수정 시각이 없으면 알려진 사용자 생성/수정 시각을 대체값으로 사용합니다. 현재 시각으로 채우지 않으며 실제 연결 시각을 새로 알아낸 것으로 취급하지 않습니다.
- 익명 글·숨김 사유·원래 보존 기한·검토 중/완료 이의제기·기각 결과 안내·사진 메타데이터를 유지합니다. 만료됐다는 이유로 삭제하거나 보존 기간을 다시 시작하지 않습니다.
- 알 수 없는 일정, 누락된 작성자/대상, 사진 부모·소유자 오류, 고유 키 충돌, 사용량 불일치, 삭제 처리 중 콘텐츠는 중단합니다. 처리 완료 신고/이의제기도 원글이 없으면 자동 폐기하거나 삭제된 본문을 되살리지 않고 검토가 필요하다고 알립니다.
- 이번 원본은 사용자당 identity 1건이므로 다중 연결 입력은 먼저 정책을 검토하도록 중단합니다. nullable 사용자 참조는 그대로 유지합니다.
- 진행 중 예약·예약량은 0이어야 합니다. 원본에 없는 새 예약 필드 3개를 추측하거나 만료 예약을 자동 삭제하지 않습니다.

## 운영자 검토 옵션

`providerContexts`에는 사용한 provider별 `sourceAppId`, `targetAppId`, `reviewed`가 필요합니다. 이 값은 운영자가 앱 문맥과 subject 연속성의 근거를 확인한 뒤 넣는 옵션이며, 도구가 실제 OAuth 연결을 검증한 증거가 아닙니다. Kakao는 reviewed가 true여도 두 앱 ID가 다르면 중단합니다. 합성 fixture의 앱 ID와 검토 표시는 실제 앱 설정이 아닙니다.

`approvedAdminXSubjects`는 별도로 확인한 기존 운영자 X의 안정된 ID 허용 목록입니다. 원본 admin_members에 있는 사용자이면서 해당 X ID가 일치해야 유지됩니다. 프로필 이름으로 관리자 권한을 추가하지 않습니다. `validScheduleIds`는 최종 정적 일정 데이터에서 가져와야 합니다.

## 결과와 미완료 범위

오류는 `MigrationValidationError`의 코드·위치로 알리며 실제 ID·이메일·본문을 메시지에 넣지 않습니다. 검증 도중에는 입력 행 순서를 유지하고, 모두 통과한 초안만 정렬하므로 순서를 바꿔 다시 실행해도 같은 결과가 나옵니다. 입력 객체는 수정하지 않습니다.

성공 결과도 항상 **readyForImport: false**입니다. 초안에는 민감한 사용자/콘텐츠 자료가 들어갈 수 있으므로 나중에 실제 투영을 받을 때 로그·Git·채팅으로 출력하거나 평문 저장하면 안 됩니다. 현재 공개하는 자료는 합성 fixture뿐입니다.

초안은 14개 표의 요청 제한 기록도 보존하지만 정책을 확정하거나 적용하지 않습니다. 새 `media_daily_usage`는 임의 생성하지 않습니다. 실제 로그인 연결, 사진 파일 바이트/해시·공개 권한, 제한 정책, 암호화된 내보내기·독립 보관 키·분리 대상 설정은 `pendingChecks`에 남깁니다. 다음은 초안을 격리된 합성 DB에 반복 적용·대조하는 도구와 실제 내보내기 경계를 준비하는 단계이며, 아직 DB writer나 실제 원본 exporter는 없습니다.

원본 기준과 다음 전환 조건: [원본 확인](../../../docs/backend-migration/source-inventory-20261215.md), [백업·복구 및 이관 준비](../../../docs/backend-migration/rehearsal-and-cutover.md).
