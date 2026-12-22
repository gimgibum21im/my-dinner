# my-dinner

Cloudflare Workers AI를 이용해 오늘의 저녁 메뉴와 음식 이미지를 생성하고 GitHub Issue로 발행하는 자동화 프로젝트입니다.

## 동작 방식

1. GitHub Actions의 `workflow_dispatch`로 실행합니다.
2. Workers AI의 Llama 3.3 70B 모델이 한국어 메뉴와 설명을 생성합니다.
3. FLUX.1 [schnell]이 추천 메뉴의 음식 이미지를 생성합니다.
4. 생성 이미지를 `assets/daily-menu/YYYY-MM-DD.jpg`에 저장하고, 같은 날짜의 GitHub Issue를 생성하거나 갱신합니다.

## 사용 모델

| 목적 | 모델 |
| --- | --- |
| 메뉴 추천 | `@cf/meta/llama-3.3-70b-instruct-fp8-fast` |
| 이미지 생성 | `@cf/black-forest-labs/flux-1-schnell` |

Workers AI 무료 할당량은 계정 기준 하루 10,000 Neurons이며 모델 간 공유됩니다. 사용량이 일일 할당량을 넘으면 요청이 실패할 수 있습니다.

## GitHub 설정

저장소의 **Settings → Secrets and variables → Actions → Repository secrets**에서 아래 Secret을 등록하세요.

| 이름 | 값 |
| --- | --- |
| `CF_ACCOUNT_ID` | Cloudflare Account ID |
| `CF_API_KEY` | Workers AI 실행 권한이 있는 Cloudflare API Token |

Cloudflare API Token에는 해당 계정의 **Workers AI - Read** 및 **Workers AI - Edit** 권한이 필요합니다.

GitHub Actions는 `GITHUB_TOKEN`을 사용하며, Workflow에 `contents: write`, `issues: write` 권한을 선언했습니다. 별도 GitHub 토큰 Secret은 필요하지 않습니다.

## 실행 방법

1. GitHub 저장소의 **Actions** 탭으로 이동합니다.
2. **오늘의 저녁 메뉴 추천** workflow를 선택합니다.
3. **Run workflow**를 누릅니다.
4. 완료되면 Issues 탭에서 오늘의 메뉴와 이미지를 확인합니다.

같은 날짜에 다시 실행하면 중복 Issue를 만들지 않고 기존 Issue와 이미지를 갱신합니다. 이미지는 저장소의 `assets/daily-menu/` 경로에 커밋됩니다.

## 보안

- Cloudflare 자격 증명은 GitHub Secrets로만 전달합니다.
- 토큰과 API 요청 본문은 로그에 출력하지 않습니다.
- GitHub Actions에는 필요한 저장소 권한만 부여합니다.
