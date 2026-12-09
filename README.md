# TICKET CHAIN

블록체인 기반 P2P 티켓 발급 및 안전 거래 플랫폼입니다. 지갑 서명, 로컬 체인 거래, DB 동기화를 연결하고 모바일 검표와 행사 운영 화면을 제공합니다.

## 현재 구현

- 행사 검색·종류 필터, 행사 상세 및 자유석 티켓 선택
- 지갑 연결 및 SIWE 로그인: 일회용 nonce, 서명 검증, HttpOnly 세션, 출처 검사
- 관리자 행사 등록, 티켓 발급 및 최초 판매 등록
- 표시 가격만 결제하는 구매, ERC-721 소유권 이전 및 계약 내 대금 보관
- 자유 가격 재판매, 판매 등록 취소, 오래된 등록·가격의 구매 거절
- 행사 취소 및 거래별 원 결제자의 전액 환불 청구
- 종료 24시간 이후 관리자 정산 확정, 판매자 정산 청구 및 지갑 인출
- 체인 이벤트를 PostgreSQL 조회 사본에 반영하는 별도 worker, 중복 제거 및 로컬 체인 재조직 재수집
- 데스크톱·모바일 반응형 화면, 서명·처리·확정·실패·DB 갱신 상태 안내
- 발급자 권한 승인·회수, 행사별 검표자 지정, 서명된 입장 QR의 판독과 중복 입장 방지
- 판매 마감 전 미사용 최초 구매의 일반 환불, 티켓 무효화와 재판매 등록 취소
- Privy 이메일 가입 및 EVM 내장 지갑 연동, Gemini API를 사용하는 포스터 자동입력과 이상거래 검토 요약

## 시스템 구성

| 영역 | 기술 | 담당 범위 |
| --- | --- | --- |
| FE | Next.js App Router, React, TypeScript, Tailwind CSS, TanStack Query | 행사 목록·상세, 구매·재판매, 내 티켓, 거래 내역, 관리자·검표 화면. `wagmi`와 `viem`으로 지갑 서명 및 거래 확정 상태를 표시합니다. |
| BE | Next.js Route Handler, Node.js, Prisma | 같은 Next.js 앱의 `/api`가 인증·세션·권한, 행사 메타데이터, 티켓·거래 조회, AI 요청을 담당합니다. 구매·검표·환불 등 상태 변경 거래는 지갑이 서명해 체인에 보냅니다. |
| 인증·지갑 | SIWE, Privy | 연결한 지갑의 서명 또는 Privy 이메일 인증 토큰을 서버에서 검증해 세션을 발급합니다. Privy 첫 가입에는 EVM 내장 지갑을 연동합니다. |
| 스마트 계약 | Solidity, OpenZeppelin ERC-721·AccessControl·EIP-712 | 티켓 소유권·재판매·대금 예치·환불·정산, 발급자·검표 권한, 입장 확정을 처리합니다. 거래 수수료 0.25%는 판매대금에서 공제하며, 입장 완료 여부를 계약에 기록합니다. |
| DB·동기화 | Prisma, PostgreSQL 스키마, 별도 TypeScript 인덱서 | DB에는 행사 이름·장소·설명, 세션·지갑 연결 정보, 티켓·거래 조회 사본을 저장합니다. 인덱서가 체인 이벤트를 읽어 사본을 갱신합니다. 소유권·금전·입장 상태의 기준은 계약입니다. |
| AI | 서버에서 호출하는 Google Gemini API | 포스터에서 행사명·장소·시작 시각을 추출합니다. 이상거래 후보는 서버 규칙으로 찾고, Gemini는 검토 요약과 확인 항목을 만듭니다. 관리자가 추출 결과와 거래 근거를 확인합니다. |
| 인프라 | pnpm 워크스페이스, Node.js, Hardhat, PGlite | 로컬에서 Next.js와 별도 인덱서, Hardhat 체인, 개발 DB를 실행합니다. Docker PostgreSQL 구성과 Sepolia 배포 스크립트를 제공합니다. |

## 실행

Node.js 24 이상과 pnpm 11.25.0을 사용합니다. 현재 컴퓨터의 Node 기본 버전이 낮으면 아래 실행기가 설치된 Codex 런타임을 찾아 사용합니다. 전역 Node 설정은 변경하지 않습니다.

```bash
cd /Users/choihyeonsik/Documents/capstone
./scripts/project.sh install
./scripts/project.sh dev
```

기본 주소는 **http://localhost:3000**입니다. 한 명령으로 다음을 준비합니다.

