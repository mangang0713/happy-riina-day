# 계정·커뮤니티 이관 변환 초안

`buildMigrationDraft(input, options)`는 최소 투영으로 받은 원본을 **메모리에서만** 검사·변환합니다. 별도 로컬 리허설은 합성 입력을 전용 PostgreSQL에 저장·대조하고, 암호화 파일을 독립 프로세스에서 복구합니다. 운영 API는 이 모듈을 불러오지 않으며 Supabase/Neon/Storage/R2·OAuth에 연결하지 않습니다.

```sh
npm run migration:test
npm run worker:typecheck
# 기존 로컬 PostgreSQL 컨테이너가 healthy일 때 합성 DB 검증
npm run migration:db:test
# Node.js 24 이상·아래 합성 이미지가 준비된 경우
npm run migration:archive:test
```

2026-12-16 메모리 검사 **92개(변환 46·접속 경계 14·암호화/파일 32)**, 실제 로컬 PostgreSQL 통합 시나리오 **1개**, 암호문의 **독립 프로세스 복구 2회**를 통과했습니다. 전체 앱 build·lint와 포맷 검사는 저장소 루트 명령을 사용합니다. 기존 Worker API의 DB 통합 테스트나 실제 원본 이관을 통과했다는 의미는 아닙니다.

## 파일별 책임

| 파일 | 역할 |
|---|---|
| schema.ts | 허용 필드·타입·길이·숫자 범위·정밀한 날짜와 중복 키 검사 |
| buildMigrationDraft.ts | 사용자·소셜 계정 변환, 앱 문맥·관리자 검토와 초안 조립 |
| community.ts | 작성자·일정·사진·신고·이의제기 관계와 저장량 대조 |
| syntheticFixture.ts | 실제 이용자와 무관한 공개/숨김/익명 합성 자료 |
| buildMigrationDraft.test.ts | 정상 보존과 충돌·누락·권한·보존 기한 거절 검사 |
| localTarget.ts / localTarget.test.ts | 원격·기존 DB·연결 옵션 우회를 연결 전에 거부 |
| localRehearsal.ts | 전용 로컬 DB 표식·스키마 확인, 매개변수 저장, 전체 행 대조·롤백 |
| localRehearsal.integration.test.ts | 반복 저장·정밀도·충돌·뒤쪽 제약 오류와 취소 검증 |
| scripts/rehearse-community-migration.mjs (루트) | 표식 있는 합성 DB 생성·마이그레이션·시험·자체 정리 |
| encryptedArchive.ts / encryptedArchive.test.ts | AES-256-GCM 인증 암호화와 손상·잘못된 키·필드·용량 거부 검사 |
| archivePayload.ts | 최소 투영과 사진 목록의 누락·경로·크기·SHA-256 대조 |
| archiveRehearsal.ts | 합성 내보내기·독립 복구 실행, 사진 바이트·DB 반복 대조 |
| syntheticPolicy.ts | 백업 밖에서 제공하는 합성 관리자·앱 검토 옵션 |
| scripts/migration-archive-child.mjs (루트) | 키를 stdin으로만 받는 독립 프로세스 진입점 |
| scripts/rehearse-encrypted-migration.mjs (루트) | 내보내기 종료·실패 차단·두 DB 복구·검증용 자료 정리 |
| scripts/lib/local-rehearsal-db.mjs (루트) | 두 리허설의 로컬 Docker·DB 표식·기존 건수 확인 공통 처리 |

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

초안은 14개 표의 요청 제한 기록도 보존하지만 운영 정책을 확정하거나 적용하지 않습니다. 새 `media_daily_usage`는 임의 생성하지 않습니다. 실제 로그인 연결, 사진 파일 바이트/해시·공개 권한, 제한 정책, 암호화된 내보내기·독립 보관 키·분리 대상 설정은 `pendingChecks`에 남깁니다. 실제 원본 exporter와 운영 importer는 아직 없습니다.

## 합성 로컬 DB 리허설

실행 명령은 사용자 파일이나 운영 URL을 받지 않습니다. `syntheticFixture.ts`의 자료만 사용하고 로컬 Docker 엔진의 `happy-riina-day-local-postgres` 컨테이너에 `happy_riina_day_migration_qa_<12자리 hex>` DB를 새로 만듭니다. 기존 0001~0004 스키마를 그 DB에만 적용합니다. 필요한 컨테이너·접속 정보는 `workers/compose.yaml`의 공개 로컬 개발값이며 기존 DB·볼륨을 재설정하지 않습니다.

