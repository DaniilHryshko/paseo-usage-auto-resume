# Usage Auto Resume

[English](README.md)

사용 한도에 걸려 작업이 멈추면 같은 대화에서 에이전트에게 남은 작업을 이어가도록 요청하는 [Paseo](https://paseo.sh) 플러그인입니다. 한도가 풀리는 시각에 돌아와 “계속해”라고 보낼 필요가 없습니다.

![날짜별 예약 예시와 최근 활동을 보여 주는 Paseo의 Auto Resume 화면](assets/auto-resume.png)

## 사용 조건

**Paseo 앱과 데몬 0.16.0 이상**에서 **Settings → Plugins**를 열어 플러그인을 활성화하세요. 데몬이 실행되는 컴퓨터에서 제공자 CLI에 로그인하고, 컴퓨터가 절전 상태에 들어가지 않도록 설정하세요.

| 제공자 | 지원 범위 |
| --- | --- |
| Codex | 워크스페이스 액세스 토큰을 포함한 ChatGPT 구독. Paseo 0.16에서 시작한 대화를 0.17 이상에서 다시 열려면 Codex CLI 0.121.0 이상이 필요합니다. |
| Claude | 설정 토큰(setup token)을 포함한 claude.ai 구독 |
| Antigravity | API 과금을 사용하지 않는 세션. Paseo 0.17 이상에서 직접 실행 명령을 지정할 때는 `acp`를 포함하세요. |
| OpenCode | Go와 무료 사용 한도가 기록된 모델. OpenCode 2.2.2 이상이 필요합니다. |

API 과금으로 확인된 세션은 재개하지 않습니다. Claude와 Codex는 [신뢰하는 게이트웨이](#신뢰하는-게이트웨이)도 사용할 수 있습니다. 로그인 방식과 사용량 확인 조건은 [계정 확인 안내](docs/accounts.md)를 참고하세요.

## 설치

자동 재개를 사용할 각 컴퓨터에서 실행하세요.

```bash
paseo plugin install github:babo-jeonguk/paseo-usage-auto-resume
```

## 작동 방식

사이드바에서 **Auto Resume**를 여세요. 자동 재개 대상인 에이전트가 사용 한도로 멈추면 예약이 표시됩니다. 데몬이나 플러그인을 재시작해도 예약은 유지됩니다. 데몬이 실행 중이면 앱은 닫아도 됩니다.

예약 시각이 되면 플러그인이 메시지를 보내도 되는지 확인합니다. 확인 대기 상태라면 표시된 시각에 계정이나 사용량을 다시 확인합니다. 직접 메시지를 보내거나 에이전트를 보관하면 대기 중인 예약이 취소됩니다. 예약 시각에 에이전트가 승인이나 입력을 기다리는 경우에도 취소됩니다.

## 예약 관리

| 하려는 일 | Auto Resume에서 할 일 |
| --- | --- |
| 이번 재개 건너뛰기 | 예약 스위치를 끄세요. 예약 시각 전까지 다시 켤 수 있습니다. |
| 여러 예약을 한꺼번에 켜거나 끄기 | 상단 스위치를 사용하세요. 화면에 보이는 대기 중인 예약에만 적용됩니다. |
| 재개 미루기 | **+10m** 버튼을 누르거나 시각을 선택하세요. 시각을 바꾸면 꺼 둔 예약도 켜집니다. |
| 한 번만 전달할 지시 추가하기 | **Extra instructions**에 입력하세요. |
| 대화로 돌아가기 | 스위치 옆에 화살표 아이콘이 있으면 누르세요. |
| 결과 확인하기 | **Recent activity**를 펼치면 최근 24시간의 결과가 표시됩니다. |

대화에서도 메시지 입력창 옆 **Auto Resume**를 눌러 예약을 관리할 수 있습니다. 한도가 일찍 풀렸다면 **Resume now**를 누르고 한 번 더 눌러 확인하세요. 꺼 둔 예약도 바로 재개할 수 있습니다. 이때도 필요한 계정 및 사용량 확인을 거칩니다.

![재개 시각 변경, 추가 지시, 즉시 재개 기능이 있는 대화 화면](assets/composer.png)

## 설정

**Settings → Plugins → Usage Auto Resume**을 여세요.

![백그라운드 에이전트와 제공자별 스위치가 있는 Paseo 설정 화면](assets/settings.png)

- **Automatic resume**에서 각 제공자는 기본적으로 켜져 있습니다. 제공자나 프로필을 끄면 해당 제공자나 프로필의 대기 중인 예약이 취소됩니다.
- **Resume background agents**는 기본적으로 꺼져 있습니다. 켜면 목록에서 숨겨진 백그라운드 에이전트와 백그라운드 작업공간의 에이전트도 포함합니다. 끄면 이들의 대기 중인 예약이 취소됩니다.
- **Continue prompt**에서 사용 한도가 풀릴 때 보낼 메시지를 바꿀 수 있습니다. **Reset to default**를 누르면 서브에이전트의 작업까지 이어가도록 요청하는 기본 메시지로 돌아갑니다. 플러그인은 상위 에이전트에게만 메시지를 보냅니다.

### 신뢰하는 게이트웨이

**게이트웨이를 신뢰하기 전에 사용량이 구독으로 처리되는지 직접 확인하세요.** 플러그인은 게이트웨이의 과금 방식을 확인할 수 없으며 자동 재개로 요금이 발생할 수 있습니다.

1. Claude 또는 Codex 제공자의 **Trusted gateways → Configured endpoints**에서 주소를 확인하세요. 감지된 주소가 자동으로 신뢰되지는 않습니다.
2. 주소가 없다면 **Advanced → Trusted gateways**에서 제공자를 선택하고 **Add gateway**를 누르세요. 사용자 지정 경로를 포함한 기본 URL 전체를 입력하되 인증 키 등 비밀 정보는 제외하세요.
3. 해당 제공자에서 **Trust**를 누르세요. **⋯** 메뉴에서 주소를 수정하거나 신뢰를 해제할 수 있습니다. 신뢰를 해제하면 해당 주소를 쓰는 예약은 다음 확인 때 취소됩니다.

### Labs

**Retry after a provider overload**는 기본적으로 꺼져 있습니다. 켜면 Codex, Claude, Antigravity에서 제공자 과부하로 작업이 멈췄을 때 연속으로 최대 세 번 재시도합니다. 재시도에는 정해진 메시지를 사용합니다. 끄면 대기 중인 과부하 재시도가 취소됩니다.

일부 Antigravity 버전은 응답에 성공한 뒤에도 이전 오류를 다시 보고해 추가 재시도가 발생할 수 있습니다. [과부하 재시도 규칙](docs/behavior.md#labs-retry-after-a-provider-overload)을 참고하세요.

## 데이터와 과금

- **읽는 정보** — 에이전트 상태, 최근 한도 안내, 프롬프트 전송 시각과 CLI 로그인 정보를 읽습니다. OpenCode는 로컬 세션 데이터베이스와 필요시 인증 파일도 읽습니다.
- **저장하는 정보** — 데몬이 실행되는 컴퓨터에 예약, 추가 지시, 설정, 최근 활동과 세션 경로 충돌 기록을 저장합니다. 추가 지시는 전송 후 예약에서 삭제합니다. 로그인 토큰, 게이트웨이 키, OpenCode 키는 저장하거나 로그에 남기지 않습니다.
- **외부 통신과 비용** — 계정 확인을 위해 제공자나 신뢰하는 codex-lb 게이트웨이에 요청을 보낼 수 있습니다. 이 확인에는 모델을 사용하지 않습니다. 재개 메시지와 추가 지시는 Paseo를 통해 기존 에이전트에게 전달됩니다. 재개된 작업은 도구를 사용할 수 있으며 요금이 발생할 수 있습니다.

## 업데이트와 제거

업데이트하려면 다음 명령을 실행하세요.

```bash
paseo plugin update usage-auto-resume
```

플러그인과 설정을 제거하려면 다음 명령을 실행하세요.

```bash
paseo plugin remove usage-auto-resume
```

예약, 최근 활동과 세션 경로 충돌 기록까지 지우려면 Paseo 홈(기본값 `~/.paseo`) 아래의 `plugin-data/usage-auto-resume` 폴더를 삭제하세요.

## 도움말과 기여

다음 문서는 영어로 제공됩니다.

[문제 해결](docs/troubleshooting.md) · [예약 규칙과 데이터 접근](docs/behavior.md) · [개발 안내](docs/development.md) · [이슈](https://github.com/babo-jeonguk/paseo-usage-auto-resume/issues)

## 출처와 라이선스

[MIT](LICENSE). [서드파티 고지](THIRD_PARTY_NOTICES.md)를 참고하세요. [chat-resume](https://github.com/panrafal/paseo-plugins/tree/main/chat-resume), [paseo-continuity](https://github.com/keefeere/paseo-continuity), [paseo-limits](https://github.com/ortschun/paseo-limits), [paseo-defer](https://github.com/tomgrin10/paseo-defer)를 참고했습니다.
