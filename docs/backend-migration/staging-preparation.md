# Worker 스테이징 준비

확인일: 2026-11-27. 이 문서는 별도 테스트 환경의 준비 절차이며 운영 전환 완료 기록이 아닙니다. Supabase와 GitHub Pages는 계속 운영 원본입니다. 스테이징에는 합성 QA 자료만 사용합니다.

## 코드에서 분리한 범위

| 구분 | 로컬 Worker | 스테이징 Worker | 공개 GitHub Pages |
|---|---|---|---|
| Vite 모드 | `worker` | `worker-staging` | 기본 production |
| 인증·커뮤니티 | Better Auth·Worker API | Better Auth·Worker API | 기존 Supabase |
| 정적 출력 | `dist-workers/` | `dist-workers-staging/` | `dist/` |
| DB | Docker PostgreSQL | 별도 Neon 프로젝트·Hyperdrive | 기존 Supabase |
| 사진 | Wrangler 로컬 R2 | 별도 private R2 버킷 | 기존 Supabase Storage |
| 프런트 설정 | 루트 `.env.local` | `workers/community-api/staging/.env.worker-staging.local` | 기존 Actions 변수 |

`wrangler.toml`의 `env.staging`에 별도 Worker 이름·R2 버킷·Hyperdrive binding을 명시했습니다. ID와 `staging.invalid`는 실제 자원 생성 후 바꿀 자리 표시입니다. 초기 Cron은 비워 두었습니다. 정리 작업이 DB를 주기적으로 깨워 컴퓨트를 사용하거나 미검증 자료를 삭제하는 것을 피하고, 예약 실행은 QA 후 별도로 켭니다.

스테이징 빌드는 별도 환경 폴더만 읽으므로 루트 `.env.local`의 Turnstile 키를 자동으로 가져오지 않습니다. site key가 없으면 빌드를 중단합니다. CI에서 명시적으로 전달한 같은 이름의 환경변수는 Vite 규칙에 따라 우선합니다. Worker 모드의 Supabase SDK 비활성화는 스테이징에도 적용합니다.

## 비용과 무료 운영 경계

아래 값은 현재 공식 안내이며, 실제 생성 화면의 플랜과 계정 사용량도 다시 확인합니다.

| 서비스 | 무료 포함량·제한 | 이번 스테이징 기준 |
|---|---|---|
| Workers Free | API 요청 100,000회/일, CPU 10ms/요청 | Paid 업그레이드 없이 실제 CPU·오류·요청 수 측정 |
| Hyperdrive Free | DB 문장 100,000회/일, 초과 시 오류 | HTTP 한 요청이 여러 SQL 문장을 실행할 수 있음 |
| Neon Free | 프로젝트당 월 100 CU-hours, DB 1GB, 5분 비활성 후 휴면 | 별도 Free 프로젝트. 유료 플랜·추가 서비스 선택하지 않음 |
| R2 Standard | 월 저장 10GB-month, Class A 100만·Class B 1,000만 요청, egress 무료 | private Standard 버킷. 무료 포함량은 초과 과금 차단선이 아님 |