1. PGlite 기반 개발용 PostgreSQL 서버: `127.0.0.1:54329`
2. Prisma Client 생성 및 개발 스키마 반영
3. Hardhat 로컬 체인: `127.0.0.1:8545`, 체인 ID `31337`
4. 계약 컴파일·배포, 샘플 행사 4개·티켓 12매 발급
5. 이벤트 동기화 worker와 Next.js 웹 앱

이 터미널을 유지하고 종료할 때 Ctrl+C를 누릅니다. `.env`는 선택 사항이며, 파일이 있으면 `dev`가 읽습니다. 기본값은 `.env.example`을 참고하세요. 실제 웹 주소와 `APP_ORIGIN`은 일치해야 합니다. `localhost` 대신 `127.0.0.1`로 접속하면 로그인 출처가 달라지므로 문서의 주소로 접속하세요.

개발 체인은 재시작하면 새로 생성됩니다. DB에는 배포별 `instanceId`로 조회 사본을 구분하므로 예전 체인의 티켓을 현재 티켓으로 표시하지 않습니다. `.local/`은 개발 데이터·로그·브라우저 캐시이며 Git에서 제외합니다. 기존 PPT·보고서 파일은 변경하지 않았습니다.

### Docker의 PostgreSQL 사용

Docker가 실행 중인 환경에서는 실제 PostgreSQL로 동일한 스키마를 사용할 수 있습니다.

```bash
docker compose up -d
USE_EXTERNAL_POSTGRES=1 DATABASE_URL=postgresql://ticket:ticket_local_only@127.0.0.1:54329/ticket_chain ./scripts/project.sh dev
```

현재 환경에서 PostgreSQL 네이티브 프로세스의 공유 메모리 사용이 제한되어 개발 기본값은 PGlite입니다. PGlite는 단일 PostgreSQL 실행기를 연결 다중화하므로 운영 부하·성능·동시성 검증의 대체물이 아닙니다. Docker 구성은 제공했으며 실제 Docker 실행은 이번 환경에서 검증하지 않았습니다.

## 시연 순서

1. ‘지갑 연결’ → **발급자 · 관리자** 선택 → ‘행사 관리’에서 행사 등록·티켓 발급
2. 지갑 버튼에서 **구매자 A**로 변경 → 행사 상세에서 티켓 선택 → 구매 확인·서명
3. ‘내 티켓’에서 소유권 확인 → 재판매 선택 → 원하는 테스트 ETH 가격 입력·등록
4. **구매자 B**로 변경 → 같은 행사에서 재판매 티켓 구매
5. 관리자 지갑 → 행사 취소. A와 B는 각각 ‘거래 내역’에서 본인 구매금 전액 환불 청구
6. ‘인출 가능 금액’이 생기면 ‘지갑으로 인출’ 실행

개발용 지갑은 Hardhat의 **공개된 테스트 계정**입니다. 로컬 호스트와 체인 31337에서만 사용할 수 있습니다. 실제 자산을 보내면 안 됩니다. 브라우저 지갑도 연결할 수 있으며 로컬 네트워크를 직접 설정해야 합니다. 배포용 빌드에서는 `NEXT_PUBLIC_ENABLE_LOCAL_WALLET=false`로 개발용 지갑을 제거합니다.

### 새 기능을 별도 로컬 환경에서 실행하기

QR 검표와 일반 환불은 새 계약 배포가 필요합니다. 기존 로컬 체인과 DB를 사용 중이면 다음 명령으로 별도 테스트 환경을 시작합니다.

```bash
RPC_URL=http://127.0.0.1:28545 DEV_DB_PORT=54331 PORT=3001 \
  TICKET_DEPLOYMENT_FILE=.local/implementation-deployment.json \
  NEXT_DIST_DIR=.next-implementation ./scripts/project.sh dev
```

- `/admin`에서 관리자 지갑으로 발급자 역할을 승인·회수하고, 행사별 검표자 지갑을 지정합니다. 검표자는 `/check-in`에서 행사를 선택하고 카메라 또는 QR 사진으로 읽은 뒤 입장 거래에 서명합니다. 휴대전화 카메라 시연은 HTTPS 주소를 사용합니다.
- 관람객은 행사 시간에 `/tickets`에서 입장 QR을 생성합니다. 입장 확정 후 같은 티켓을 다시 쓰면 계약에서 거절합니다.
- `/transactions`에서는 판매 마감 전이며 재판매가 성립하지 않은 미사용 최초 구매 건에 ‘일반 환불 청구’가 표시됩니다. 환불된 티켓은 무효화되고 활성 재판매 등록은 취소됩니다. 환불 금액은 별도로 ‘지갑으로 인출’합니다.

