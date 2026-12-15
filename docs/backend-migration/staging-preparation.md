# Worker 스테이징 준비

최종 확인일: 2026-12-11. 이 문서는 별도 테스트 환경의 준비 절차이며 운영 전환 완료 기록이 아닙니다. Supabase와 GitHub Pages는 계속 운영 원본입니다. 스테이징에는 합성 QA 자료만 사용합니다.

**현재 상태:** 12/11 방명록 완료 팝업과 관리자 사용량 안내를 스테이징 버전 `ccdb9632-de28-44ca-b365-46200edd7a9c`에 반영했습니다. 지정한 공개 QA 글 2건·합성 사진 4장은 정확한 삭제 승인을 받은 뒤 영구 정리했습니다. 공개 목록·후기·미디어는 0건, 전체·계정 저장량과 예약량도 0이며 R2 개체 목록이 빈 상태와 삭제 사진 4주소의 404·캐시 금지를 확인했습니다. 기존 숨김 QA 글 2건·대기 이의제기 1건·기각 안내 1건·관리자 1명은 유지합니다. 쓰기·업로드·보기 스위치는 모두 켜져 있고 Cron은 비활성화 상태입니다. 실제 사진 재시도·업로드/보기 중단·복구와 팝업의 원격 표시·자동 닫힘까지 확인했습니다. 계정 탈퇴·원격 한도 경계·중간 파일만 실패하는 브라우저 재현·실제 모바일 로그인·운영 자료 이전은 남아 있습니다.

## 코드에서 분리한 범위

| 구분 | 로컬 Worker | 스테이징 Worker | 공개 GitHub Pages |
|---|---|---|---|
| Vite 모드 | `worker` | `worker-staging` | 기본 production |
| 인증·커뮤니티 | Better Auth·Worker API | Better Auth·Worker API | 기존 Supabase |
| 정적 출력 | `dist-workers/` | `dist-workers-staging/` | `dist/` |
| DB | Docker PostgreSQL | 별도 Neon 프로젝트·Hyperdrive | 기존 Supabase |
| 사진 | Wrangler 로컬 R2 | 별도 private R2 버킷 | 기존 Supabase Storage |
| 프런트 설정 | 루트 `.env.local` | `workers/community-api/staging/.env.worker-staging.local` | 기존 Actions 변수 |

`wrangler.toml`의 `env.staging`에 별도 Worker 이름·R2 버킷·Hyperdrive binding을 명시했습니다. Hyperdrive ID는 12/2 생성한 실제 스테이징 연결로 반영했고, 주소는 확인한 계정 하위 도메인과 Worker 이름으로 구성했습니다. 이 설정만으로 사이트가 배포된 것은 아닙니다. 초기 Cron은 비워 두었습니다. 정리 작업이 DB를 주기적으로 깨워 컴퓨트를 사용하거나 미검증 자료를 삭제하는 것을 피하고, 예약 실행은 QA 후 별도로 켭니다.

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
2. **Neon:** 운영과 분리된 `happy-riina-day-staging` 프로젝트를 만듭니다. PostgreSQL 17과 가장 가까운 가용 지역을 확인합니다. 빈 스테이징 DB에만 `0001_better_auth.sql` → `0002_community.sql` → `0003_media_upload_reservations.sql` → `0004_media_daily_usage.sql` 순서로 검토·적용합니다. 운영 Supabase 데이터를 복사하지 않습니다.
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

## 2026-11-27 빌드 준비 단계에서 확인한 결과

- 전용 site key가 없는 상태에서 스테이징 프런트 빌드가 안내 오류와 종료 코드 1로 중단됐습니다. 루트 `.env.local`에 키가 있어도 자동으로 가져오지 않았습니다.
- 실행 프로세스에만 모의 공개 값 `staging-build-check-placeholder`를 지정해 `worker:staging:build`의 타입 검사·프런트 빌드·Wrangler dry-run을 통과했습니다. 실제 키 파일이나 원격 자원을 만들지 않았습니다.
- 스테이징 프런트에는 Worker API가 포함됐고 Supabase SDK·endpoint는 포함되지 않았습니다. 로컬 비밀값이 정적 산출물에 포함되지 않은 것도 값 출력 없이 확인했습니다. 스테이징은 `/assets/`, 기본 공개 빌드는 `/happy-riina-day/assets/`를 사용합니다.
- 커뮤니티 클라이언트 검사 6개가 통과했습니다. 스테이징에서도 Supabase 관리자 자동 등록을 건너뛰는 경계를 포함하며, 기존 사진 업로드 검사 4개는 유지됩니다.
- 기본 `npm run build`, `npm run lint`, Worker 타입 검사와 `git diff --check`가 통과했습니다. 원격 연결·CPU 사용량·Cron 실행·Neon/R2 실제 사용량은 아직 검증하지 않았습니다.

## 2026-12-02 외부 스테이징 준비 결과

운영 자료를 복사하지 않고 새 Neon Free 프로젝트에 빈 스키마만 준비했습니다. 아래의 `production`은 **새 스테이징 프로젝트 안의 Neon 기본 브랜치 이름**이며 공개 서비스의 운영 DB가 아닙니다.

| 항목 | 실제 확인한 상태 |
|---|---|
| 프로젝트 | `happy-riina-day-staging` (`proud-mountain-10359481`) |
| Neon 브랜치 | `production` (`br-morning-dawn-bimc4o2q`) |
| DB | `happy_riina_day_staging` |
| 위치·버전 | AWS Singapore, PostgreSQL 17.12 |
| 마이그레이션 | `0001`은 12/1, `0002`·`0003`은 12/2, `0004`는 12/3에 적용. 각각 명시적 트랜잭션의 COMMIT 확인 |
| 테이블·행 수 | 12/2 public 테이블 18개에서 12/3 집계 테이블 추가 후 19개. `community_settings`만 1행이며 사용자·글·후기·사진·집계는 0행 |
| 사진 예약 구조 | `parent_type`·`parent_id`·`object_path` 3열, 부모 연결 CHECK와 추가 인덱스 3개 확인 |
| 익명 DB 테이블 권한 | `PUBLIC`에 부여된 테이블 권한 0건 |
| 저장 한도 | 838,860,800 bytes(800MiB), 사용·예약 0 bytes |
| 쓰기·조회 스위치 | 커뮤니티·업로드·미디어 조회 모두 초기값 true. Worker는 아직 미연결 |
| 앱 DB 역할 | `happy_riina_day_app` 생성·권한 검증 완료. 사용자의 초기 비밀번호 설정 후 Hyperdrive의 연결 검사·구성 생성 성공 |
| Hyperdrive | `happy-riina-day-staging`, ID `39043d8344464c938bc90b7109711217`. 앱 계정·직접 연결 호스트·DB와 캐싱 비활성화 저장 확인 |
| Workers 주소 | 계정 하위 도메인 `mangang0713.workers.dev` 확인 후 예정 주소를 설정. 12/4 `https://happy-riina-day-staging.mangang0713.workers.dev`에 테스트 배포 |
| R2 | 12/3 사용자 결제 절차 완료 후 활성화 확인. `happy-riina-day-staging-media` Standard 버킷 생성, 공개 액세스 사용 안 함, 파일 0 bytes |
| Worker | 12/4 secret 8개 등록·테스트 배포 완료. 기본 요청 13개 확인. R2 binding을 사용하는 실제 사진 요청은 미검증 |

Cloudflare 계정의 이메일 인증도 확인했습니다. 비밀값·DB 비밀번호·연결 문자열은 문서나 출력에 남기지 않았습니다. Neon의 추가 Object Storage·Functions·Auth 등은 활성화하지 않았습니다. 테이블 구조 확인은 원격 앱 연결·로그인·CRUD·Turnstile 성공 검증을 대신하지 않습니다.

### 앱 전용 DB 역할 구성과 남은 연결 단계