저장 도구는 `127.0.0.1:5433`, archive 역할·로컬 개발 암호, 전용 DB 이름만 받습니다. URL의 쿼리·fragment·다른 호스트/포트/DB는 연결 전에 거부하고, 연결 후 DB 실행 표식과 19개 표·저장 대상 컬럼을 확인합니다. Docker 엔진도 로컬 소켓으로 고정합니다. 직접 실행하는 DB 테스트에 필요한 주소는 래퍼의 하위 프로세스 환경에만 전달합니다. 환경 변수가 없을 때 DB 테스트를 성공/skip으로 취급하지 않습니다.

저장은 하나의 트랜잭션에서 진행합니다. 기존 행은 `ON CONFLICT DO NOTHING` 뒤 전체 대조하며 다르면 롤백합니다. 기존 행을 덮어쓰거나 입력에 없는 행을 지워서 맞추지 않습니다. 완전히 빈 DB의 0002 기본 설정 행만 최초 합성 설정으로 바꿀 수 있습니다. 원문·마이크로초·익명/숨김 상태·이의제기 기한을 보존하고 JSON 투영으로 pg의 Date 변환을 피합니다. OAuth 토큰/비밀번호 컬럼은 모두 null, 세션·verification·새 일일 집계는 빈 표여야 합니다.

12/16 최종 실행 `ccc542c58261`에서 첫 추가 26행(기본 설정 1행의 대체는 제외), 재실행 추가 0행·19개 표 건수/SHA-256 일치를 확인했습니다. 따옴표/SQL 모양의 본문, 큰 X ID·마이크로초·익명/숨김 보존과 기존 본문/설정 충돌·추가 행·기존 토큰·스키마 차이·잘못된 원본 참조/DB 표식 거부를 검사했습니다. 뒤쪽 요청 집계에 실제 CHECK 제약 오류를 넣었을 때 앞쪽 새 글도 취소됐습니다.

보고서는 Git 제외 경로 `.wrangler/migration-rehearsal/<실행 ID>/report.json`에 건수·해시·검사 결과만 남깁니다. 검증 후 해당 실행 표식이 일치하는 전용 DB만 정리합니다. 실행 중 강제 종료·Docker 중단 시 자동 정리를 보장하지 않으며, 실패하면 표식과 남은 DB를 확인해야 합니다. 기존 개발 DB의 사용자 3·방명록 4·후기 1·사진 1은 전후 같았습니다. 기존 DB 전체 내용의 해시 대조는 아닙니다.

이 결과는 **사진 메타데이터**와 합성 계정 관계의 SQL 보존 확인입니다. 파일 복사·바이트 해시·R2 접근·실제 소셜 재로그인·실제 원본 내보내기·운영 중 증분 병합은 검증하지 않았습니다. `readyForImport: false`도 유지합니다.

## 합성 암호화 내보내기·독립 복구

`migration:archive:test`는 Node.js 24 이상이 필요하며 Node 24.20.0에서 확인했습니다. 별도 프로세스에서 TS를 실행할 때 로컬 명령에만 `--experimental-transform-types`를 사용합니다. 앱 실행/배포 도구에는 적용하지 않습니다. 암호화 명령은 사용자 파일/URL을 인자로 받지 않으며 실제 내보내기 명령도 아닙니다.

현재 합성 이미지는 루트의 Git 제외 파일 `qa-synthetic-20261030.webp`입니다. 크기 4,058바이트·SHA-256 `715cd86d5c2b08805c4605bbb1df586694f6141a14d4119f4fd2716d456ab6d8`가 맞아야 실행합니다. 파일이 없거나 다르면 사용자 사진으로 대체하거나 원본을 수정하지 않고 실패합니다. 저장소 복제만으로 이 이미지가 생기지는 않으며 이 사전 조건을 먼저 준비해야 합니다. 원본은 이동·수정·삭제·커밋하지 않습니다.