### 포스터 자동입력과 이상거래 검토

프로젝트 루트 `.env`에 `GEMINI_API_KEY`와 이미지 및 구조화 출력을 지원하는 `GEMINI_MODEL` ID를 설정합니다. 앱 서버를 다시 시작한 후 관리자 화면에서 사용합니다. [Gemini 이미지 입력](https://aistudio.google.com/docs/image-understanding) · [구조화 출력](https://aistudio.google.com/docs/structured-output)

- `/admin`에서 공개 행사 포스터를 올리면 행사명·장소·시작 시각을 읽어 빈 입력칸을 채웁니다. 값을 검토하고 나머지 필수 정보를 입력한 뒤 지갑 서명으로 등록합니다.
- `/admin/reviews`에서 가격 급등·반복 재판매의 근거 거래를 확인하고 ‘검토 요약 생성’을 누르면 우선 확인 항목을 제안합니다. 시연 기준은 직전 구매가 대비 2배 이상 또는 동일 티켓의 24시간 이내 3회 이상 재판매입니다.
- AI 설정이 없거나 제공자 호출이 실패해도 수동 행사 등록과 규칙 기반 검토 목록을 이용할 수 있습니다.

### 이메일로 가입하고 티켓 지갑 사용하기

이메일 인증과 내장 지갑은 Privy 설정을 추가한 환경에서 사용할 수 있습니다. 가입 시 준비한 지갑 주소로 구매, 재판매, 환불 청구와 인출을 승인합니다. 지갑 주소는 로그인 창에서 복사할 수 있습니다. 계정 DB에는 검증된 공개 주소와 인증 사용자 ID를 보관합니다.

1. `./scripts/project.sh install`로 저장소 의존성을 설치합니다. Privy React SDK는 웹 앱 의존성에 포함되어 있습니다. [Privy SDK 설치](https://docs.privy.io/basics/react/installation)
2. Privy 대시보드에서 사용할 앱에 **Email** 로그인, 사용자 제어 내장 지갑, **Return user data in an identity token**을 설정하고 시연 주소를 허용합니다. 앱 ID를 `NEXT_PUBLIC_PRIVY_APP_ID`, 토큰 검증용 공개 키를 `PRIVY_VERIFICATION_KEY`에 넣습니다. [이메일 로그인](https://docs.privy.io/authentication/user-authentication/login-methods/email), [Identity token 설정](https://docs.privy.io/user-management/users/identity-tokens), [토큰 검증 키](https://docs.privy.io/authentication/user-authentication/access-tokens#verifying-the-access-token)
3. 공개 시연에는 `NEXT_PUBLIC_CHAIN_ID=11155111`, Sepolia `RPC_URL`, 브라우저에 공개 가능한 `NEXT_PUBLIC_RPC_URL`, `TICKET_DEPLOYMENT_FILE`을 설정합니다. 테스트 ETH가 있는 전용 배포 계정의 `SEPOLIA_DEPLOYER_KEY`와 `SEPOLIA_RPC_URL`을 설정한 뒤 `./scripts/project.sh contracts:deploy:sepolia`를 실행하면 기본 `.local/sepolia-deployment.json`에 새 배포 정보가 생성됩니다. 실행 중인 시연 앱은 이 배포 파일을 사용합니다. 관리자 지갑으로 시연 행사와 티켓을 준비합니다.
4. `./scripts/project.sh dev`를 실행하면 기존 DB에 지갑 계정 테이블과 세션 열이 추가됩니다. **이메일로 계속하기**에서 인증한 다음, 지갑 주소를 복사해 테스트 ETH를 지급하고 구매를 승인합니다. 잔액과 예상 가스비는 구매 화면에서 확인할 수 있습니다.

별도 브라우저에서 같은 이메일로 로그인해 같은 주소와 티켓이 열리는지 확인합니다. 이어서 기존 지갑 사용자에게 재판매하고, 행사 취소 시 두 결제자가 각각 환불을 청구·인출하는 흐름을 검증합니다. 개발 환경에서 토큰 검증은 테스트 서명으로 확인했으며, 실제 이메일 수신과 Sepolia 시연은 설정 후 검증 대상입니다.

## 대금 정책

| 항목 | 구현한 규칙 |
| --- | --- |
| 구매금 | 표시 가격과 정확히 같은 금액만 허용. 가스비 별도 |
| 플랫폼 수수료 | `floor(거래금액 × 25 / 10000)` wei. 판매대금에서 공제 |
| 판매자 몫 | 거래대금에서 위 수수료를 뺀 금액. 반올림 나머지는 판매자 몫 |
| 대금 보관 | 최초 판매와 모든 재판매의 전체 대금을 거래별로 유지 |
| 행사 취소 | 정산 확정 전 관리자 취소. 모든 관련 티켓의 거래를 논리적으로 차단 |
| 환불 | 현재 소유자와 관계없이 각 거래의 원 결제자가 전액 청구. 수수료 없음 |
| 정산 | 행사 종료 24시간 후 관리자 확인. 이후 행사 취소 불가 |
| 청구·인출 | 거래별 환불·정산을 청구하면 인출 가능 잔액으로 배분. 별도 `withdraw`로 송금 |
| 일반 전송 | 플랫폼 거래 밖 ERC-721 전송·승인을 차단해 거래 기록 우회를 방지 |

외부 송금은 재진입을 방어하고 실패 시 상태가 되돌아갑니다. `totalEscrow + totalCredits`를 계약의 지급 의무로 추적합니다. 계약에 강제로 보내진 여분의 ETH를 제외하면 정상 흐름에서는 이 합이 계약 잔액과 같습니다.

실제 행사 개최·취소 사실은 관리자가 확인합니다. 블록체인만으로 개최 사실을 판단하지 않습니다. 현재 버전은 시험용이며 실제 자금이나 운영 행사에 배포하지 않습니다.

## 저장소 구성

```text
apps/web/               Next.js 화면·API·SIWE 인증
apps/indexer/           이벤트 수집·중복 제거·DB 사본 복구
packages/contracts/    Solidity 계약·컴파일·실제 EVM 테스트
packages/database/     Prisma 스키마·PostgreSQL 접속
packages/shared/       계약 ABI·공통 타입·수수료 계산
scripts/               로컬 실행·샘플 배포·테스트 실행기
tests/integration/     API·인증·체인·DB 통합 시험
tests/e2e/             Playwright 사용자 흐름 시험
docs/                  구현 계획·검증 기록·실제 화면
```

체인에는 소유권·판매 등록·금액·거래·행사 상태를 기록합니다. DB에는 행사명·장소·설명·테마, 인증 nonce·세션, 체인 조회 사본과 동기화 커서를 저장합니다. 개인정보나 인증 비밀값을 체인에 쓰지 않습니다. 소유권과 금전 처리의 최종 검증은 계약이 수행합니다.

동기화는 `instanceId + chainId + txHash + logIndex`로 중복을 제거하고 블록 해시 변경 시 배포 블록부터 다시 수집합니다. 재조직에서 사라진 행사는 조회에서 제외하며, 같은 행사 ID에 다른 생성 거래가 생기면 예전 표시 정보를 초기화합니다. 공개 체인의 확정 대기 블록 수·RPC 장애·실제 재조직은 테스트넷 단계에서 별도 검증해야 합니다.

## 검사 명령

```bash
./scripts/project.sh typecheck
./scripts/project.sh test
# 앱·DB·worker가 실행 중이어야 합니다. 테스트 ETH만 사용합니다.
E2E_ORIGIN=http://localhost:3001 ./scripts/project.sh test:integration
# 일반 로컬 환경의 브라우저 자동화
PLAYWRIGHT_BROWSERS_PATH=.local/browsers ./scripts/project.sh exec playwright install chromium
PLAYWRIGHT_BROWSERS_PATH=.local/browsers E2E_ORIGIN=http://localhost:3001 ./scripts/project.sh test:e2e
NEXT_PUBLIC_ENABLE_LOCAL_WALLET=false ./scripts/project.sh build
```

계약 테스트는 별도 임시 체인 `18545`를 사용합니다. 통합 테스트는 현재 개발 체인에 시험 행사를 만들고, 재조직 시험에서 snapshot/revert를 사용하므로 다른 사람이 동시에 시연 중일 때 실행하지 마세요. 자세한 결과는 [검증 기록](docs/verification.md)을 참고하세요.

## 남은 실환경 검증

1. Gemini API 키와 모델 ID를 설정한 환경에서 실제 포스터 추출과 검토 요약 확인
2. Sepolia 계약 배포, Privy 이메일 인증·동일 지갑 복원 및 내장 지갑으로 첫 구매 확인
3. HTTPS에서 휴대전화 카메라로 QR 검표
4. Docker PostgreSQL과 인덱서 재시작·장애 복구 검증

기존 설계는 [구현 계획](docs/implementation-plan.md)을 참고하세요. 이번 구현에서 선택한 개발 DB와 수수료·환불 청구/인출 규칙은 이 README를 기준으로 합니다.