Neon Console/API의 기본 역할 생성은 `neon_superuser` 멤버십을 부여할 수 있으므로, SQL로 권한이 제한된 역할을 구성합니다. [Neon 역할 관리](https://neon.com/docs/manage/roles)

아래 SQL은 **2026-12-02 사용자 승인 후 스테이징 DB에 적용했고 COMMIT을 확인했습니다**. 적용 내용 보존용이며 재실행할 명령이 아닙니다. 동일한 역할이 이미 있으면 기존 권한을 임의로 바꾸지 않고 중단합니다. 비밀번호는 포함하지 않습니다.

```sql
begin;
do $$
begin
  if current_database() <> 'happy_riina_day_staging' then
    raise exception '스테이징 DB에서만 실행할 수 있습니다.';
  end if;
  if exists (select 1 from pg_roles where rolname = 'happy_riina_day_app') then
    raise exception '기존 역할을 먼저 검토해야 합니다.';
  end if;
  create role happy_riina_day_app login nosuperuser nocreatedb nocreaterole
    noinherit noreplication nobypassrls password null;
end $$;

grant connect on database happy_riina_day_staging to happy_riina_day_app;
grant usage on schema public to happy_riina_day_app;
grant select, insert, update, delete on
  "user", session, account, verification, profiles, user_media_usage,
  guestbook_posts, schedule_likes, schedule_reviews, community_media,
  content_reports, media_quota_reservations, community_rate_limits,
  community_public_rate_limits, content_appeals, content_appeal_results
  to happy_riina_day_app;
grant select on admin_members to happy_riina_day_app;
grant select, update on community_settings to happy_riina_day_app;
commit;
```

- UUID·text 키만 사용하므로 sequence 권한은 추가하지 않습니다. 스키마·역할 생성, 테이블 소유권, TRUNCATE, 관리자 명단 수정 권한도 부여하지 않습니다. 향후 새 테이블은 필요한 권한을 별도 검토합니다.
- 생성 직후에는 비밀번호가 없어 비밀번호 인증으로 접속할 수 없습니다. 실제로 Neon Console의 Reset password가 `cannot update password for role without password`로 실패했습니다. 비밀번호가 없는 SQL 역할을 Console에서 바로 초기 설정할 수 있다고 안내한 경로는 이번 계정에서 유효하지 않았습니다. 계정을 삭제하거나 권한을 높이지 않고 초기 비밀번호부터 등록해야 합니다.
- 연결 전 `pg_roles`의 superuser/createdb/createrole/bypassrls가 모두 false인지, 관리자 역할 멤버십과 DB·스키마·테이블 소유권이 없는지, public 스키마 CREATE 및 admin_members 쓰기·테이블 TRUNCATE 권한이 없는지 확인합니다. 명시한 DML 권한과 실제 Worker 요청도 확인합니다.
- 적용 직후 실제 권한 조회 결과: superuser·createdb·createrole·inherit·replication·bypassrls 모두 false, 역할 멤버십 0개, DB·스키마·public 객체 소유 0개였습니다. DB CONNECT·public USAGE는 true, DB CREATE·public CREATE는 false였습니다. 16개 테이블의 SELECT/INSERT/UPDATE/DELETE, 관리자 명단 SELECT만, 운영 설정 SELECT/UPDATE만 허용됨을 확인했습니다. TRUNCATE 가능 테이블과 타인에게 재부여 가능한 테이블 권한은 각각 0개였습니다.
- 초기 설정 대안으로 스테이징 DB·제한된 앱 역할을 확인하고, DB 내부에서 무작위 임시 비밀번호를 생성해 SCRAM-SHA-256으로 설정하는 SQL을 Editor에 준비했습니다. 비밀번호 값 자체는 Editor 입력문이나 결과에 포함하지 않습니다. 사용자가 초기 설정·Reset password 절차를 마쳤다고 알려왔고 이후 Hyperdrive 연결 생성에도 성공했습니다. SQL Run의 화면 결과 자체는 사용자 확인과 구분합니다. [Neon의 SQL 비밀번호 설정 안내](https://neon.com/docs/manage/roles)
- 최종 비밀번호는 사용자가 직접 설정·보관하며 채팅·문서·명령 인수에 붙여 넣지 않습니다. 사용자가 Hyperdrive 암호 칸에 직접 입력하고 연결 생성을 승인했습니다. 연결 문자열·비밀번호는 Git이나 도구 출력에 남기지 않았습니다. 권한 카탈로그 검증과 연결 생성 성공은 실제 Worker API 동작 검증을 대체하지 않습니다.
- Neon Connection details에서 `happy_riina_day_app`을 선택하고 Connection pooling을 껐습니다. 직접 연결 호스트 `ep-silent-dust-biecex80.c-5.ap-southeast-1.aws.neon.tech`, 포트 5432와 스테이징 DB로 Hyperdrive를 생성했습니다. 저장된 설정 화면에서 계정·호스트·DB·캐싱 비활성화, 최대 연결 수 20, SSL 모드 `require`를 확인했습니다. Cloudflare 안내상 이 기본 모드는 TLS 암호화와 WebPKI 기반 서버 인증서 검증을 수행합니다. 사용자 지정 CA·클라이언트 인증서는 추가하지 않았습니다. [Hyperdrive TLS 안내](https://developers.cloudflare.com/hyperdrive/configuration/tls-ssl-certificates-for-hyperdrive/)
- 실제 Hyperdrive ID는 `env.staging.hyperdrive`에만 반영했습니다. 기본 로컬 DB 연결, 미생성 R2 버킷 이름, Cron 비활성화는 유지합니다. Worker 배포·실제 API 요청·스테이징 OAuth와 Turnstile 검증은 아직 진행하지 않았습니다.
- 이 역할은 서버가 사용하는 계정입니다. 브라우저에는 제공하지 않습니다. 사용자별·관리자별 권한은 Hono가 요청마다 검사하므로 역할 분리만으로 기능 QA가 끝난 것은 아닙니다.
- Neon의 **connection pooling을 끈 직접 연결**을 사용해 Cloudflare Hyperdrive에 연결합니다. 연결 문자열 전달은 해당 앱 역할과 위 스테이징 DB로 한정해 확인받고, query caching은 계속 끕니다. [Cloudflare Neon 연결 안내](https://developers.cloudflare.com/hyperdrive/examples/connect-to-postgres/postgres-database-providers/neon/)

R2 구독은 무료 포함량을 초과하면 청구되고 자동 갱신될 수 있으므로 최종 구독 동의 직전에 확인받습니다. DB 역할·Hyperdrive 연결·R2 준비가 끝나도 실제 스테이징 배포와 운영 데이터 이전은 별도 단계입니다.

### Hyperdrive ID 반영 후 검사

- `npm run build`, `npm run lint`, Worker 타입 검사를 포함한 `npm run worker:staging:build`, `git diff --check`가 통과했습니다.
- 스테이징 빌드는 실행 프로세스에만 모의 공개 site key를 지정했습니다. 실제 Turnstile 연결 검증은 아닙니다. Wrangler dry-run 출력에서 새 Hyperdrive ID와 스테이징 R2 이름, `staging.invalid` 주소를 확인했으며 실제 업로드·배포는 하지 않았습니다.
- R2 이름이 dry-run에 표시되어도 버킷의 실제 존재를 의미하지 않습니다. R2 구독·버킷·실제 Worker 주소·스테이징 전용 secret/OAuth callback·Turnstile 준비와 원격 기능 QA가 남아 있습니다.
- 지도 번들 크기와 정적/동적 import 혼용에 대한 기존 빌드 경고는 남아 있습니다. 이번 변경으로 기능 코드나 DB 스키마를 추가하지 않았으므로 API 테스트를 다시 실행한 것으로 기록하지 않습니다.

### 예정 주소와 공개 배포 전 남은 조건

Cloudflare Workers 목록에서 계정 하위 도메인 `mangang0713.workers.dev`와 아직 생성된 애플리케이션이 없음을 확인했습니다. `BETTER_AUTH_URL`과 `APP_ORIGIN`은 예정 주소 `https://happy-riina-day-staging.mangang0713.workers.dev`로 맞췄습니다. 이 주소의 실제 제공·OAuth 복귀 동작은 아직 검증하지 않았습니다.

주소 변경 후 Wrangler의 `--dry-run --env staging`과 `git diff --check`가 통과했습니다. 당시 로컬 스테이징 프런트 환경 파일과 `.dev.vars.staging`은 없었으며, 12/3 별도 파일로 준비한 결과는 아래에 기록합니다. 개발용 콜백과 Turnstile hostname은 이후 12/3 추가 저장했으며 Worker secret 원격 등록과 실제 인증 QA는 남아 있습니다.

개발용 소셜 앱에 **2026-12-03 추가 저장한 콜백**은 다음과 같습니다. 기존 localhost 콜백과 운영 Supabase 앱 설정은 유지했습니다. Worker는 아직 미배포이며 이 주소를 통한 실제 로그인 성공은 검증하지 않았습니다.

- Google: `https://happy-riina-day-staging.mangang0713.workers.dev/api/auth/callback/google`
- X: `https://happy-riina-day-staging.mangang0713.workers.dev/api/auth/callback/twitter`
- Kakao: `https://happy-riina-day-staging.mangang0713.workers.dev/api/auth/callback/kakao`
- Turnstile 허용 hostname: `happy-riina-day-staging.mangang0713.workers.dev`

공개 전환을 결정하기 전에는 아래 순서를 완료해야 합니다.

1. R2 구독 조건에 대한 명시적 동의 후 private Standard 버킷을 만들고 공개 URL·도메인을 켜지 않습니다. 12/2 활성화 클릭은 자동 승인 검토가 정확한 구독 동의 부족을 이유로 거절하여 실행되지 않았습니다.
2. 스테이징 전용 Better Auth secret, OAuth 값과 Turnstile 값을 등록하고 개발용 제공자의 새 콜백을 준비합니다. 로컬 Better Auth secret은 재사용하지 않습니다.
3. 별도 승인 후 테스트 Worker를 배포하여 소셜 로그인·프로필·글·사진·신고·관리·이의제기·삭제와 실패 경로를 실제 새 주소에서 QA합니다.
4. 사용량·중단 스위치·Cron·모바일 쿠키를 확인하고 실제 데이터의 반복 이관·행 수/관계/파일 해시 대조·복구를 검증합니다. 그 전까지 Supabase와 GitHub Pages가 운영 원본입니다.

테스트 Worker 배포와 공개 서비스 전환은 서로 다른 승인 단계입니다. 이번 준비에서는 둘 다 실행하지 않았습니다.

### 2026-12-03 R2 활성화 시도: 결제수단 등록 단계에서 중단

사용자가 R2 구독 활성화 시도를 명시적으로 승인하면서, 결제수단 등록을 요구하면 그때 다시 결정하겠다고 요청했습니다. 안내된 무료 포함량·초과 과금·자동 갱신 조건의 `내 계정에 R2 구독 추가`를 눌렀고, `/r2/checkout/payment`에서 카드 번호·유효기간·보안 코드·청구 주소 및 마지막 `R2 활성화` 버튼을 확인했습니다.

사용자가 정한 중단 조건에 따라 이 화면에서 멈췄습니다. 결제수단 선택·결제정보 입력·최종 활성화는 실행하지 않았고 R2 버킷도 만들지 않았습니다. 구독 활성화가 완료된 것으로 기록하지 않습니다. 다음 단계는 사용자의 결제수단 등록 여부 결정이며, 등록을 보류하면 원격 사진 저장소 연결은 대기하고 로컬 R2로 검증할 수 있는 작업만 계속합니다.

### 2026-12-03 사진 요청 상한: 로컬 코드 구현

사용자가 결제 정보 입력을 직접 진행하는 동안, 앞서 제안한 사진 조회 50,000회/일·업로드 1,000회/일 상한을 Worker에 연결했습니다. 한국 날짜별 DB 카운터를 R2 `get`·`put` 직전에 조건부 증가합니다. 계정·익명 요청을 모두 합치고 관리자도 우회하지 않으며, 실패한 저장소 시도도 집계합니다. 사진 삭제·텍스트 조회·정적 지도는 이 상한으로 막지 않습니다.

- 추가 파일: `media-budget.ts`, 단위·HTTP 경계·로컬 PostgreSQL 통합 테스트, `0004_media_daily_usage.sql`.
- DB가 응답하지 않거나 새 테이블이 없으면 `503 MEDIA_USAGE_UNAVAILABLE`, 당일 한도 소진 시 읽기·쓰기별 오류 코드와 HTTP 429를 반환하고 유료 R2 호출을 생략합니다.
- 업로드가 예산 확인에서 막히면 파일 저장 없이 용량 예약을 해제합니다. R2 저장 결과가 불확실하거나 DB 확정 실패 후 파일 정리도 실패하면 예약 용량을 유지해 만료 정리에서 다시 삭제합니다. 삭제 실패 파일이 용량 집계 밖에 남는 경로를 줄이기 위한 보완입니다.
- 코드 검사에서는 실제 Cloudflare·운영 사진을 사용하지 않습니다. SQL 적용·Neon 권한 추가·실제 배포는 실행하지 않았습니다. 새 마이그레이션을 적용하기 전에는 새 Worker의 사진 기능이 차단됩니다.
- 최초 검사 시 Docker 엔진 연결이 없어 실제 PostgreSQL 검사는 건너뛰었습니다. 이후 Rancher Desktop을 시작해 실행한 결과는 아래 로컬 DB 검사 항목에 구분해 기록합니다.
- 검증 결과: Worker 테스트 58개 통과·DB 통합 테스트 6개 건너뜀, `npm run worker:typecheck`, `npm run build`, `npm run lint`, 변경한 TypeScript 파일의 Prettier 검사와 `git diff --check` 통과입니다. 추가한 테스트는 22개이며 모의 사용량 DB·R2로 한도 경계, 장애 시 차단, 권한 미통과 시 미집계, 저장소 호출 순서, 예약 해제/유지와 Turnstile 거절 유지를 확인했습니다.
- 모의 공개 site key를 프로세스에만 지정한 `npm run worker:staging:build`도 통과했습니다. 실제 업로드·Worker 배포는 하지 않았고 R2 버킷의 존재나 실제 요청 집계를 검증한 결과로 사용하지 않습니다.

이 장치는 계정 전체 청구액의 절대 상한이 아닙니다. 다른 R2 경로·버킷, 저장 파일의 실제 정리 상태, 다른 Cloudflare·Neon·OAuth 서비스의 사용량은 별도로 확인합니다. 결제 화면을 자동으로 조작하거나 공개 배포를 진행하지 않았습니다.

### 2026-12-03 R2 활성화 확인과 비공개 버킷 생성

사용자가 결제 정보 입력을 직접 완료했다고 알린 뒤 R2 Overview에서 구독 활성화를 확인했습니다. 활성화 화면의 청구 기간은 12/3~1/3이며, 버킷 생성 직전 표시 사용량은 저장 0 bytes·Class A/B 0회·청구 사용량 $0.00였습니다. 사용량 집계에는 지연이 있을 수 있고 이 화면 수치가 향후 비용을 보장하지 않습니다. 결제 정보는 읽거나 문서에 기록하지 않았습니다.

`happy-riina-day-staging-media`를 기본 위치 선택인 Asia Pacific·Standard로 생성했습니다. 생성된 버킷의 공개 액세스가 `사용 안 함`이고 크기가 0 bytes인 것을 확인했습니다. 파일 업로드·공개 r2.dev·사용자 지정 도메인·S3 접근 키 생성은 하지 않았습니다. `wrangler.toml`의 스테이징 버킷 이름과 일치하며 실제 Worker를 배포하거나 사진 요청을 실행하지는 않았습니다.

원격 사용량 차단을 적용하려면 로컬 SQL 동시성 검증 후 `0004`를 검토·적용해야 합니다. R2 구독 활성화 자체가 사진 일일 상한 코드를 실행하거나 계정 전체 과금을 차단하는 것은 아닙니다.

### 2026-12-03 실제 로컬 DB 검사와 다음 순서

- Rancher Desktop을 공식 `rdctl`의 백그라운드 시작 명령으로 실행했고 기존 PostgreSQL 컨테이너가 healthy 상태임을 확인했습니다. 볼륨 삭제·초기화나 기존 다른 컨테이너 변경은 하지 않았습니다.
- 제한된 실행 환경에서는 `connect EACCES 127.0.0.1:5433`으로 연결 전에 실패했습니다. 로컬 연결을 허용한 실행에서 `media-budget.integration.test.ts`의 3개 검사가 모두 통과했습니다. 새 임시 QA 스키마에만 실제 `0004` SQL을 적용했습니다.
- 읽기·쓰기 각각 남은 예산이 2회일 때 12개 동시 요청 중 2개만 성공하고 10개는 HTTP 429에 해당하는 오류로 거절됐습니다. 저장 카운터가 한도를 넘지 않았고 한국 날짜별·작업별 예산 분리도 확인했습니다.
- 검사 전후 public 테이블 18개·방명록 4건·후기 1건·사진 1건이 동일했고 `qa_media_budget_%` 스키마는 0개였습니다. 기존 로컬 public 스키마와 Neon에는 `0004`를 적용하지 않았습니다. 앞서 통과한 모의 검사 58개와 이번 실제 DB 검사 3개는 서로 다른 실행 결과입니다. 기존 다른 DB 검사 3개를 이번에 재실행한 것으로 기록하지 않습니다.

다음 작업은 `0004`의 스테이징 적용과 제한된 앱 역할의 SELECT/INSERT/UPDATE 권한 확인, 스테이징 전용 Better Auth·OAuth·Turnstile 비밀값과 콜백 준비 순서입니다. 그 후 별도 승인받은 테스트 Worker 배포와 원격 QA를 진행합니다. 공개 서비스 전환·기존 데이터 이전은 그 이후 별도 단계이며, 이번 작업에서는 커밋·푸시·배포·Notion 수정을 하지 않았습니다.

### 2026-12-03 Neon 집계 테이블 적용과 인증 설정 분리

SQL Editor의 프로젝트·브랜치·DB와 적용 전 상태를 다시 확인했습니다. `happy_riina_day_staging`의 public 테이블은 18개였고 새 집계 테이블은 없었으며 사용자·방명록·후기·사진은 각각 0건이었습니다. DB 이름·테이블 미존재·제한된 앱 역할을 확인하는 보호 조건과 명시적 트랜잭션으로 `0004`를 적용했고 7개 문장의 마지막 COMMIT 및 성공 표시를 확인했습니다.

- 적용 후 public 테이블 19개, 집계·사용자·방명록·후기·사진 0행을 확인했습니다. 집계 테이블의 기본 키 1개와 CHECK 2개가 존재합니다.
- 앱 역할의 SELECT/INSERT/UPDATE는 true, DELETE/TRUNCATE는 false였고 PUBLIC 테이블 권한은 0건이었습니다. 기존 테이블·사용자 자료 변경이나 실제 R2 호출은 하지 않았습니다.
- 로컬 개발용 OAuth 3쌍과 Turnstile secret을 Git에서 제외된 `.dev.vars.staging`에 분리했습니다. Better Auth secret은 48바이트 난수로 새로 생성했으며 로컬 secret을 재사용하지 않았습니다. 값을 채팅·명령 출력·문서에 남기지 않았고 원격 Worker에 업로드하지 않았습니다.
- 기존 공개 site key를 스테이징 전용 `.env.worker-staging.local`에 분리했습니다. 비밀값은 이 프런트 설정에 넣지 않았습니다. 이 파일 생성은 새 hostname 허용이나 실제 Turnstile 성공 확인을 의미하지 않습니다.

기존 로컬 public 스키마에는 `0004`를 적용하지 않았습니다. 다음 단계는 개발용 OAuth 앱의 스테이징 콜백과 Turnstile hostname 등록, Worker secret의 원격 등록입니다. 별도 승인 전까지 테스트 Worker 배포와 공개 서비스 전환은 진행하지 않습니다.

실제 공개 site key가 있는 분리 설정 파일로 `npm run worker:staging:build`(Worker 타입 검사·정적 빌드·Wrangler dry-run)가 통과했습니다. 출력 binding은 실제 Hyperdrive ID·비공개 R2 버킷·예정 스테이징 주소였고 업로드는 실행되지 않았습니다. 정적 산출물 26개에서 서버 비밀값 5종이 검출되지 않았으며 새 Better Auth secret이 기존 로컬 값과 다름을 값 출력 없이 확인했습니다. 지도 번들 크기와 기존 import 혼용 경고는 남아 있습니다.

처음에는 Google·X와 Turnstile의 추가 주소 초안을 준비하고 저장 직전 확인을 기다렸습니다. Kakao는 개발자 세션이 만료되어 사용자가 직접 다시 로그인했습니다. 이후 사용자께서 `개발용 주소 추가 저장해줘`라고 승인한 뒤 아래 변경을 저장·확인했습니다.

| 개발용 설정 | 저장·재조회 결과 |
|---|---|
| Google `H1-KEY Activity Archive Local` | 스테이징 JavaScript 원본과 Google callback 추가. 저장 완료 메시지를 확인하고 다시 열어 localhost 원본·callback도 유지됨을 확인 |
| X `happyriinadaylocal` (33606374) | Twitter callback 추가. 저장 후 설정을 다시 열어 localhost·스테이징 callback 2개 확인. 앱 유형·요청 권한·이메일 요청 설정은 변경하지 않음 |
| Kakao `Happy Riina Day Local Dev` (1636907) | 카카오 로그인 redirect URI 추가. 저장 후 REST API 키 설정을 다시 열어 localhost·스테이징 callback 2개 확인. 시크릿·활성화 상태·비즈니스 인증 URI는 변경하지 않음 |
| Turnstile 기존 위젯 | `happy-riina-day-staging.mangang0713.workers.dev` 추가. 업데이트 완료 메시지와 호스트 수 4→5를 확인. 기존 호스트·관리형 모드·사전 승인 없음 설정 유지 |

Worker secret 원격 등록·Worker 배포·실제 로그인·Turnstile 성공 검증은 하지 않았습니다. 이 변경은 개발용 추가 주소 등록이며 공개 사이트·Supabase 운영 OAuth 앱 전환은 아닙니다.

### 2026-12-04 배포 도구 연결과 실행 보류

- Wrangler의 첫 localhost 복귀 방식은 승인 결과를 기다리는 시간이 만료돼 실패했습니다. 사용자가 승인한 동일 범위의 공식 장치 인증으로 다시 연결했고 CLI의 로그인 성공과 계정 ID 일치를 확인했습니다.
- 권한은 `user:read`, `account:read`, `workers_scripts:write`, `offline_access`만 요청했습니다. 기본 권한 목록이 없다는 CLI 경고 때문에 다른 서비스 권한을 추가하지 않았습니다.
- Wrangler가 안내한 `@napi-rs/keyring@1.3.0`을 전역 보조 모듈로 설치했습니다. 인증 정보는 암호화 파일로 저장되고 암호화 키는 Windows Credential Manager가 보관하는 상태임을 CLI에서 확인했습니다. 프로젝트 의존성·인증 토큰 값은 문서에 추가하지 않았습니다.
- Worker 모의 검사 58개 통과·DB 검사 6개 건너뜀, `npm run lint`, 기본 `npm run build`, 타입 검사를 포함한 `npm run worker:staging:build`, `git diff --check`가 통과했습니다. 실제 DB 동시성 검사 3개는 12/3 기록이며 이번에 재실행한 것으로 표시하지 않습니다. 스테이징 공개 산출물 26개에서 서버 비밀값이 검출되지 않은 것도 다시 확인했습니다.
- 읽기 전용 `secret list` 결과 `happy-riina-day-staging` Worker는 아직 없었습니다. 이어진 비밀값 일괄 등록 명령은 실행 전에 자동 승인 검토가 거절했습니다. 이유는 **비밀값 8개의 외부 Cloudflare 전송과 미존재 Worker 자동 생성까지 포함하면 명시적으로 승인한 범위를 넘는다**는 것이었습니다. 명령은 시작되지 않았으므로 Worker 생성·비밀값 업로드·실제 배포는 이루어지지 않았습니다.

재개 시 확인할 구체적 범위는 Cloudflare 계정 `cf88b58b4086927dba95b572549515be`에 `happy-riina-day-staging`을 새로 생성하고, 아래 8개 값을 해당 Worker의 암호화된 secret으로 등록한 뒤 검증한 스테이징 정적 파일·API만 `https://happy-riina-day-staging.mangang0713.workers.dev`에 테스트 배포하는 것입니다.

- `BETTER_AUTH_SECRET`: 새로 생성한 스테이징 로그인 보호 키
- `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: 기존 개발용 Google 앱
- `TWITTER_CLIENT_ID`, `TWITTER_CLIENT_SECRET`: 개발용 X 앱 33606374
- `KAKAO_CLIENT_ID`, `KAKAO_CLIENT_SECRET`: 개발용 Kakao 앱 1636907
- `TURNSTILE_SECRET_KEY`: 스테이징 hostname을 허용한 위젯의 서버 검증 키

값은 Git 제외 파일 `workers/community-api/.dev.vars.staging`에서 읽으며 명령 인수·공개 빌드·문서에 노출하지 않습니다. Worker 생성·비밀값 전송·테스트 배포 범위의 명시적 승인을 받은 뒤 같은 명령을 다시 실행합니다. GitHub Pages·Supabase는 계속 운영 원본이며 실제 사용자 데이터 이전과 커밋·푸시는 이번 단계에 포함하지 않습니다.

### 2026-12-04 승인 후 스테이징 배포와 기본 원격 검사

새 Worker 생성·비밀값 8개 등록·테스트 배포 범위를 구체적으로 제시한 뒤 사용자가 진행을 승인했습니다. 초기 승인 검토의 거절과 구분하며, 아래 결과는 후속 승인 후 실제 실행한 내용입니다.

| 항목 | 확인 결과 |
|---|---|
| Worker·주소 | `happy-riina-day-staging`, `https://happy-riina-day-staging.mangang0713.workers.dev` |
| 배포 버전 | `a8a14c33-ea61-43ec-a5b6-c069d99b044d` |
| 정적 파일·시작 시간 | 26개 파일 업로드, Worker gzip 392.68KiB, CLI의 시작 시간 49ms. 요청별 CPU 사용량 측정과는 다름 |
| 연결 | Hyperdrive `39043d8344464c938bc90b7109711217`, private R2 `happy-riina-day-staging-media`, 스테이징 origin 2개 변수 |
| 비밀값 | 지정한 8개 이름과 `secret_text` 유형을 조회. 실제 값은 출력하지 않음 |
| 예약 실행 | 스테이징 Cron은 빈 목록 유지 |

첫 등록 명령에서 `--name happy-riina-day-staging`과 `--env staging`을 함께 지정해 Wrangler가 환경 접미사를 한 번 더 붙였습니다. 이 때문에 `happy-riina-day-staging-staging`이라는 불필요한 임시 Worker가 생성됐습니다. 명령의 이름 옵션을 중복 지정한 구현 실수이며, 이후 `--name`을 제거해 설정 파일의 정확한 이름을 사용했습니다.

잘못 만든 항목은 CLI 정리 명령을 실행했습니다. 정리 명령은 KV 목록 권한 오류로 종료됐지만, 이후 Cloudflare의 필터 없는 Workers 목록에 정상 Worker 1개만 존재하고 중복 이름의 `secret list`가 `Worker not found`를 반환함을 확인했습니다. 불필요한 항목이 남지 않았으며 이를 위해 KV 등 추가 권한을 승인받지는 않았습니다. 이 항목에 DB·R2 binding이나 사용자 콘텐츠를 연결한 적은 없습니다.

기본 원격 검사는 로그인 쿠키 없이 다음 13개 요청을 보냈습니다.

| 요청 | 실제 결과 |
|---|---|
| `/`, `/archive`, `/guestbook`, `/account` | 각각 HTML 200, SPA root 존재 |
| `/health` | 200, `status: ok` |
| `/api/v1/providers` | 200, Google·X·Kakao 활성 목록 |
| `/api/v1/settings` | 200, 공개 기능 스위치 3개만 반환 |
| `/api/v1/guestbook`, 5/2 일정 후기 조회 | 각각 200, 빈 배열 |
| `/api/v1/me`, `/api/v1/admin/settings` | 각각 401 `UNAUTHORIZED` |
| 미존재 API | 404 `NOT_FOUND` |
| 비로그인 방명록 POST `{}` | 401 `UNAUTHORIZED`, 글 생성 없음 |

인앱 브라우저의 실제 계정 화면에 로그인 버튼 3개가 표시됐고 브라우저 오류 로그는 0개였습니다. Google 로그인을 시작해 계정 선택 화면까지 확인했으며, 사용자 직접 선택·승인과 스테이징 복귀는 아직 확인 전입니다. 이 기본 검사는 실제 로그인·사진 업로드·R2 사용량 집계·Turnstile 성공·관리자 권한 검증을 대신하지 않습니다.

Wrangler는 요청한 최소 권한에 R2 존재 확인 권한이 없어 자동 자원 생성을 건너뛴다는 경고를 냈습니다. 기존에 생성한 버킷 이름으로 배포는 성공했으나 실제 사진 API를 통한 R2 동작은 다음 QA에서 확인합니다. 경고를 없애기 위해 토큰 권한을 넓히지 않았습니다. GitHub Pages·운영 Supabase 데이터·실제 사용자 계정과 콘텐츠는 이전하지 않았고 커밋·푸시·Notion 수정도 하지 않았습니다.

### 2026-12-07 Google 계정·사진·사용량 원격 QA

사용자가 직접 승인한 Google 로그인 세션으로 별도 스테이징을 검사했습니다. 12/4 저장된 QA 방명록과 합성 사진을 확인하고, 12/7 QA 후기와 같은 합성 사진을 한 장 추가했습니다. 다른 이용자 콘텐츠나 운영 Supabase를 변경하지 않았습니다.

| 검사 | 실제 결과 |
|---|---|
| 로그인·프로필 | Google 로그인 후 계정 정보 표시. 표시 이름을 QA 이름으로 바꾸면 기존 방명록에도 반영되며, 확인 후 원래 이름으로 복구함 |
| 방명록 | QA 글 1건의 본문 수정 후 사진 유지, 새로고침 후 수정 내용 유지 |
| 후기 | `schedule-2026-05-02-01`에 QA 후기 1건·별점 4 저장 후 본문·별점 5로 수정. 새로고침 후 내용과 사진 유지 |
| 좋아요 | 0→1→0 전환, 마지막 공개 조회와 DB 집계 모두 0 |
| 내 게시글 | 방명록 1건·후기 1건, 합계 2건 표시 |
| Turnstile | 실제 보호된 작성·수정·사진 저장 성공. 숨겨진 위젯 표시 여부만으로 성공을 판단하거나 검증을 우회하지 않음 |
| 파일 전달 | QA 사진 2개 모두 익명 조회 200, `image/webp`, 각 4,058바이트. SHA-256이 로컬 합성 원본과 일치하고 `nosniff` 헤더 존재 |
| 권한 | 비로그인·가짜 세션의 QA 방명록 수정 요청 모두 401 `UNAUTHORIZED`, 본문 불변. 로그인한 일반 계정의 관리자 설정 조회는 `ADMIN_REQUIRED`로 거절 |

Neon SQL Editor에서 읽기 전용 집계로 확인한 결과입니다. 사용자 ID·이메일·OAuth 토큰·비밀값은 조회 결과나 문서에 남기지 않았습니다.

| 저장량·집계 항목 | 조회 값 |
|---|---|
| QA 방명록·후기·사진 | 각각 1·1·2건 |
| QA 파일 합계 / 계정 사용량 / 전체 사용량 | 모두 8,116바이트, 계정 사진 수 2장 |
| 계정 예약 장수·바이트 / 전체 예약 바이트 / QA 업로드 예약 | 모두 0 |
| 일일 R2 호출 집계 12/4 | 읽기 1, 쓰기 1 |
| 일일 R2 호출 집계 12/7 | 읽기 6, 쓰기 1. 이 값은 조회 시점의 누계이며 이후 사진 조회에 따라 증가 가능 |

사진 성공 응답에서 `Cache-Control: private, max-age=60`을 확인했습니다. 이는 숨김·삭제 후 새로 요청해도 브라우저가 최대 60초 동안 기존 파일을 재사용할 수 있는 위험이며, 실제 숨김·삭제 후의 캐시 재사용을 재현한 것은 아닙니다. 로컬 코드의 성공 응답과 신규 R2 객체 메타데이터를 `private, no-store`로 맞추고 두 헤더 계약을 기존 라우트 검사에 추가했습니다. 이미 표시된 사진을 강제로 회수하는 기능은 아닙니다. 이 보완은 재배포 전이며 현재 배포 버전은 12/4와 같습니다.

로컬 검사는 `npm run worker:test` 58개 통과·DB 연동 검사 6개 건너뜀, `npm run worker:typecheck`, `npm run build`, `npm run lint`, 변경 TypeScript 파일의 Prettier 검사와 `git diff --check`를 통과했습니다. 실제 DB 동시 한도 검사 3개의 통과 기록은 12/3 기록을 따르며, 이번 헤더 보완 때문에 다시 실행한 것으로 표시하지 않습니다. 기존 지도 번들의 크기와 정적·동적 import 혼용 경고는 남아 있습니다.

**남은 확인:** 사진만 삭제한 뒤 본문 보존·R2 접근 차단·용량 반환, QA 글 삭제와 정리 후 집계, X·Kakao 스테이징 OAuth, 신고자 숨김·관리자·이의제기 승인/기각, 원격 무효 Turnstile 차단과 한도 경계, Cron 실행입니다. QA 방명록·후기 2건과 합성 사진 2장은 아직 보존 중이며, 브라우저 영구 삭제는 정확한 대상을 확인받은 뒤 진행합니다. 커밋·푸시·보완 코드 재배포·Notion 수정은 하지 않았습니다.

### 2026-12-07 승인 후 캐시 보완 배포·QA 자료 정리

사용자가 스테이징 재배포와 지정한 QA 방명록 1건·5/2 후기 1건·합성 사진 2장의 영구 삭제를 승인했습니다. 기존 배포와 같은 테스트 Worker·Neon·R2만 사용했으며 GitHub Pages·Supabase 운영 데이터는 변경하지 않았습니다.

1. 성공 사진 응답의 `private, no-store` 보완을 버전 `9e6f1a2e-1098-4e35-b7c1-66d1706ea7fd`로 배포했습니다. 삭제 전 QA 사진 2개를 세션 없이 조회해 200, `image/webp`, 각 4,058바이트, 원본 SHA-256 일치와 새 헤더를 확인했습니다.
2. 방명록의 사진만 먼저 삭제했습니다. 본문과 후기 사진은 유지되고, Neon 집계의 사진 수 2→1장과 파일·계정·전체 사용량 8,116→4,058바이트, 예약량 0을 확인했습니다.
3. 승인받은 방명록과 후기를 삭제했습니다. 후기 첨부 사진은 글과 함께 정리됐으며 공개 방명록·후기, 내 게시글 모두 0건입니다. QA 사진 행·전체 미디어 행, 계정 사진 수·사용 바이트, 전체 저장량, 계정·전체 예약량과 업로드 예약은 모두 0입니다.
4. 삭제 사진 URL은 404로 차단됐지만 초기 404 응답에는 캐시 헤더가 없었습니다. 같은 사진 조회 경로에서 오류 응답도 `no-store`로 처리하고 404·일시 R2 오류의 회귀 검사를 추가했습니다. 검사 후 같은 승인 범위에서 스테이징을 최종 버전 `be2313af-05eb-4e1b-a974-9b88f398a09a`로 재배포했습니다. CLI 시작 시간은 80ms이며 요청별 CPU 측정값은 아닙니다.
5. 최종 원격 검사는 `/health` 200, 삭제된 QA 사진 두 URL 각각 404 `NOT_FOUND`와 `Cache-Control: no-store`, 방명록·후기 조회 각각 200·0건을 확인했습니다. 삭제된 사진 조회는 R2 호출 예산을 추가로 사용하지 않습니다. 정리 직후 일일 집계는 12/4 읽기 1·쓰기 1, 12/7 읽기 10·쓰기 1을 유지했습니다. 좋아요도 0입니다.

최종 코드 검사는 Worker 테스트 59개 통과·DB 연동 검사 6개 건너뜀, Worker 타입 검사, 프런트엔드 build·lint, 스테이징 빌드·Wrangler dry-run, 변경 TypeScript 파일 Prettier 검사와 `git diff --check`를 통과했습니다. 실제 DB 동시 경계 검사를 이번에 다시 실행한 것으로 기록하지 않습니다. 기존 지도 번들 크기·import 혼용 경고는 남아 있습니다.

**확인 한계:** Cloudflare 대시보드 세션이 만료되어 R2 객체 목록의 빈 상태를 직접 재조회하지 못했습니다. API 삭제 성공·사진 URL 차단·DB 사용량 반환을 확인한 결과와 원본 버킷 객체 목록 검증은 구분합니다. 원격 무효 Turnstile 차단·상한 경계, X·Kakao 스테이징 OAuth, 신고·관리·이의제기·계정 탈퇴, Cron과 운영 데이터 이관은 남아 있습니다. 로컬 합성 원본 파일은 보존했고 커밋·푸시·Notion 수정은 하지 않았습니다.

### 2026-12-07 X·Kakao OAuth와 관리자 등록 준비

- Google 로그아웃 후 내 게시글의 로그인 요구 화면을 확인했습니다. X는 공식 승인 화면의 `@hessxl_`과 기존 개발 앱, 기존 `users.read`·`tweet.read` 범위를 확인한 뒤 스테이징 callback을 통과했습니다. `returnTo=/account/posts`를 보존해 내 게시글로 복귀했고, 계정 페이지에 공개 이름이 반영됐습니다. 공급자 권한을 추가하거나 이메일·게시물 API를 호출하는 코드를 넣지 않았습니다.
- X 로그아웃 후 사용자가 Kakao 계정 로그인을 직접 진행했습니다. Kakao callback 이후 기본 이름만 있는 계정은 `/account/setup?next=%2Fguestbook`으로 이동했습니다. `[QA] 카카오 검증`을 저장하자 방명록으로 복귀했고 DB에서도 같은 공개 이름이 저장됐음을 확인했습니다. 이 테스트용 이름은 스테이징 계정에 남겨 두었습니다.
- 읽기 전용 DB 집계는 Google 계정 2개·X 1개·Kakao 1개, 서로 다른 사용자와 프로필 각각 4개, 여러 공급자가 자동 연결된 사용자 0개였습니다. X·Kakao 각각의 내부 `.invalid` 식별값이 해당 공급자의 불변 계정 ID와 맞고 이메일 검증 상태가 false임을 값 노출 없이 개수로 확인했습니다. 실제 이메일·사용자 ID·OAuth 토큰은 출력하거나 문서에 남기지 않았습니다.
- 관리자 명단은 0명이며 앱 DB 역할에는 `admin_members` INSERT 권한이 없습니다. 별도 운영자 절차로만 등록하고, 이메일·닉네임으로 관리자 권한을 부여하지 않습니다. 방금 확인한 X 로그인 계정의 불변 식별값 지문에 한정한 임시 SQL을 Git 제외 `.wrangler/`에 준비했습니다. 스테이징 DB 이름·대상 1건·기존 관리자 0명·다른 공급자 미연결 조건이 모두 맞아야 1행만 추가됩니다.
- `EXPLAIN (FORMAT JSON, COSTS OFF)`로 실행 계획만 생성했습니다. `ANALYZE`나 실제 INSERT는 실행하지 않았으며 이후 조회에서도 등록 대상 1건·현재 관리자 0명·앱 INSERT 권한 false를 재확인했습니다. 최초 텍스트 형식 계획은 Neon 시각화기가 읽지 못했지만 JSON 형식으로 정상 표시됐습니다. 이는 관리자 등록 완료 기록이 아닙니다.
- 기존 로컬 관리자와의 추가 지문 대조는 Docker 연결이 없고 로컬 PostgreSQL이 연결을 거부해 미실행입니다. 스테이징의 실제 X 로그인 확인과 로컬 관리자 데이터 대조를 같은 검증으로 표시하지 않습니다. 관리자 권한 부여는 실행 직전 사용자 승인을 받은 뒤 진행합니다. 이번 단계에서는 런타임 코드·DB 스키마·배포·커밋·푸시·Notion을 변경하지 않았습니다.

### 2026-12-07~08 승인 후 관리자 등록·신고·숨김 QA

앞 항목의 관리자 등록 대기 상태 이후, 사용자가 지정한 스테이징 X 계정 1명에 대한 등록을 승인했습니다. 스테이징 DB 이름·OAuth 불변 식별값·후보 1건·기존 관리자 0명·다른 공급자 미연결 조건을 확인하는 준비된 SQL을 실행해 1행을 추가했습니다. 후속 집계에서 관리자 1명, 지정한 X 관리자 1명, Google·Kakao 관리자 0명과 앱 역할의 관리자 INSERT 권한 없음(false)을 확인했습니다. 실제 X 로그인으로 관리 페이지와 QA 신고 목록에 접근했습니다. 이메일이나 공개 닉네임으로 권한을 부여하지 않았으며 운영 Supabase 관리자는 변경하지 않았습니다.

삭제한 이전 QA 자료와 구분해 Kakao 작성자로 아래 자료를 새로 만들었습니다. Google 일반 계정으로 신고하고 X 관리자 계정으로 처리했습니다. 첨부 파일은 기존 로컬 합성 WebP 원본을 사용했습니다.

| QA 자료 | 숨김 QA 당시 상태 | 당시 남은 확인 |
|---|---|---|
| 방명록 `[QA] 이의제기 승인 시 자동 복원과 사진 접근을 확인하는 테스트 글입니다.` + 합성 사진 1장 | 사유와 함께 숨김, 숨김 시각 12/8 08:56 | 작성자 이의제기 → 승인 → 자동 재공개·사진 접근 복원 |
| 방명록 `[QA] 이의제기 기각 시 삭제와 사유 안내를 확인하는 테스트 글입니다.` + 합성 사진 1장 | 사유와 함께 숨김, 숨김 시각 12/8 08:56 | 작성자 이의제기 → 영구 삭제 대상 확인·승인 → 기각과 작성자 사유 표시 |
| 5/2 후기 `[QA] 후기 신고와 관리자 직접 숨김·복원 기능을 확인하는 테스트입니다.` (별점 5, 사진 없음) | 신고 기각 후 공개 유지, 직접 숨김·복원 후 다시 공개 | 작성자 화면 확인 및 최종 QA 정리 |

확인한 실제 동작은 다음과 같습니다.

- 첫 방명록 작성 시 `BOT_CHECK_FAILED`가 표시됐고 본문·사진 선택은 유지됐습니다. 직후 읽기 전용 DB 집계에서 글·후기·사진·예약·사용량은 모두 0, R2 쓰기 시도 누계는 기존 2회로 불변이었습니다. 정상 UI의 새 일회용 토큰으로 재시도한 작성과 이후 작성·사진 저장은 성공했습니다. 위젯이나 서버 검증을 끄지 않았습니다. 이때 별도 네트워크 캡처로 HTTP 상태를 확인하지는 않았으며, 의도적으로 만든 무효 토큰 원격 검사와는 구분합니다.
- 방명록 두 건 모두 신고 완료 대화상자가 나타났습니다. 신고 사유 입력·사유 생략을 각각 확인했고, 신고자 목록에서 두 글이 숨겨졌습니다. 신고자 계정의 첨부 사진 직접 접근도 `NOT_FOUND`로 차단됐습니다. 후기 신고 후에도 신고자 목록은 0건이 됐으나 후기 완료 알림의 형태는 별도로 캡처하지 않았습니다.
- X 관리자에게 미처리 신고 3건이 보였습니다. 방명록 두 건은 작성자에게 표시할 QA 사유를 남겨 숨겼고, 후기 신고는 기각했습니다. 미처리 신고가 0건이 됐으며 후기 본문은 공개 상태로 유지됐습니다. 관리자의 후기에는 신고 버튼 대신 숨김 처리가 표시됐습니다.
- 관리자 숨김 목록에서 방명록 두 건의 사유·본문·보존 기한과 첨부 사진을 확인했습니다. 사진 두 장 모두 브라우저의 이미지 로딩 완료와 실제 이미지 크기가 확인됐습니다. 숨김 목록의 삭제 예정 시각은 12/15 08:56입니다.
- 후기 직접 숨김 완료 대화상자 이후 공개 후기 수가 1→0, 관리자 숨김 목록이 2→3이 됐습니다. 해당 후기의 다시 공개 확인 후 숨김 목록에서 제거됐고 일정 화면에 본문·별점과 후기 1건이 다시 나타났습니다.
- 12/8 복원 직후 세션 없는 원격 요청으로 방명록 200·0건, 5/2 후기 200·QA 후기 1건을 확인했습니다. 숨긴 방명록의 사진 두 URL은 각각 404 `NOT_FOUND`, `Cache-Control: no-store`였습니다. 관리자 조회 성공과 익명 접근 거절을 구분해 확인한 결과입니다.

**당시 중단 지점:** Kakao 작성자 계정으로 다시 전환하는 과정에서 기존 개발 앱의 닉네임·프로필 사진 제공 동의 화면이 표시됐습니다. 작성자 이의제기는 아직 접수하지 않았으며 승인·기각도 실행하지 않았습니다. 새 QA 자료의 최종 DB 건수·저장량 대조와 정리는 남아 있습니다. 영구 삭제가 발생하는 이의제기 기각과 자료 정리는 정확한 대상의 실행 직전 승인을 받고 진행합니다.

**운영 전 해결할 차이:** 관리자 화면은 7일 후 자동 삭제를 안내하지만 스테이징 Cron은 빈 목록입니다. 화면에 기한이 표시되는 것과 예약 정리가 실제 실행되는 것은 다르며, 현재 자동 삭제가 검증됐다고 판단하지 않습니다. 예약 활성화와 QA 전용 만료 자료 검증을 별도 단계에서 진행해야 합니다. 다른 이용자 자료를 포함하는 purge는 실행하지 않았습니다.

이번 단계는 기존 스테이징 API를 통한 QA와 기록 갱신이며 런타임 코드·DB 스키마·배포·커밋·푸시·Notion 변경은 없습니다. 운영 Supabase·GitHub Pages와 실제 이용자 자료는 그대로 유지합니다.

### 2026-12-08 작성자 이의제기 접수·승인 후 자동 복원

사용자가 Kakao의 기존 닉네임·프로필 사진 제공 동의를 완료한 뒤 같은 스테이징 작성자 계정으로 이어서 검사했습니다.

- 공개 방명록에는 숨긴 글이 나타나지 않았고, 내 게시글에는 전체 3건·숨김 2건·검토 중 0건이 표시됐습니다. 숨긴 방명록 두 건의 사유·기한과 사진은 작성자에게 정상 표시됐으며 첨부 사진 두 장의 실제 로딩 완료를 확인했습니다.
- 승인용·기각용 QA 방명록에 각각 검증 목적의 이의제기를 제출했습니다. 두 번 모두 접수 완료 대화상자가 나타났고 진행 상태를 내 게시글에서 확인하도록 안내했습니다. 확인 후 검토 중 탭에는 두 방명록만 표시됐습니다. 공개 후기 1건이 검토 중 목록에 섞이지 않았습니다.
- X 관리자 계정으로 전환하자 숨김 목록에서 두 이의제기 본문과 접수 시각, 승인·기각 버튼이 표시됐습니다. 승인용 글에 작성자 안내를 남겨 `승인하고 복원`을 실행했습니다. 완료 대화상자는 게시물을 다시 공개했다고 안내했고, 별도의 다시 공개 버튼을 누르지 않아도 숨김 목록에서 해당 글이 제거됐습니다.
- 방명록 화면에 승인한 QA 글과 첨부 사진 1장이 다시 나타났습니다. 별도 세션 없는 원격 조회도 200·QA 글 1건·사진 1장이었습니다. 복원된 사진은 200, `image/webp`, 4,058바이트, `Cache-Control: private, no-store`이며 SHA-256이 보존한 로컬 합성 원본과 일치했습니다. 아직 처리하지 않은 기각용 글의 사진은 404 `NOT_FOUND`·`no-store`를 유지했습니다.

**당시 대기:** 기각용 QA 글의 관리자 처리 대화상자에 검증 목적의 기각 사유만 입력했습니다. 제출 버튼은 누르지 않았습니다. 이 단계는 해당 방명록 본문과 합성 사진 1장을 즉시 영구 삭제하므로 정확한 대상과 영향을 제시하고 실행 직전 사용자 확인을 받습니다. 승인·기각 결과의 작성자 화면 확인, 최종 DB 집계와 자료 정리는 이후에 진행합니다. 원래 로컬 합성 이미지 파일은 삭제하지 않습니다.

이번에는 기존 API 동작과 익명 HTTP 응답을 확인하고 문서만 갱신했습니다. 런타임 코드·DB 스키마·배포·커밋·푸시·Notion 변경은 없습니다.

### 2026-12-08 승인 후 이의제기 기각·삭제·작성자 결과 검증

사용자가 직전 확인 요청의 QA 방명록과 첨부 합성 사진 1장에 대해 영구 삭제를 승인했습니다. 준비된 기각 사유를 그대로 제출했으며 다른 자료는 삭제하지 않았습니다.

- 기각 완료 대화상자는 글·사진 삭제와 작성자의 7일간 사유 조회를 안내했습니다. 관리자의 숨김 목록은 0건이 됐습니다.
- 기존 Kakao 작성자로 다시 로그인해 내 게시글의 결과 탭을 확인했습니다. 전체 게시글 2건·숨김 0건·검토 중 0건·이의제기 결과 2건이 표시됐습니다. 승인 건에는 복원된 본문·사진과 운영자 안내가 보였고, 기각 건에는 삭제 상태·운영자 기각 사유·안내 만료 시각(2026-12-15 14:02)만 보였습니다. 기각한 원문·사진·이의제기 본문은 해당 결과에 노출되지 않았습니다.
- 삭제 사진 URL은 작성자 세션에서도 `NOT_FOUND`였으며 별도 익명 요청은 404 `NOT_FOUND`와 `Cache-Control: no-store`였습니다. 익명 공개 목록은 방명록 1건·사진 1장, 5/2 후기 1건·사진 0장으로 유지됐습니다.

Neon SQL Editor에서 스테이징 DB 이름 조건을 포함한 SELECT 집계를 실행했습니다. 사용자 ID·이메일·세션·비밀값은 조회 결과에 포함하지 않았습니다.

| 항목 | 확인한 값 |
|---|---|
| 기각한 QA 방명록·미디어·연결 신고·이의제기 원문 | 각각 0행 |
| 승인한 QA 이의제기 | approved 1행 |
| 기각 결과 안내 | 1행, 결정 시각부터 만료 시각까지 정확히 7일 |
| 남은 방명록·후기·미디어 | 각각 1·1·1행 |
| 미디어 파일 합계·계정 사용량·전체 저장량 | 모두 4,058바이트. 기각 전 8,116바이트에서 한 장 분량 반환 |
| 계정 사진 수 | 1장 |
| 계정 예약 장수·바이트·전체 예약 바이트·업로드 예약 | 모두 0 |
| 숨김 글·숨김 후기·미처리 신고·대기 이의제기 | 모두 0 |
| 관리자 | 기존 승인한 1명 유지 |

**보존·검증 범위:** 승인해 복원한 QA 방명록·합성 사진 1장과 QA 후기는 아직 보존 중입니다. 기각 결과 안내도 정상 보존 중이며 최종 정리를 실행하지 않았습니다. 로컬 `qa-synthetic-20261030.webp` 원본은 유지했습니다. API 삭제 성공·접근 차단·DB 삭제와 사용량 반환을 확인했으며, R2 대시보드의 원본 객체 목록 직접 대조는 이번에 수행하지 않았습니다.

**남은 항목:** 스테이징 Cron이 꺼져 있어 안내 만료 및 숨김 콘텐츠의 예약 정리 실행은 미검증입니다. 이번에 7일을 기다리거나 기한을 조작해 purge하지 않았습니다. 계정 탈퇴·원격 한도 경계·중단 스위치 및 운영 자료 이관도 별도 단계입니다. 이번에는 기존 API의 QA와 문서만 갱신했으며 코드·DB 스키마·배포·커밋·푸시·Notion 변경은 없습니다.

### 2026-12-08 커밋 전 검사와 다음 작업

사용자가 기능별 커밋·푸시와 README·Notion 기록을 요청했습니다. 대상은 `codex/backend-workers-migration`이며 `main` 병합·GitHub Pages 배포·Worker 재배포는 포함하지 않습니다. 아래 검사는 이전 날짜의 검사와 별도로 다시 실행한 결과입니다.

| 검사 | 결과 |
|---|---|
| `npm run build`, `npm run lint` | 통과. 기존 지도 청크 크기·혼합 import 경고 유지 |
| `npm run worker:typecheck` | 통과 |
| `npm run worker:test` | 59개 통과, DB 환경변수가 없어 6개 건너뜀. 과거의 실제 PostgreSQL 통합 검사와 구분 |
| `npm run format:check` | 통과 |
| `npm run worker:staging:build` | 타입 검사·별도 정적 빌드·Wrangler dry-run 통과. 원격 배포하지 않음 |
| 실제 아카이브 모듈·집계 대조 | 일정 128건·장소 88곳, 세트리스트 known 99·none 12·unknown 17, 공식 사진 302종·원문 162개·연결 일정 102건 |
| 12/5 경남콘텐츠페어 | 공식 단체 1장·개인 1장·X 영상 6건. 미확인 세트리스트는 그대로 유지 |

다음 개발은 아래 순서로 검토하며 이번 기록 작업에서 실행하지 않습니다.

1. **남은 QA 자료 정리:** 승인해 복원한 방명록 1건·합성 사진 1장과 5/2 후기 1건이 남아 있습니다. 정확한 삭제 대상을 실행 직전 확인받고, 결과 안내·저장량·예약량·원본 R2 객체를 대조합니다. 로컬 합성 원본은 계속 보존합니다.
2. **예약 정리와 화면 안내 일치:** 스테이징 Cron 활성화 여부를 결정하고 QA 전용 만료 자료로 숨김 후 7일 정리·대기 이의제기 보존·결과 안내 만료를 검증합니다. QA 외 자료가 있으면 purge하지 않습니다. 활성화 전까지 자동 정리가 검증됐다고 표시하지 않습니다.
3. **남은 사용자 흐름 QA:** 계정 탈퇴 시 익명화·사진 삭제·사용량 반환, 여러 장 업로드의 부분 실패·재시도, 모바일 OAuth·사진·접근성을 확인합니다. 계정 탈퇴는 전용 스테이징 계정과 별도 삭제 승인이 필요합니다.
4. **비용·운영 보호 점검:** 원격 상한 경계와 기능 중단 스위치의 차단·복구, Workers 요청별 CPU·오류·DB/R2 사용량을 제한된 테스트로 확인합니다. 저장소를 채우거나 무료 한도까지 요청을 소모하는 방식으로 시험하지 않습니다.
5. **운영 자료 이전 리허설:** 운영 읽기·암호화 백업 범위를 먼저 승인받고 OAuth 불변 계정 ID 연결, 행 수·참조·파일 해시·숨김/이의제기 상태, 반복 이관과 복구를 대조합니다. 실제 사용자 자료를 지금 스테이징에 복사하지 않습니다.
6. **최종 전환 판단:** 위 검증 뒤 개인정보 안내·OAuth callback·자동 배포·기존 링크 전달을 준비하고 별도 전환 승인을 받습니다. 단일 쓰기 원본 전환과 30일 안정화를 확인하기 전에는 Supabase 자료·함수·비밀값을 삭제하지 않습니다.

일정·미디어의 추가 작업은 백엔드 이전과 별도로 관리합니다. 미확인 세트리스트·공식 사진 후보, Instagram 릴스와 같은 YouTube 영상 연결, 실제 사진을 사용한 생일 인트로와 맞춤 지도 스타일은 자료와 우선순위를 확인한 뒤 진행합니다.

### 2026-12-10 QA 자료 정리와 예약 진입점 보완

- 이전에 정확한 QA 대상 두 글·합성 사진 한 장의 정리 승인을 받았으나, 당시 자동 승인 검토가 사용량 한도로 완료되지 않아 삭제 도구 호출은 실행되지 않았습니다. 이는 위험 판정에 따른 거절과 다릅니다.
- 재개 시 방명록은 이미 작성자 목록에서 제거된 상태였습니다. 이 삭제 행위를 이번 실행으로 기록하거나 중복 실행하지 않았습니다. 남은 5/2 QA 후기는 삭제 확인 단계를 진행한 뒤 목록에서 제거된 것을 확인했습니다.
- 익명 API는 방명록·후기 각각 200·0건, 마지막 QA 사진은 404 `NOT_FOUND`·`no-store`였습니다. 작성자 전체 게시글 0건·결과 안내 1건을 확인했습니다.
- Neon에서 DB 이름 조건을 포함한 읽기 전용 집계를 실행했습니다. 글·후기·미디어·신고·이의제기 원문 모두 0, 계정 사진 수·사용량·예약량과 전체 저장량·예약량·업로드 예약 모두 0입니다. 기각 결과 안내 1건(아직 미만료)과 관리자 1명은 유지했습니다. 로컬 합성 원본도 보존했습니다. R2 대시보드 원본 객체 목록의 직접 대조는 아직 남아 있습니다.

예약 정리 준비 중 `index.ts`에 이름 있는 `scheduled` 함수는 있지만 기본 내보내기가 Hono 앱만 반환한다는 연결 결함을 확인했습니다. [Cloudflare 공식 예약 처리 방식](https://developers.cloudflare.com/workers/runtime-apis/handlers/scheduled/)에 맞춰 기본 객체에 `fetch: app.fetch`와 `scheduled`를 함께 등록했습니다. 기존 HTTP 라우트와 만료 판단·삭제 정책은 바꾸지 않았습니다.

`scheduled.test.ts`는 기본 진입점 연결과 기존 health 응답, 정리 완료 전 DB 연결 보존, 성공·실패 시 연결 종료와 실패 전파를 모의 DB/R2로 확인합니다. 수정 전 진입점 검사 1개 실패·2개 통과로 누락을 재현했고 수정 후 전체 Worker 검사 62개 통과·DB 검사 6개 건너뜀을 확인했습니다. 빌드·린트·Worker 타입 검사·변경 TypeScript 포맷 검사도 통과했습니다. 실제 PostgreSQL 만료 정리나 원격 Cron 실행을 수행한 결과는 아닙니다.

원격 예약은 계속 비활성화하며 이번 수정은 커밋·푸시·배포하지 않았습니다. 다음 단계는 이 진입점 보완의 스테이징 반영 후, 정확히 지정한 QA 전용 만료 자료와 대기 중인 이의제기·미만료 안내의 보존을 함께 확인하는 것입니다. 기존 12/15 만료 예정인 안내는 임의로 만료시키거나 삭제하지 않았습니다.

### 2026-12-10 예약 진입점 스테이징 배포와 DB 통합 검증

사용자가 최신 코드 반영과 후속 QA 진행을 요청한 뒤 예약 연결과 회귀 검사만 [4957dc5](https://github.com/mangang0713/happy-riina-day/commit/4957dc5)로 커밋해 백엔드 브랜치에 푸시했습니다. 이어 기존 스테이징 Worker에 배포했고 최종 버전은 `7102baad-82cf-4ffc-b3e5-5dfed9c2ad21`입니다. 스테이징 정적 파일도 현재 브랜치 빌드로 갱신됐으며 GitHub Pages·운영 Supabase는 변경하지 않았습니다. Cron 설정은 계속 빈 목록입니다. CLI의 39ms는 시작 시간이며 요청별 CPU 측정은 아닙니다.

배포 후 세션 없는 원격 요청 8개를 확인했습니다. health·provider·공개 설정·방명록·5/2 후기 모두 200, 공개 목록은 각각 0건입니다. 내 정보·관리 설정은 401 `UNAUTHORIZED`, 삭제 사진은 404 `NOT_FOUND`·`no-store`였습니다. 기존 Google·X·Kakao 활성 목록이 유지됐습니다. 이 검사는 실제 원격 Cron이나 로그인된 쓰기 QA를 대신하지 않습니다.

Docker가 꺼져 있어 기존 Rancher Desktop을 백그라운드로 시작했습니다. 컨테이너·볼륨·엔진 선택을 초기화하지 않았으며 기존 PostgreSQL이 healthy 상태가 됐습니다. 브라우저용 원본 DB는 18개 테이블·방명록 4건·후기 1건·사진 1건으로 검사 전후 동일했습니다.

기존의 별도 `happy_riina_day_qa_codex_20261126` DB가 비어 있음을 확인하고 DB 이름·빈 자료 조건을 검사한 트랜잭션 안에서 누락된 `0004`만 적용했습니다. 원본 public 스키마와 운영 DB에는 적용하지 않았습니다. 테스트 프로세스에만 로컬 DB 연결을 전달해 **Worker 테스트 68개 전부 통과**했습니다. 여기에는 실제 DB의 만료 숨김 글 정리·대기 이의제기 보존·기각 안내 만료와 사진 예산 동시성 검사가 포함됩니다. R2·OAuth·Turnstile은 통합 검사에서 대체물을 사용하므로 원격 외부 서비스 검증과 구분합니다.

검사 후 QA DB의 사용자·관리자·프로필·글·후기·사진·신고·이의제기·결과 안내·업로드 예약은 모두 0이며 저장·예약 사용량도 0입니다. 로컬 테스트 연결 환경변수는 프로세스 종료 시 제거했고 비밀번호나 세션을 기록하지 않았습니다.

**다음 경계:** 실제 원격 Cron 실행, 원격 한도 경계·중단 스위치 복구, 계정 탈퇴·복수 사진 재시도·모바일 QA는 남아 있습니다. 원격 예약을 켜기 전에 QA 전용 만료 대상과 보존할 자료를 구분하고 실행 직전 삭제 대상을 확인받습니다. 기존 기각 결과 안내는 그대로 보존합니다.

### 2026-12-10 원격 Cron QA 자료 준비 — 실행 전 기록

- 실제 브라우저에서 `[QA][CRON] 만료 후 글과 합성 사진 삭제 검증용입니다.`와 합성 WebP 1장을 정상 등록했습니다. 실제 Turnstile·Worker·R2를 통과한 자료입니다.
- 스테이징 DB 이름·기존 자료 수·작성자 비관리자·첨부 소유자·미만료 기존 안내 조건을 검사한 트랜잭션에서 QA 상태만 구성했습니다. 스키마와 실제 이용자 자료는 변경하지 않았습니다.
- 삭제 후보: 만료 글 `f11af85c-6f31-4a38-9088-278b9f9a45aa`와 사진 `9ddb0b8b-527b-4d45-9134-943ba53e4e26`, 새 만료 안내 `736d005f-4f4a-48de-83ab-5aabece684c9`입니다. 사진은 4,058바이트이며 예약량 0입니다.
- 보존 대상: 대기 이의제기 글 `203b86e4-a219-4579-890b-442bc57b5b6d`, 미만료 글 `d73ef520-e18a-4346-adf0-d996c5a97964`, 기존 12/15 만료 예정 안내 `2a874f7f-b4cf-40c9-b0da-6db176475046`입니다. 작성자 화면에서도 세 글의 서로 다른 상태를 확인했습니다.
- 현재 Cron은 꺼져 있으며 대상이 삭제되지는 않았습니다. 정확한 대상 승인 후 1분 간격 임시 예약을 켜 첫 scheduled 이벤트 또는 최대 20분 대기 뒤 다시 끄는 절차를 준비했습니다. 전파에 최대 15분이 걸릴 수 있어 비활성화 제출과 실제 전파를 구분합니다.
- Git 제외 `.wrangler/`에 대상 체크포인트와 제한 시간·오류 시 예약 복구 도구를 준비하고 문법을 검사했습니다. 도구는 아직 실행하지 않았습니다. 예약 이벤트의 결과만 출력하며 일반 HTTP 로그·쿠키·세션은 저장하거나 표시하지 않습니다.

### 2026-12-10 실제 원격 Cron 실행과 쓰기 중단 확인

위 준비 기록 이후 사용자가 **지정한 QA 자료 삭제와 임시 Cron 검증**을 승인했습니다. 실행 직전 스테이징 DB 이름과 지정한 삭제·보존 조건을 다시 확인했으며 다른 만료 글·후기·안내는 0건이었습니다. 기존 기각 안내의 기한은 변경하지 않았습니다.

- 기존 Worker 버전을 유지한 채 스테이징 예약만 임시 `* * * * *`로 설정했습니다. 실제 scheduled 이벤트의 `outcome: ok`를 수신했습니다. 이벤트의 `scheduledTime`은 `1796878599000`이며 일반 HTTP 로그·세션·쿠키는 출력하거나 저장하지 않았습니다.
- 첫 이벤트 뒤 자동 복구 절차가 `crons = []`로 되돌려 `wrangler triggers deploy --env staging`를 실행했고, Cloudflare 응답 200과 명령 성공을 확인했습니다. 로컬 설정에도 임시 Cron diff는 없습니다. 전파 지연과 별개로 원격 목록 최종 조회는 Cloudflare 재로그인이 필요해 보류했습니다.
- 지정한 만료 글·사진·새 만료 안내는 DB에서 사라졌습니다. 검토 중인 이의제기 글과 미만료 글, 기존 12/15 만료 예정 기각 안내는 모두 남아 있습니다.

| 실행 후 읽기 전용 대조 | 결과 |
|---|---|
| 방명록 / 후기 / 사진 | 숨김 QA 글 2건 / 0건 / 0건 |
| 이의제기 / 결과 안내 | 대기 1건 / 기존 안내 1건 |
| 전체 저장·예약 바이트 | 모두 0 |
| 계정 사진 수·사용 바이트·예약 수·예약 바이트 | 모두 0 |
| 삭제된 사진 URL | 404 `NOT_FOUND`, `Cache-Control: no-store` |
| 공개 운영 설정 | 쓰기·업로드·보기 모두 `true` |

DB 미디어·사용량 정리와 API 접근 차단은 확인했으나 R2 원본 객체 목록의 직접 대조는 아직 미검증입니다. 두 숨김 글은 의도적으로 보존한 자료이며 전체 QA 자료가 모두 삭제됐다는 의미가 아닙니다. 추가 영구 정리는 별도로 대상을 확인받습니다.

관리자 화면에서 쓰기 스위치를 잠시 끈 뒤 이미 열린 5/2 일정의 좋아요를 눌렀습니다. **“현재 커뮤니티 글쓰기를 사용할 수 없습니다.”** 안내가 나타났고 좋아요는 0으로 유지됐습니다. 서버 코드의 해당 오류는 `503 COMMUNITY_DISABLED`이지만 이번 브라우저 검증에서 HTTP 상태 자체를 별도 수집하지는 않았습니다. 즉시 스위치를 원래 `true`로 복구하고 공개 설정의 세 값이 모두 켜진 것을 확인했습니다. 사진 업로드·보기 스위치는 변경하거나 검증하지 않았습니다.

사용량 화면이 Worker에서도 Supabase 전송량을 안내하는 문구 결함을 발견해 `AdminSettingsPage.tsx`만 수정했습니다. DB 접근성 이름을 공통 문구로 바꾸고, Worker 모드에는 Cloudflare·Neon 사용량과 서버의 사진 요청 한도를, 기존 빌드에는 기존 Supabase 전송량 기준을 표시합니다. 권한·스위치·서버 정책은 유지합니다. 이 문구 수정은 아직 원격 스테이징에 배포하지 않았습니다.

문구 수정 후 기본 빌드·전체 린트·Worker 타입 검사가 통과했습니다. 사진 예산의 마지막 허용·초과·DB 장애와 R2 호출/예약 정리 경계는 기존 모의 검사 23개를 다시 실행해 모두 통과했습니다. 원격 예산을 소모하거나 한도까지 채우지 않았으므로 원격 경계 검사와 구분합니다. 스테이징 정적 빌드·Wrangler dry-run도 통과했으며 원격 배포는 하지 않았습니다. 기존 지도 청크 크기·혼합 import 경고는 유지됩니다.

문구 보완은 [3bc7601 — 백엔드별 관리자 사용량 안내 구분](https://github.com/mangang0713/happy-riina-day/commit/3bc7601)로 분리했습니다. 생성된 기본·Worker 번들에서도 각각 Supabase 안내와 Cloudflare·Neon 안내만 포함되는지 확인했습니다. 임시 Cron 실행 도구·체크포인트·로그는 Git 제외 경로에 두고 합성 사진 원본은 커밋하지 않습니다.

**남은 순서:** Cloudflare 재로그인 뒤 원격 Cron 목록과 R2 객체를 대조하고, 원격 한도 경계·사진 중단 스위치, 전용 계정 탈퇴·익명화, 복수 사진 부분 실패·재시도, 실제 모바일 QA를 진행합니다. 운영 자료 이전·Supabase 정리·공개 주소 전환은 아직 실행하지 않습니다.

### 2026-12-10 Cloudflare 원격 목록 대조와 사진 재시도 대기

사용자 재로그인 후 같은 Cloudflare 계정에서 실제 리소스를 조회했습니다. Worker 설정의 트리거 이벤트에 **“설정된 cron 트리거가 없습니다”**가 표시돼 임시 예약 해제의 최종 목록 대조를 마쳤습니다. 최신 배포는 `7102baad` 100%·준비 상태였습니다. 설정·비밀값·권한·관찰 가능성은 변경하지 않았습니다.

`happy-riina-day-staging-media`의 개체 탭을 새로고침한 뒤 파일·폴더 항목 없이 빈 업로드 화면인 것을 DOM과 화면으로 확인했습니다. 공개 액세스는 계속 사용 안 함입니다. 11/30~12/10 사용량 통계에는 버킷 크기 4.12kB·클래스 A 8회·클래스 B 41회가 표시됐으므로 이 기간 통계를 실시간 잔여 개체 수나 0바이트 증거로 쓰지 않았습니다. 원본 목록이 빈 상태와 앞서 확인한 DB 미디어 0·삭제 URL 404를 함께 대조했습니다.

다음 사진 QA를 위해 합성 WebP의 원본과 이름만 다른 복사본 2개를 선택했습니다. 원본은 보존하고 복사본은 Git 제외 `.wrangler/`에 뒀습니다. 브라우저에서 3장 미리보기·3/3 표시를 확인했습니다.

- 글: `[QA][PHOTO-SWITCH] 사진 업로드 중단·재시도와 사진 보기 복구를 확인하는 테스트 글입니다.`
- 업로드 스위치를 잠시 껐지만 글 저장 후 사진용 새 Turnstile 토큰이 수동 확인을 요구했습니다. 45초 뒤 토큰 대기 실패 안내가 나왔습니다. 서버의 `UPLOADS_DISABLED` 응답을 받은 검증으로 간주하지 않습니다.
- `finally` 절차로 업로드 스위치를 원래 켜짐으로 복구했습니다. DB와 익명 공개 설정 모두 쓰기·업로드·보기 `true`를 확인했습니다.
- 화면은 **글 저장됨·사진 0/3장**, 남은 사진 미리보기와 **남은 사진 추가** 버튼을 표시했습니다. DB에서 해당 글 1건만 생성됐고 전체 글 3건·미디어 0·저장량 0·예약량 0인 것을 확인했습니다. 실패 후 재시도 화면 보존은 확인했으나 재시도 성공·중복 방지 최종 검증은 남아 있습니다.
- 이 QA 글은 아직 삭제하지 않았습니다. 기존 숨김 글 2건·검토 중 이의제기·기존 기각 안내는 그대로 유지했습니다. R2 원본 목록 대조는 이 새 사진 QA를 시작하기 전 시점의 결과입니다.

다음에는 사용자가 해당 화면에서 직접 사람 확인을 마친 뒤 같은 글에 사진 이어 올리기, 사진 보기 스위치의 차단·복구, 업로드 중단의 실제 오류와 자료 불변을 확인합니다. 새 글을 반복 등록하지 않습니다. 사진·글의 최종 영구 정리는 정확한 QA 대상을 실행 직전 확인받습니다.

### 2026-12-11 재개 — 사진 중단·복구 결과와 완료 팝업

12/10 사용자의 사람 확인 완료 뒤 실제 스테이징 브라우저에서 아래 검사를 진행했습니다. 당시 사용량 한도로 화면 검증과 문서 정리가 중단돼 12/11에 이어서 기록합니다. 공개 Supabase·GitHub Pages와 실제 이용자 자료는 변경하지 않았습니다.

| 검사 | 실제 결과 |
|---|---|
| 사진 3장 이어 올리기 | 기존 `9d7ee11c-80db-427f-811b-25726931471f` 글 1건에만 사진 3장 연결. 중복 글 없음 |
| 사진 보기 중단 | 설정을 끈 뒤 동일 사진 URL을 새로 요청하자 `NOT_FOUND` 안내가 표시됨. 켠 뒤 같은 URL에서 320×240 사진 재표시 |
| 사진 업로드 중단 | 새 QA 글 저장 뒤 사진 요청에 `UPLOADS_DISABLED`와 현재 업로드 불가 안내. 사진 0/1장·이어 올리기 버튼 유지 |
| 실패 뒤 사용량 | 사진은 기존 3장·12,174바이트 유지. 계정·전체 예약 수/바이트 모두 0 |
| 업로드 복구 후 재시도 | 같은 QA 글에 사진 1장 추가. 새 글 재생성 없음 |
| 최종 자료·설정 | 글 4건(숨김 2·공개 QA 2), 사진 4장·16,232바이트, 예약량 0. 쓰기·업로드·보기 모두 true |
| 사진 무결성과 공개 전달 | 사진 4장 모두 익명 조회 200·`private, no-store`, 각각 4,058바이트·원본 합성 WebP와 SHA-256 일치 |

사진 보기 중단은 새 요청의 전달을 막는 검사이며 이미 브라우저가 받은 사진을 소급해서 지운다는 의미가 아닙니다. 브라우저에서 중단 안내와 복구는 관찰했지만 중단 순간의 HTTP 상태를 별도 캡처하지는 않았습니다. 최종 익명 200과 응답 헤더·파일 해시는 별도 읽기 요청으로 확인했습니다. 스위치는 `finally` 절차로 원래 값에 복구했고 12/11 공개 설정에서도 세 값이 true인 것을 재확인했습니다. 일일 예산을 한도까지 소모하거나 저장 공간을 채우지 않았습니다.

보존 중인 새 QA 대상은 아래 두 건입니다. 이 항목은 삭제 승인이 아니며 영구 정리 실행 직전에 확인받습니다.

- `9d7ee11c-80db-427f-811b-25726931471f`: `[QA][PHOTO-SWITCH] 사진 업로드 중단·재시도와 사진 보기 복구를 확인하는 테스트 글입니다.`와 합성 사진 3장.
- `da0dc90b-ef93-4f3d-8ab1-333512e30abb`: `[QA][UPLOAD-OFF] 사진 업로드 중단 시 사진 저장과 예약량이 늘지 않는지 확인하는 테스트 글입니다.`와 합성 사진 1장.

기존 숨김 QA 글·대기 이의제기·기각 안내와 로컬 합성 원본은 유지했습니다. 앞 절의 R2 목록이 빈 상태는 이 새 사진 4장을 만들기 전의 검사 결과입니다.

사용자가 사진 추가 완료 문구가 본문처럼 남는 UI를 지적했습니다. `GuestbookPage.tsx`의 일반 알림을 후기와 같은 기존 `community-toast`로 표시해 목록을 밀어내지 않고 3.5초 뒤 닫히게 했습니다. 컴포넌트 종료·메시지 변경 때 타이머를 정리하며 `role=status`·`aria-live=polite`와 기존 safe-area·reduced-motion 스타일을 사용합니다. `GuestbookComposer.tsx`의 재시도 성공 문구도 **사진을 추가했습니다.**로 줄였습니다. 저장 오류의 원인·코드와 남은 사진 재시도 UI는 유지합니다.

로컬 Worker 프런트엔드만 띄운 미리보기에서 API 미연결 조회 오류를 이용해 공통 팝업 표시를 확인했습니다. 데스크톱 1280×720과 모바일 390×844 모두 fixed 팝업이 화면 안에 표시되고 자동으로 사라졌으며 모바일 문서의 가로 넘침이 없었습니다. 이는 실제 사진 추가 성공을 로컬에서 다시 실행한 검사가 아니며, 실제 업로드 QA는 위 원격 결과를 따릅니다. 모바일 viewport는 검사 후 원래대로 되돌렸습니다. 기본 빌드·전체 린트·변경 파일 Prettier·`git diff --check`가 통과했습니다. 새 팝업과 앞선 관리자 문구는 아직 원격 스테이징에 배포하지 않았습니다.

이어 클라이언트 사진 업로드 검사 4개와 Worker 타입 검사·별도 스테이징 정적 빌드·Wrangler dry-run도 통과했습니다. 사진 요청마다 새 토큰을 쓰고 부분 실패 후 남은 파일만 재시도하는 모의 검사와, 위 실제 브라우저에서 0/3→3/3·0/1→1/1 복구한 결과를 구분합니다. 이미 일부 사진이 성공한 상태에서 중간 파일만 실패하는 브라우저 재현과 실제 휴대전화 OAuth는 여전히 남아 있습니다. API·DB 스키마·사용량 정책은 수정하지 않았습니다.

### 2026-12-11 완료 팝업 배포와 승인된 QA 자료 정리

사용자의 진행 요청을 받아 기존 스테이징에 새 UI를 반영했습니다. 배포 전 번들에 짧은 성공 문구·`community-toast`와 Worker용 Cloudflare·Neon 안내가 들어 있고 이전 사진 성공 문구·Supabase 전송량 안내가 빠진 것을 검사했습니다. 추적 파일 변경이 없는 `9337e7c` 상태의 빌드를 사용했으며, `wrangler deploy --env staging` 결과와 배포 목록에서 **`ccdb9632-de28-44ca-b365-46200edd7a9c` 100%**를 확인했습니다. 기존 Hyperdrive·private R2·비밀값 연결과 Cron 빈 목록을 유지했습니다. GitHub Pages·운영 Supabase·DB 스키마는 변경하지 않았습니다.

원격에서 health·provider·설정·방명록·5/2 후기 조회와 로그인 없는 내 정보·관리 설정 차단을 확인했습니다. 공개 조회는 200, 미인증 보호 경로는 401 `UNAUTHORIZED`였고 세 소셜 provider는 유지됐습니다. 새 Guestbook 번들에서 팝업과 짧은 성공 문구 반영·이전 문구 제거를 대조했습니다. 브라우저에서는 빈 본문 검증으로 서버에 글을 만들지 않고 공통 팝업의 fixed 표시·`role=status`·`aria-live=polite`·자동 닫힘을 확인했습니다. 관리자 화면에서도 새 Cloudflare·Neon 안내와 세 스위치가 모두 켜진 것을 확인했습니다.

첫 삭제 시도는 자동 승인 검토에서 정확한 두 대상의 명시적 삭제 승인이 부족하다는 이유로 거절돼 실행되지 않았습니다. 사용자가 **이 두 QA 글과 사진 4장 영구 삭제 승인**이라고 응답한 뒤, 실제 글 본문·첨부 수를 다시 대조해 각 글의 정상 삭제 UI와 확인창으로 정리했습니다. 두 글은 목록에서 제거됐습니다. 앞 절의 두 지정 ID 외 자료는 삭제하지 않았습니다.

| 최종 읽기 전용 대조 | 결과 |
|---|---|
| 삭제한 두 QA 글 / 공개 방명록 / 후기 / 사진 / 신고 | 모두 0건 |
| 전체 글 | 기존 숨김 QA 글 2건 유지 |
| 검토 중 이의제기 / 기각 결과 안내 / 관리자 | 각각 1건 유지 |
| 검토 중 글·미만료 글·기존 12/15 만료 안내 | 세 보존 조건 모두 true |
| 계정 사진 수·사용량·예약 수·예약량 | 모두 0 |
| 전체 저장량·예약량 | 16,232→0바이트 / 0바이트 |
| 삭제한 사진 4주소 | 모두 404 `NOT_FOUND`·`Cache-Control: no-store` |
| R2 원본 목록 | 새로고침 완료 후 파일·폴더 없는 빈 개체 화면 |
| 기능 스위치·Cron | 쓰기·업로드·보기 true / 설정된 Cron 없음 |

R2의 기간별 통계에는 16.46kB가 남아 있었으므로 이를 현재 잔여 파일 용량으로 해석하지 않았습니다. 현재 원본 목록·DB 정산·삭제 URL 응답을 함께 확인했습니다. 로컬 `qa-synthetic-20261030.webp` 원본은 4,058바이트로 유지했고 커밋하지 않았습니다. 예약 실행 도구·대상 체크포인트와 로그도 Git 제외 상태입니다.

다음 단계는 전용 테스트 계정의 탈퇴·익명화, 원격 한도 경계·중간 사진 실패 재현, 실제 휴대전화 OAuth와 운영 자료 이전·복구 시험입니다. 기존 숨김 QA 자료와 기각 안내는 별도 승인 없이 추가 정리하지 않습니다. Supabase는 전환 전까지 운영 원본으로 유지합니다.

### 2026-12-11 전용 Google 계정 탈퇴·익명화 QA 완료

기존 비관리자 Google 테스트 계정에 글·후기·사진·좋아요·이의제기·결과 안내가 없음을 읽기 전용으로 확인했습니다. 공개 이름만 `[QA] 탈퇴 검증`으로 설정하고 실제 로그인·Turnstile·정상 작성 UI를 통해 아래 자료를 준비했습니다. 계정 생성이나 운영 Supabase 자료 복사는 하지 않았습니다.

- 방명록 `bff1f5ea-2069-4e90-a412-1258186e48b7`: `[QA][ACCOUNT-DELETE] 탈퇴 후 익명 표시와 사진 정리를 확인하는 방명록입니다.`와 합성 사진 1장.
- 5/2 후기 `7198cc4f-f45e-4dbb-ab7d-f6d0d75abcd0`: `[QA][ACCOUNT-DELETE] 탈퇴 후 후기 익명 표시와 첨부 사진 삭제를 확인합니다.`와 별점 5점·합성 사진 1장.
- 5/2 일정 좋아요 1건. 두 사진은 각각 4,058바이트이며 등록 후 익명 조회 200·합성 원본 SHA-256 일치를 확인했습니다.

실행 직전 Google 제공자·비관리자·최근 로그인 세션·두 글의 작성자 일치와 계정 소유 글 1건·후기 1건·사진 2장·좋아요 1건을 대조했습니다. 사용자가 **이 스테이징 테스트 계정과 사진 2장 삭제 승인**이라고 응답한 뒤 해당 계정의 정상 `계정 삭제` 버튼과 확인창으로 실행했습니다. Google 제공자 계정 자체나 운영 Supabase 계정은 삭제하지 않았으며 탈퇴 후 다시 로그인해 계정을 재생성하지 않았습니다.

| 탈퇴 후 실제 검증 | 결과 |
|---|---|
| 화면·인증 | 자동으로 첫 화면 이동·로그아웃. 해당 사용자·OAuth 연결·세션·프로필 DB 행 모두 0 |
| 방명록·후기 | 각각 1건 보존, `user_id = null`·`author_name = 익명 사용자`. 본문·후기 별점·일정 유지, 공개 API 200과 화면에서 확인 |
| 좋아요 | 1→0건, 공개 반응 API와 화면 모두 0 |
| 사진·R2 | 두 미디어 행 제거, 원본 개체 목록 비어 있음·공개 액세스 사용 안 함 |
| 삭제 사진 주소 | 두 주소 모두 404 `NOT_FOUND`·`Cache-Control: no-store` |
| 용량·업로드 예약 | 전체 저장량 8,116→0바이트·예약량 0. 탈퇴 계정의 사용량·예약·요청 제한 행과 전체 업로드 예약 모두 0 |
| 다른 계정 | 총 4→3명. 기존 Google 1·Kakao 1·X 1 및 관리자 1명 유지 |
| 보존 자료 | 기존 숨김 QA 글 2건·검토 중 이의제기 1건·12/15 만료 예정 기존 기각 안내 1건 유지 |
| 보호 경로·스위치 | 세션 없는 `/api/v1/me` 401 `UNAUTHORIZED`, `/api/auth/get-session` 200·null. 쓰기·업로드·보기 모두 true |

원격 실행 전에 기존 Rancher Desktop과 PostgreSQL을 시작하고, 비어 있는 분리 QA DB `happy_riina_day_qa_codex_20261126`에서 `account.integration.test.ts` 1개가 실제 DB로 통과했습니다(건너뜀 0). 오래된 로그인 세션의 탈퇴 거부와 최근 세션의 정상 탈퇴·익명 전환·관련 행 정리를 검사합니다. 이 로컬 검사의 R2는 대체물이며 위 실제 원격 R2 확인과 구분합니다. 검사 전후 QA DB 관련 행과 사용량은 0, 원래 로컬 DB의 글 4건·후기 1건·사진 1건은 동일했습니다. 테스트 연결은 해당 프로세스에만 전달했습니다.

원격 세션 제거는 DB와 로그아웃 UI로 확인했으며 이전 세션 토큰을 추출·재전송하는 검사는 하지 않았습니다. 별도 CLI의 `/me` 401·세션 null은 미인증 요청의 결과입니다. 비밀값·세션·실제 사용자 ID는 QA 기록에 저장하지 않았습니다. 기존 신고 처리 기록의 보존 정책은 변경하지 않았으며 이번 테스트 계정에는 신고·이의제기 자료가 없었습니다.

이번 단계는 QA와 문서 정리만 수행했습니다. 기능 코드·스키마·배포·Cron·운영 스위치는 변경하지 않았고, 코드 변경이 없어 전체 빌드·린트는 반복하지 않았습니다. 로컬 합성 원본과 기존 숨김·이의제기·안내는 보존합니다. 익명 방명록·후기 각 1건은 탈퇴 후 기록 보존의 검증 자료로 남아 있으며 추가 영구 정리는 별도 확인이 필요합니다.

다음은 원격 예산 경계와 일부 사진 성공 뒤 중간 실패·재시도, 실제 휴대전화 OAuth·사진·접근성, 운영 자료 반복 이관·복구 시험입니다. 이번 통과는 공개 주소 전환이나 Supabase 자료 정리 승인을 뜻하지 않습니다.

### 2026-12-14 사진 부분 실패·파일 교체 후 재시도와 승인 자료 정리

기존 카카오 비관리자 테스트 계정으로 로그인한 뒤 글 3건·후기 1건·사진 0건·저장/예약량 0의 기준선을 확인했습니다. 기존 익명 글·후기, 숨김 글 2건·이의제기 1건·기각 안내 1건과 관리자 1명을 보존했습니다. 스키마·스위치·사용량 정책은 변경하지 않았습니다.

합성 원본의 복사본 세 장을 정상 WebP → 확장자만 PNG로 바꾼 WebP → 정상 WebP 순서로 선택했습니다. 두 번째 파일은 MIME 선언과 실제 서명이 다르므로 정상 검증에서 거절되어야 합니다. 원본은 기존 위치에 유지하고 QA 복사본·교체 파일은 Git 제외 경로에 보존했습니다.

| 실제 브라우저·DB 대조 | 결과 |
|---|---|
| 최초 등록 | `[QA][PARTIAL-UPLOAD-20261214]` 글 `56699d3b-3985-4286-9eba-239c3be77317` 한 건만 생성 |
| 중간 파일 오류 | 첫 사진만 저장된 뒤 `INVALID_IMAGE_CONTENT`와 파일 형식 불일치 안내 표시. 서버 계약은 415이지만 브라우저 HTTP 상태를 별도 수집하지 않음 |
| 실패 후 유지 | 첫 사진 1장·4,058바이트, 예약량/예약 행 0. 실패 파일과 세 번째 파일의 미리보기 2개·동의 체크·남은 사진 추가 버튼 유지 |
| 교체와 첫 재시도 | 잘못된 파일만 제거해 정상 WebP로 교체. 새 Turnstile 토큰 대기 45초 초과로 `REQUEST_FAILED`, 추가 사진/글 없음 |
| 정상 재시도 | 같은 버튼으로 다시 시도해 남은 두 사진만 저장. 글 1건·사진 3장·12,174바이트, 예약량 0 |
| 중복·무결성 | 첫 사진 ID 유지·서로 다른 미디어 ID 3개. 익명 GET 모두 200·`private, no-store`·각 4,058바이트·합성 원본 SHA-256 일치 |
| 폼 | 성공 후 본문·선택 파일 비움, 등록 버튼 복귀·동의 체크 해제 |

첫 사진은 `e1a4a0cb-5517-49d6-aa70-e1c51b9a8692`, 추가 사진은 `4bc2143e-4e25-4263-8a5b-63fbadc0b314`, `17afce13-f5ce-4280-a452-13edb8963f3f`입니다. 첫 재시도의 토큰 지연 원인은 확정하지 않았습니다. 실제 Turnstile의 정상 경로를 다시 사용해 완료했으며 사람 확인을 끄거나 토큰을 재사용하지 않았습니다. 이번 실패는 파일 형식 오류이며 R2 장애나 네트워크 단절을 만든 검사가 아닙니다.

사용자가 **이 QA 글 1건과 사진 3장만 영구 삭제 승인**이라고 응답한 뒤 본문·사진 수를 재확인하고 해당 글의 정상 삭제 UI와 확인창으로 정리했습니다. 지정한 글·사진 DB 행은 0, 세 사진 주소는 모두 404 `NOT_FOUND`·`no-store`입니다. R2 원본 개체 목록은 비어 있고 공개 액세스는 계속 사용 안 함입니다.

최종 글 3건(기존 숨김 2·익명 공개 1)·익명 후기 1건·사진 0건이며 계정별/전체 사진 사용량·예약량·업로드 예약 행은 모두 0입니다. 계정 3명·관리자 1명·이의제기 1건·기각 안내 1건과 기존 익명 자료는 유지됐고 세 스위치도 true입니다. 당시 당일 사진 예산 집계는 쓰기 3·읽기 6이며 한도를 채우기 위한 대량 요청은 보내지 않았습니다. 이 집계는 Cloudflare 청구서나 요청 상한 도달 검증을 뜻하지 않습니다.

사전 로컬 모의 검사는 `photoUploads.test.ts`, `media-budget.test.ts`, `media-budget.routes.test.ts`에서 **3개 파일·27개 검사 통과**입니다. 기능 코드 변경이 없어 전체 빌드·린트는 반복하지 않았으며 문서 변경의 `git diff --check`가 통과했습니다. 배포·마이그레이션·Cron·운영 Supabase·GitHub Pages는 변경하지 않았습니다. 로컬 합성 원본은 커밋하지 않습니다.

다음은 실제 저장소 작업을 대량 소비하지 않는 원격 일일 한도 경계 검증과 복구, 실제 휴대전화 로그인·사진·접근성, 운영 자료 반복 이관·복구 시험입니다. 실제 저장소/네트워크 장애와 모의 오류·이번 파일 교체 검증은 구분합니다.

### 2026-12-14 원격 일일 사진 한도 경계·복구와 승인 자료 정리

스테이징 DB의 당일 집계는 읽기 6회·업로드 3회였으며 사진·예약량은 0이었습니다. 실제 요청을 50,000회/1,000회 보내는 대신 사용자의 구체적인 승인 후 당일 집계만 한도 직전으로 조정했습니다. 설정된 상한·인증·Turnstile·스키마는 변경하지 않았습니다. 사용자 ID·세션·비밀값도 추출하지 않았습니다.

처음에는 자동 승인 검토가 구체적 집계 조정·QA 등록의 승인 부족과 복구 불일치 위험을 이유로 실행을 거절했습니다. 읽기 전용으로 집계 6/3과 새 자료 0을 확인하고, 사용자가 **이 스테이징 집계 조정·QA 등록·복구 검증 승인**이라고 응답한 뒤 진행했습니다. 임시 조정은 스테이징 DB 이름·한국 날짜·기존 횟수·대상 자료 수 조건을 만족할 때만 적용했고, 복구 SQL을 Git 제외 경로에 먼저 보존했습니다.

| 실제 원격 검사 | 결과 |
|---|---|
| 업로드 마지막 허용 | 당일 3→999로 조정 후 첫 사진 저장. 집계 1,000 도달 |
| 다음 업로드 차단 | 두 번째 사진에 `MEDIA_DAILY_WRITE_LIMIT_REACHED`와 자정 이후 재시도 안내. 글 1건·사진 1장·4,058바이트·예약량/예약 행 0 |
| 업로드 집계 복구 | `finally`에서 가상 증가분 996만 제거해 실제 4회 유지. 남은 사진 재시도 성공 후 실제 5회·사진 2장·8,116바이트 |
| 읽기 마지막 허용 | 실측 8→49,999로 조정 후 익명 사진 GET 200·4,058바이트·`private, no-store`·합성 원본 SHA-256 일치 |
| 다음 읽기 차단 | 같은 사진의 다음 GET 429 `MEDIA_DAILY_READ_LIMIT_REACHED`·`no-store` |
| 다른 기능 | 사진 읽기 차단 중 공개 방명록 API·정적 `/archive` 모두 200 |
| 읽기 집계 복구 | 가상 증가분 49,991만 제거해 실제 9회 유지. 복구 뒤 두 사진 모두 다시 200·원본 해시 일치, 실제 읽기 11회 |

업로드 오류는 브라우저 안내·DB·후속 저장으로 확인했으며 그 HTTP 상태를 따로 캡처하지 않았습니다(서버 계약은 429). 읽기 검사는 별도 미인증 요청으로 실제 200/429와 헤더를 수집했습니다. 보존한 요청 횟수는 이 앱의 사진 읽기·업로드 시도 집계이며 Cloudflare 청구서나 삭제 작업까지 포함한 총 R2 작업 수가 아닙니다.

첫 읽기 시험에서는 집계를 49,999로 조정한 직후 실행 도구의 사용량 한도로 자동 승인 검토가 불가능해졌습니다. 확인 요청 자체는 실행되지 않았고 복구 전 작업이 중단됐습니다. 재개 즉시 가상 증가분을 제거해 실제 8회를 확인했으며 중단 중 추가 읽기 증가도 없었습니다. 이 시도는 통과로 기록하지 않았습니다. 실행 경로의 health 200을 먼저 확인한 뒤 승인된 읽기 시험을 다시 진행해 위 결과를 얻었습니다. 따라서 모든 중단에서 자동 복구됐다고 해석하지 않습니다.

검증 자료는 `[QA][DAILY-BUDGET-20261214] 사진 일일 한도 차단과 복구·예약량 정리를 확인합니다.` 글 `b9ec1bb1-69e7-4dea-beee-7ce06beeb4e8`과 합성 사진 `15f33f17-f6c3-47ff-9be0-b82846976275`, `8be6f580-c4d9-4400-a199-6e2c68fa5b1f`입니다. 사용자가 **이 QA 글 1건과 사진 2장만 영구 삭제 승인**이라고 응답한 뒤 본문·첨부 수를 대조하고 정상 삭제 UI로 정리했습니다.

지정한 글·사진 DB 행은 0, 두 사진 주소는 모두 404 `NOT_FOUND`·`no-store`, R2 원본 개체 목록은 비어 있습니다. 기간 통계의 12.35kB는 실시간 잔여 파일 용량으로 쓰지 않았습니다. 공개 액세스는 계속 사용 안 함이며 계정별/전체 사진 수·용량·예약과 업로드 예약 행은 모두 0입니다. 당일 실제 집계는 읽기 11·업로드 5로 남아 있습니다.

기존 숨김 QA 글 2건·익명 방명록/후기 각 1건·검토 중 이의제기 1건·기각 안내 1건·계정 3명·관리자 1명을 보존했고 세 기능 스위치는 true입니다. 원본 합성 파일·복구 도구·체크포인트는 커밋하지 않았습니다. 기능 코드·상한·스키마·배포·Cron·운영 Supabase·GitHub Pages는 변경하지 않았습니다. 기존 모의 한도 검사 결과와 이번 원격 검증을 구분하며 코드 변경이 없어 전체 빌드·린트는 반복하지 않았습니다.

이번 검증은 일일 사진 요청 상한에 한정합니다. 실제 저장소/네트워크 장애·원격 DB/저장소 용량을 가득 채우는 검사는 하지 않았습니다. 다음은 실제 휴대전화 로그인·사진·접근성 QA와 운영 자료 반복 이관·복구 리허설이며 공개 전환은 별도 단계입니다.

### 2026-12-14~15 모바일 확인·터치 영역 보완과 합성 백업 복구

사용자가 실제 **Android Chrome**에서 기존 카카오 테스트 계정으로 로그인한 뒤 사이트 복귀·사진 1장 선택 시 미리보기·등록 버튼 표시가 모두 정상이라고 확인했습니다. 이는 사용자 확인 결과이며 에이전트가 실제 휴대전화를 조작한 검사는 아닙니다. 다른 소셜 로그인·iOS·모바일 전체 업로드/삭제·키보드/보조기술 검사를 통과로 표시하지 않았습니다. 이후 보인 사용자 작성 글 `123`과 첨부 사진은 보존했고 정리 대상으로 취급하지 않았습니다. 앞 절의 사진/사용량 0은 그 이전 정리 시점의 결과입니다.

스테이징 브라우저의 390×844·360×800 미리보기에서 방명록·일정·계정·내 게시글·지도의 가로 넘침과 메뉴/Escape를 확인했습니다. 일부 메뉴와 글 동작 버튼이 40px라 저장소의 44px 기준에 못 미쳤습니다. `SiteLayout.tsx`와 `CommunityPages.css`에서 시각적 색상·글자·기능은 유지하며 헤더·프로필·하단 링크·글 동작 버튼·동의 라벨의 터치 영역을 보완했습니다. 인라인 정책 링크와 체크박스의 시각적 크기는 유지합니다.

12/15 수정한 Worker 정적 빌드를 로컬 미리보기로 확인했습니다. 360px 화면의 헤더·하단 링크 높이는 모두 44px였고, 지도는 360×800·390×844·1280×800에서 가로 넘침 없이 캔버스 1개와 필수 출처 표시를 유지했습니다. 로컬 정적 미리보기에는 API가 없어 조회 오류가 발생할 수 있으며 로그인 폼·프로필 메뉴의 수정 후 실제 동작을 다시 검증한 것은 아닙니다. 원격 수정본은 아직 배포하지 않았습니다.

기능 변경 후 `npm run build`, `npm run lint`, 변경 TSX/CSS의 Prettier 검사와 `git diff --check`를 통과했습니다. Worker 정적 모드 빌드도 통과했습니다. 기존 지도 번들 크기와 정적/동적 import 경고는 남아 있으며 이번 터치 영역 변경으로 새 백엔드 기능은 추가하지 않았습니다.

12/14에는 로컬 컨테이너의 실행 전용 합성 DB 두 개에서 19개 테이블·파일 3개의 AES-256-GCM 백업과 두 차례 복구를 확인했습니다. 행 내용과 파일 해시가 일치했고 변조 암호문은 거절됐으며 기존 로컬 DB 건수는 그대로입니다. 전용 DB와 중간 덤프만 정리하고 실습용 키는 폐기했습니다. 실제 Supabase 변환·독립 키 보관·원격 R2 복구는 미실행입니다. 카카오 개발 앱과 운영 앱의 서로 다른 회원번호를 임의 연결하지 않는 기준과 구체적인 후속 범위는 [백업·복구 및 이관 준비](rehearsal-and-cutover.md)에 정리했습니다. 운영 Supabase·GitHub Pages·원격 DB·Cron·OAuth 설정은 변경하지 않았습니다.

### 2026-12-15 터치 영역 스테이징 반영과 로그인 화면 확인

커밋 `811cde4`의 터치 영역 보완을 포함한 `5a8d085` 소스를 기존 스테이징에 반영했습니다. 직전 배포 소스 `9337e7c`와 비교한 실행 코드 차이는 `SiteLayout.tsx`·`CommunityPages.css` 두 파일뿐이며 Worker API·마이그레이션·설정은 동일했습니다. 일반 GitHub Pages 빌드·Supabase 운영 원본에는 반영하지 않았습니다.

- 이전 버전: `ccdb9632-de28-44ca-b365-46200edd7a9c`.
- 새 버전: `26df8c81-8f25-4bc8-b526-3e83f652ce8e`, 배포 목록에서 100% 확인.
- `worker:staging:build`의 타입·정적 빌드 통과. 첫 dry-run은 도구 로그 폴더 쓰기 권한 오류를 출력했으나 번들 생성을 마쳤고, 권한이 허용된 실행으로 dry-run을 다시 실행해 오류 없는 종료 코드 0을 확인한 뒤 배포했습니다. 도구 자체 업데이트는 하지 않았습니다.
- 기존 Hyperdrive·private R2·동일 출처 주소와 `crons=[]` 설정을 유지했습니다. 비밀값·스위치·스키마를 수정하거나 데이터 정리 요청을 실행하지 않았습니다.

| 배포 뒤 읽기 검사 | 결과 |
|---|---|
| health·provider | 200, Google·X·Kakao 유지 |
| 공개 설정 | 200, 쓰기·업로드·사진 보기 모두 true |
| 방명록·5/2 후기·정적 archive | 모두 200 |
| 미인증 내 정보·관리 설정 | 모두 401 `UNAUTHORIZED` |
| 기존 카카오 세션 | 새 번들을 불러온 뒤 로그인 상태·기존 사용자 글 `123`과 첨부 표시 유지 |

360×800의 로그인된 방명록에서 헤더 링크·프로필 버튼·수정/삭제/신고·동의 라벨·하단 링크 높이를 모두 44px로 실측했습니다. 프로필 메뉴 항목도 44px이며 화면 안에 표시됐습니다. Escape로 닫은 뒤 프로필 버튼으로 포커스가 돌아왔습니다. 390×844 후기 폼의 동의란은 44px, 후기 등록 버튼은 112×44px이며 가로 넘침이 없고, 1280×800에서도 넘침이 없었습니다. 임시 화면 크기는 복구했습니다.

등록·수정·삭제·신고·좋아요 버튼으로 서버 쓰기를 시험하지 않았습니다. 이 검사는 기존 카카오 세션을 이용한 브라우저 미리보기이며 새 OAuth 왕복이나 실제 휴대전화 재시험은 아닙니다. 사진 선택·업로드를 다시 실행하거나 기존 사진을 내려받지 않았습니다.

후속 운영 원본 점검에서는 Supabase와 GitHub 로그인이 풀린 것을 확인했습니다. 개인 계정 정보·본문·파일을 내보내지 않았고 실제 스키마/건수도 아직 조회하지 못했습니다. [구조 조회 SQL](source-schema-preflight.sql)과 이관 조건을 준비했으며, 로그인 후 원본 컬럼을 먼저 대조합니다. Docker 엔진이 꺼져 있어 기존 Rancher Desktop을 시작한 뒤, 기존 로컬 DB를 바꾸지 않고 쿼리를 실행해 18행·조회 가능 14개·누락 표시 4개를 확인했습니다. 이는 로컬 문법/누락 처리 검사이며 원격 Supabase 스키마 확인이 아닙니다. 문서·조회 파일의 `git diff --check`도 통과했습니다. 실제 이관·암호키 보관·독립 복구·공개 전환은 별도 단계입니다.

### 2026-12-15 Supabase 원본 구조・집계 조회 완료

이후 사용자가 로그인한 원본 프로젝트에서 예상 18개 객체의 컬럼 정의와 다섯 항목의 집계를 SELECT로 확인했습니다. 09:47:51 KST 기준 사용자/identity 4개·방명록 7건·후기 1건·사진 4장/11,987바이트입니다. 사진 연결·용량 집계 차이와 진행 중 업로드 예약은 0이고 원본 커뮤니티 14개 테이블의 RLS는 모두 켜져 있었습니다. 이는 스테이징 집계와 별도이며 파일 바이트 해시나 전체 권한 QA를 확인한 결과는 아닙니다.

실제 provider는 Google 1・Kakao 1・`x` 2개였고 네 identity의 `provider_id`와 `identity_data.sub`가 모두 일치했습니다. Worker의 X provider 이름은 `twitter`이므로 명시 변환이 필요합니다. UUID→text 참조와 원본에 없는 예약 필드 3개도 정리했습니다. 개인 식별값·본문·파일을 내보내거나 운영 쓰기를 멈추지 않았습니다. [원본 기준선](source-inventory-20261215.md)과 [집계 SQL](source-data-preflight.sql)을 남겼으며, 실제 변환 도구와 암호화된 운영 백업은 아직 미실행입니다.