1. 매 실행마다 메모리에 무작위 32바이트 키를 만듭니다. exporter가 최소 투영과 사진을 검사한 뒤 AES-256-GCM으로 암호화합니다. nonce는 12바이트 무작위, 인증 태그는 16바이트이며 포맷·버전을 AAD로 고정합니다. 키는 명령 인자·환경 변수·파일·보고서에 넣지 않고 익명 stdin 파이프로만 자식 프로세스에 전달합니다.
2. exporter 프로세스를 종료한 뒤 restorer 두 개를 순서대로 실행합니다. restorer는 암호문·별도 합성 정책·stdin 키만 사용합니다. Node 파일 읽기 허용 목록에서 원본 이미지와 `syntheticFixture.ts`를 제외하고 실제 권한이 없는지도 검사합니다. 이는 로컬 파일 접근 제한이며 악성 코드를 완전히 격리하는 보안 경계나 네트워크 제한을 뜻하지 않습니다.
3. 인증 태그를 통과한 후에만 JSON을 파싱합니다. 허용 필드·파일 수·경로·중복/누락·크기·SHA-256과 DB 관계를 모두 확인한 다음 복구합니다. 관리자 승인 옵션을 암호문에서 가져와 신뢰하지 않습니다. 잘못된 키·변조 파일은 DB/복원 파일을 만들기 전에 거부합니다.
4. 별도 폴더에는 원본 경로 대신 경로의 해시 이름으로 합성 사진을 복원하고 바이트를 비교합니다. 전용 새 DB에 저장한 후 같은 자료를 한 번 더 적용해 추가 0행·전체 대조를 확인합니다. 두 독립 DB 사이에서도 19개 표와 파일 목록 해시가 같아야 성공합니다.
5. 두 전용 DB와 복원한 임시 사진은 해당 실행 표식을 확인해 정리합니다. 원래 개발 DB의 주요 건수를 전후 비교하고 합성 원본은 보존합니다. 보고서에는 건수·해시·결과만 기록합니다.

최종 실행 `cc586378df17`: 암호문 32,313바이트, DB마다 첫 추가 26행·재적용 0행, 19개 표 대조·사진 3장/12,174바이트 대조 통과. 동일 합성 WebP 원본을 메타데이터의 서로 다른 세 경로에 사용했습니다. 단위 검사에는 서로 다른 파일 바이트도 사용했습니다. 보고서는 `.wrangler/encrypted-rehearsal/cc586378df17/report.json`에 있으며 DB 두 개·임시 복원 파일 정리와 기존 주요 건수 유지도 확인했습니다. 앞선 권한 제한 시험 실패에서는 검증 DB가 정리됐으며, 새 출력 폴더의 쓰기 권한 범위를 조정한 최종 실행으로 확인했습니다.

이 포맷은 **합성 리허설 전용**이며 평문 JSON 최대 16MiB·파일 최대 10개로 제한합니다. 사진 바이트는 암호문 안에 포함하고 평문 DB 스냅샷 파일은 쓰지 않습니다. 이번 키는 종료 때 메모리에서 폐기하므로 남은 암호문을 나중에 복구 가능한 운영 백업으로 사용할 수 없습니다. 런타임 내부의 모든 메모리 복사본까지 완전 소거한다고 보장하지 않습니다.

실제 백업의 사용자 보관 키·키 손실 대응·대용량 스트리밍·일관된 Supabase 내보내기·R2 복구/권한·OAuth 재로그인·증분 이관은 남아 있습니다. SQL 실패 시 DB는 취소하지만 파일 시스템과 DB가 하나의 트랜잭션인 것은 아닙니다. 임시 복원 파일은 래퍼가 정리하며 프로세스 강제 종료 시 남을 수 있습니다. 현재 결과를 실제 운영 백업/복구 완료로 취급하지 않고 `readyForImport: false`를 유지합니다.

원본 기준과 다음 전환 조건: [원본 확인](../../../docs/backend-migration/source-inventory-20261215.md), [백업·복구 및 이관 준비](../../../docs/backend-migration/rehearsal-and-cutover.md), [실제 내보내기 범위와 키 보관안](../../../docs/backend-migration/export-scope-and-key-custody.md). 마지막 문서는 실행 기준 제안이며 실제 사용자 자료나 키를 생성/보관한 기록이 아닙니다.