출처: [Workers 한도](https://developers.cloudflare.com/workers/platform/limits/), [Hyperdrive 요금](https://developers.cloudflare.com/hyperdrive/platform/pricing/), [Neon 요금](https://neon.com/pricing), [R2 요금](https://developers.cloudflare.com/r2/pricing/).

R2는 별도 구독의 checkout이 필요합니다. 무료 포함량이 있어도 초과 사용량은 청구될 수 있으므로 결제 정보 입력·구독 확정·유료 설정이 나오면 사용자 확인을 받습니다. [R2 시작 안내](https://developers.cloudflare.com/r2/get-started/)

현재 앱의 계정당 10장·10MiB, 글당 3장, 파일당 1MiB, 전체 800MiB 제한과 DB 400MiB 경계를 유지합니다. 이 제한은 저장량을 보호하지만 계정 전체의 R2 요청 과금까지 보장하지 않습니다. DB의 세 가지 중단 스위치는 커뮤니티 작성·업로드·사진 조회를 제어하며, Cloudflare 계정의 실제 청구액을 자동으로 읽는 기능은 없습니다. 무료 운영 가능 여부는 실제 스테이징 측정 후 판단합니다.

## 외부 계정 준비 순서

1. **계정과 플랜 확인:** Cloudflare와 Neon에 로그인하고 Free 플랜과 기존 사용량을 확인합니다. Cloudflare CLI 로그인은 브라우저 세션과 별개입니다. 새 권한 동의·결제 절차는 사용자 확인 후 진행합니다.
2. **Neon:** 운영과 분리된 `happy-riina-day-staging` 프로젝트를 만듭니다. PostgreSQL 17과 가장 가까운 가용 지역을 확인합니다. 빈 스테이징 DB에만 `0001_better_auth.sql` → `0002_community.sql` → `0003_media_upload_reservations.sql`을 적용합니다. 운영 Supabase 데이터를 복사하지 않습니다.
3. **DB 권한:** 마이그레이션 계정과 앱 실행 계정을 구분합니다. 실행 계정에는 해당 DB 연결·스키마 사용·업무 테이블 DML 등 필요한 권한만 부여하고 역할·스키마 관리 권한은 주지 않습니다. 연결 문자열과 비밀번호는 Git·문서·터미널 출력에 남기지 않습니다.
4. **Hyperdrive:** Neon의 직접 연결 주소를 사용하고 Neon connection pooling 선택은 해제합니다. `happy-riina-day-staging` 전용 연결을 만들며 **query caching은 비활성화**합니다. 인증·세션·관리자 권한·숨김 상태와 저장 직후 조회가 오래된 결과를 읽으면 안 됩니다. 이 앱은 한 DB client를 공유하므로 초기에는 전체 쿼리 캐시를 끕니다. [Neon 연결 안내](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/), [캐시 비활성화 기준](https://developers.cloudflare.com/hyperdrive/concepts/query-caching/)
5. **R2:** 구독과 비용 조건 확인 후 `happy-riina-day-staging-media`를 Standard로 만듭니다. `r2.dev` 공개 URL·custom domain 공개는 켜지 않습니다. 객체는 Worker의 게시물·작성자·관리자 권한 검사를 거쳐 전달합니다.
6. **주소·비밀값:** 실제 `https://happy-riina-day-staging.<계정-하위도메인>.workers.dev`를 확인하고 `env.staging.vars.APP_ORIGIN`과 `BETTER_AUTH_URL`에 똑같이 넣습니다. Hyperdrive ID도 실제 스테이징 ID로 바꿉니다. 새 `BETTER_AUTH_SECRET`, 각 OAuth client 값, Turnstile secret은 해당 Worker의 secret으로만 등록합니다. 로컬 인증 secret은 재사용하지 않습니다.
7. **OAuth·Turnstile:** 기존 개발용 Google·X·Kakao 앱에 아래 스테이징 callback을 추가하고 기존 localhost callback을 유지합니다. 운영 Supabase 앱 설정은 바꾸지 않습니다. Turnstile은 실제 스테이징 hostname을 허용하고 site key만 프런트 설정 파일에, secret은 Worker에 둡니다.
8. **QA 후 배포 판단:** 로컬 검사와 스테이징 dry-run을 통과한 뒤 사용자 승인으로 테스트 Worker를 배포합니다. 세 소셜 로그인·사진·권한·신고·이의제기·중단 스위치·CPU/DB/R2 사용량과 Cron을 확인합니다. 실제 사용자 데이터의 반복 이관·관계/파일 해시 대조·복구 시험과 공개 서비스 전환은 다음 단계입니다.

스테이징 callback은 실제 주소 뒤에 각각 `/api/auth/callback/google`, `/api/auth/callback/twitter`, `/api/auth/callback/kakao`를 붙입니다. 테스트 사이트 주소 자체는 접근 가능한 공개 주소이므로 실제 이용자 콘텐츠나 운영 데이터를 올리지 않습니다.

## 로컬 파일과 검사 명령

- `workers/community-api/staging/.env.worker-staging.example`을 같은 폴더의 `.env.worker-staging.local`로 복사해 **공개 site key만** 넣습니다.
- `.dev.vars.staging.example`은 로컬에서 스테이징 모드 요청을 확인할 때의 예시입니다. `.dev.vars.staging`은 Git에서 제외됩니다. 원격 비밀값은 이 파일을 복사하는 대신 Worker secret 등록 절차로 관리합니다.
- `npm run worker:staging:build`는 타입 검사·분리된 프런트 번들·Wrangler **dry-run만** 수행합니다. 실제 Worker·DB·버킷을 생성하거나 배포하지 않습니다.
- 기본 `npm run build`, `npm run worker:dev`, `npm run worker:build`의 목적과 연결 대상은 유지됩니다.

```text
npm run worker:typecheck
npm run worker:staging:build
npm run build
npm run lint
git diff --check
```

자리 표시 ID나 모의 site key로 dry-run이 통과해도 실제 자원·OAuth·Turnstile 연결 성공을 의미하지 않습니다. 실제 자원 ID·비밀값·플랜·호스트를 확인하기 전에는 배포하지 않습니다.

## 준비 단계에서 확인한 결과

- 전용 site key가 없는 상태에서 스테이징 프런트 빌드가 안내 오류와 종료 코드 1로 중단됐습니다. 루트 `.env.local`에 키가 있어도 자동으로 가져오지 않았습니다.
- 실행 프로세스에만 모의 공개 값 `staging-build-check-placeholder`를 지정해 `worker:staging:build`의 타입 검사·프런트 빌드·Wrangler dry-run을 통과했습니다. 실제 키 파일이나 원격 자원을 만들지 않았습니다.
- 스테이징 프런트에는 Worker API가 포함됐고 Supabase SDK·endpoint는 포함되지 않았습니다. 로컬 비밀값이 정적 산출물에 포함되지 않은 것도 값 출력 없이 확인했습니다. 스테이징은 `/assets/`, 기본 공개 빌드는 `/happy-riina-day/assets/`를 사용합니다.
- 커뮤니티 클라이언트 검사 6개가 통과했습니다. 스테이징에서도 Supabase 관리자 자동 등록을 건너뛰는 경계를 포함하며, 기존 사진 업로드 검사 4개는 유지됩니다.
- 기본 `npm run build`, `npm run lint`, Worker 타입 검사와 `git diff --check`가 통과했습니다. 원격 연결·CPU 사용량·Cron 실행·Neon/R2 실제 사용량은 아직 검증하지 않았습니다.
