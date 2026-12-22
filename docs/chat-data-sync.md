# 챗봇 서버 자료 동기화

지도 공개본과 챗봇 서버를 별도로 운영합니다. 챗봇 서버는 서울 시각 오전 7시에 공개본을 확인하고, 피클의 자료 갱신이나 Pages 배포가 늦어질 때를 대비해 정오까지 네 번 더 확인합니다. 서울시나 자치구의 공고 수집, 원본 생성과 GitHub Pages 배포는 기존 절차를 따릅니다.

## 데이터와 날짜

- 공개 원본은 `https://moatownmap.com/moatown-data/latest.json`과 `https://moatownmap.com/moatown-data/news/official.json`입니다. 다른 호스트와 리디렉션을 허용하지 않습니다.
- `latest.json`의 `files`에 직접 나열된 JSON과 GeoJSON을 상대 경로 그대로 함께 배치합니다. 대상지, 세부구역, 경계, 제외, 계획, 검수 자료의 경로는 서로 다른 날짜를 가질 수 있습니다. 예를 들어 2026-12-19 수록본의 대상지 경로는 `snapshots/2026-12-18/towns.json`, 세부구역 경로는 `snapshots/2026-12-19/zones.json`입니다.
- 공개 목록에 직접 없는 과거 자료, 하위 색인의 추가 링크, 언론 피드, `updates/checks.json`, 공고 원문은 다운로드하지 않습니다. 원천 기관별 조사 성공 여부를 이 동기화 결과로 판정할 수 없습니다.
- `snapshot_date`는 지도 수록본 날짜입니다. `official_collected_on`은 공식 피드의 `collected_on`입니다. 두 날짜는 별도로 표시합니다. `coverage: partial`은 여전히 부분 자료입니다. 개별 사실은 `source_as_of`와 `checked_on`, 소식은 `published_on`과 `verified_on`을 따릅니다. 없는 확인일을 동기화 시각으로 채우지 않습니다.
- `last_attempt_at`과 `last_success_at`은 서버의 시도·성공 시각이며 UTC ISO 형식입니다. 같은 내용의 재검증도 성공으로 기록됩니다. 원본 자체가 오래됐을 수 있으므로 두 자료 날짜도 함께 확인합니다.
- `overdue`는 가장 최근 서울 오전 7시 이후 성공 기록이 없음을 뜻합니다. 원자료의 신선도 보증이 아닙니다. 동기화가 실패하면 종료 상태, 오류 분류와 이전 성공 시각을 함께 확인합니다.

## 패키지와 저장 위치

Node.js 24 이상을 사용합니다. 아래 빌드와 테스트는 저장소 루트에서 실행합니다. 네트워크 동기화 테스트는 가짜 응답만 사용합니다.

```sh
node scripts/sync-assets.mjs --check
node scripts/sync-pilot.mjs --check
node scripts/build-sitemap.mjs
node --test
node scripts/package-release.mjs server-code --list
OUT=$(mktemp -d)
node scripts/package-release.mjs server-code "$OUT/server"
node scripts/package-release.mjs pages "$OUT/pages"
```

서버용 `server-code`는 실행 모듈 9개와 동기화 서비스·타이머만 복사합니다. 공개 자료는 첫 동기화 때 서버에서 검증해 받습니다. 기존 `server` 대상은 기본 자료와 전체 직접 참조 파일까지 포함하는 별도 방식으로 유지합니다. 두 방식 모두 서버에는 파일 구조를 그대로 배치합니다. Pages에는 공개 패키지만 보내며 서버 코드, systemd 예시, 상태 저장소, 서비스 설정, 사용량 DB는 포함하지 않습니다.

예시 경로는 다음과 같습니다.

| 위치 | 역할 |
| --- | --- |
| `/opt/moatown-chat/current` | 배포한 서버 패키지. 코드와 기본 자료는 읽기 전용 |
| `/var/lib/moatown-chat/catalog` | 동기화 전용 비공개 디렉터리. 서버 코드·공개 폴더 밖에 미리 생성 |
| `/var/lib/moatown-chat/catalog/state.json` | 현재 묶음, 직전 묶음, 시도·성공 시각과 결과 |
| `/var/lib/moatown-chat/catalog/release-<UUID>/moatown-data/` | 검증 대상 전체 파일. 전환 뒤에는 변경 금지 |
| `/var/lib/moatown-chat/usage.sqlite` | 별도 사용량 DB. 동기화기가 접근하지 않음 |

승인 후 운영자가 서비스 계정과 경로를 준비합니다. 예시는 `moatown-chat` 계정과 그룹, `/usr/bin/node`를 가정합니다. 실제 경로를 확인하세요. 카탈로그는 같은 로컬 파일시스템에서 원자적 이름 변경과 파일 동기화를 지원해야 합니다. 전용 디렉터리 권한은 서비스 계정에만 부여합니다. 동기화기는 그 안에서만 쓰고, 챗봇은 읽기만 하면 됩니다.

챗봇 서비스와 동기화 작업에 **같은 절대 경로**를 설정합니다.

```sh
export MOATOWN_CHAT_DATA_DIR=/var/lib/moatown-chat/catalog
```

챗봇 서비스 환경변수를 처음 추가했다면 운영자가 해당 서비스를 재시작합니다. 이후 새 묶음은 다음 요청부터 반영됩니다. 동기화 작업에는 챗봇의 API 키, 사용량 DB 설정, 비밀 환경파일을 전달하지 마세요. 챗봇에서 이 경로를 설정하지 않으면 기본 자료만 읽을 수 있습니다. 코드 전용 설치에는 반드시 같은 경로를 설정하세요.

## 코드 전용 서버의 첫 동기화

운영 승인 후 서비스 계정으로 코드 루트에서 실행합니다. 위 환경변수를 설정하고 코드 디렉터리 밖에 전용 저장 디렉터리를 먼저 준비하세요. 코드 옆에 빈 `moatown-data/`를 만들지 마세요. `sync`는 실제 공개 서버에 접속하고 `status`는 로컬 자료만 검사합니다.

```sh
node server/sync-data.mjs sync
node server/sync-data.mjs status
```

- 수동과 예약 실행 모두 첫 실행을 자동 판정합니다. 기존 활성 묶음과 기본 자료 디렉터리가 없을 때 `latest.json`과 `news/official.json`부터 읽고 모든 직접 참조 파일을 받습니다. 최초에는 미래 날짜를 거부하며, 이후에는 마지막 활성 묶음과 비교해 날짜 후퇴도 거부합니다. 기본 자료가 있다면 처음부터 날짜 비교에 사용합니다.
- 첫 성공 전 `status`는 `mode=empty`, `files=0`, 날짜와 활성 경로는 `null`이며 종료 코드는 0이 아닙니다. 상태는 `not_synced`, `running` 또는 `failed`입니다. 챗봇은 미검증 자료로 답하지 않습니다. 오류를 확인한 뒤 같은 명령으로 재시도하거나 다음 예약을 기다립니다.
- 첫 성공 후 `status=ok`, `mode=synced`, `overdue=false`, 실제 자료 날짜와 파일 수를 확인한 뒤 챗봇을 공개하세요. 기존 묶음의 상태 파일 유실, 손상된 활성 자료, 일부만 있는 기본 자료는 최초 설치로 취급하지 않습니다. 관련 파일을 지워 검사를 우회하지 마세요.

## 서울 시각 오전 7시 동기화와 재확인

| 서울 시각 | 동작 |
| --- | --- |
| 07:00 | 공개 자료 전체 검증 |
| 07:30, 08:30, 10:00, 12:00 | 각각 한 번 재확인. 변경이 있거나 직전 시도가 실패하면 전체 검증 |

기존 타이머 하나로 하루 다섯 번만 예약합니다. 소식과 지도는 따로 발행될 수 있어 한쪽이 갱신돼도 나머지 예약을 유지합니다. 각 실행은 한 번의 검사로 종료하며 실패 직후 반복 요청하지 않습니다. 정오 검사 이후에 발행된 자료는 수동 동기화가 없으면 다음 날 첫 검사에서 반영됩니다.

서비스는 `node server/sync-data.mjs sync --scheduled`를 실행합니다. 예약 시각과 횟수는 systemd 타이머가 정합니다. 가장 최근 서울 오전 7시 이후 성공했고 직전 상태가 정상인 경우에만 아래 절차로 다운로드를 줄입니다.

1. 활성 묶음을 로컬에서 검증합니다. 공개본에서 `latest.json`, `news/official.json`과 목록에 해시가 없는 파일을 각각 한 번 확인합니다. 현재 해시 없는 파일은 제외 자료, 검수 자료, 지번 색인입니다.
2. 검증한 해당 경로의 강한 ETag가 있으면 `If-None-Match`를 보냅니다. 유효한 304 응답에는 로컬 내용을 사용합니다. ETag가 없거나 약한 값이면 본문을 받아 비교합니다. 같은 날짜의 정정도 확인합니다.
3. 내용이 모두 같으면 새 디렉터리를 만들지 않습니다. 실행 결과는 `check=recheck`, `changed=false`입니다. 달라진 파일이 있다면 받은 내용을 재사용해 전체 검증 후 전환합니다. 전체 검증 결과는 `check=full`이며 `changed`가 실제 전환 여부입니다. 실행 결과는 서비스 저널에서 확인합니다.

실패하면 활성 자료와 `last_success_at`을 유지합니다. 다음 예약에서는 조건부 요청 없이 전체 검증합니다. 당일 성공 후 재확인이 실패하면 `overdue=false`여도 `status=failed`일 수 있습니다. 상태와 원자료 날짜를 함께 확인하세요.

아래는 **운영 승인 후** 실행할 절차입니다. systemd 예시 파일은 패키지의 `server/systemd/`에 있습니다. 사용 계정, 작업 디렉터리, Node 경로, 환경변수 및 `ReadWritePaths`를 먼저 맞춥니다. 호스트의 시간대 설정을 바꾸지 않습니다.

```sh
cd /opt/moatown-chat/current
node --version
for time in 07:00 07:30 08:30 10:00 12:00
do
  systemd-analyze calendar "*-*-* $time:00 Asia/Seoul" || exit 1
done
systemd-analyze verify server/systemd/moatown-data-sync.service server/systemd/moatown-data-sync.timer
```

달력 해석이나 유닛 검사가 실패하면 활성화하지 않습니다. 다섯 예약의 서울 시각을 확인합니다. 기존 서버에도 동기화 코드와 서비스·타이머 두 파일을 함께 반영합니다. 유닛 등록·최초 실행은 시스템 관리 권한이 필요합니다.

```sh
install -m 0644 server/systemd/moatown-data-sync.service /etc/systemd/system/
install -m 0644 server/systemd/moatown-data-sync.timer /etc/systemd/system/
systemctl daemon-reload
systemctl start moatown-data-sync.service
systemctl status moatown-data-sync.service
journalctl -u moatown-data-sync.service -n 30 --no-pager
```

서비스 계정으로 아래 상태 검사를 실행합니다. `status`는 통신 없이 실제 활성 파일을 다시 검증합니다.

```sh
cd /opt/moatown-chat/current
MOATOWN_CHAT_DATA_DIR=/var/lib/moatown-chat/catalog node server/sync-data.mjs status
```

`status=ok`, `mode=synced`, `overdue=false`인지 확인하고 수록본 날짜와 소식 수집일을 공개 자료와 대조합니다. 정상이라면 예약을 활성화합니다.

```sh
systemctl enable --now moatown-data-sync.timer
systemctl list-timers --all moatown-data-sync.timer
```

`Persistent=true`이므로 서버가 꺼져 있어 놓친 예약은 타이머 활성화 시 정오 이후에도 보충 실행될 수 있습니다. 이미 활성화된 타이머를 교체했다면 `systemctl restart moatown-data-sync.timer` 후 `systemctl list-timers --all moatown-data-sync.timer`로 다음 예약을 확인합니다.

정오 이후 발행이나 긴급 복구 시 서비스 계정·디렉터리·환경에서 `node server/sync-data.mjs sync`를 직접 실행하면 전체 검증합니다. `systemctl start moatown-data-sync.service`는 예약 실행과 같은 방식으로 검사합니다. **두 방식 모두 실제 공개 서버에 요청합니다.** 예약 비활성화는 `systemctl disable --now moatown-data-sync.timer`로 합니다.

## 검증과 전환

1. 전용 디렉터리의 `sync.lock`을 독점 생성합니다. 다른 쓰기 작업이 있으면 새 작업을 거절합니다. 기존 활성 묶음을 계속 가리키며 시도 상태를 `running`으로 표시합니다.
2. 고정 HTTPS 원본에서 목록과 공식 피드를 읽습니다. 경로·형식·크기·시간 제한을 검사합니다. 개별 요청은 15초, 전체 다운로드는 8분, 목록은 1 MiB, 개별 자료는 12 MiB, 전체는 96 MiB 한도입니다.
3. 새 디렉터리에 파일을 채웁니다. `pilot_3d.hashes`의 SHA-256은 기존 빌드와 같은 줄바꿈 정규화 규칙을 적용합니다. 직전 활성 묶음의 파일이 새 해시에 맞으면 재사용합니다. 해시 없는 제외 자료·검수 자료·지번 색인과 목록·공식 피드는 전환 직전에 다시 받아 변경 여부를 확인합니다.
4. 실제 파일을 다시 열어 자료 날짜 후퇴·미래 날짜, 건수, 식별자와 상하 관계, 경계 연결, 공식 소식 출처·게시일·확인일·구역 연결을 검사합니다. 검증되지 않은 소식은 챗봇 근거에서 제외합니다. 공개처에 모든 파일을 묶는 공통 버전 서명이 없어 서로 다른 원본의 동시 발행을 완전히 증명할 수는 없습니다.
5. 모든 검사가 성공하면 같은 디렉터리에서 임시 상태 파일을 `state.json`으로 원자적으로 바꿉니다. 같은 내용이면 기존 묶음을 유지합니다. 질문 하나는 한 묶음에서만 답합니다. 화면과 서버의 근거가 다르면 답변을 보류합니다.

## 장애 대응

- 실패 시 종료 코드는 0이 아닙니다. `failed` 상태와 오류 분류를 확인하세요. 첫 성공 전에는 검증된 기본 자료가 있을 때만 사용하고, 이후에는 마지막 정상 자료를 유지합니다. 상태 파일 또는 묶음 손상 시 실행 중인 서버는 정상 메모리 자료를 우선 유지하고, 새로 시작하는 서버는 읽을 수 있는 직전 묶음 또는 기본 자료로 대체합니다. 모두 없으면 답변을 보류합니다. `read_failed`가 표시되면 정상 전환으로 간주하지 않습니다.
- `older_source_date`, `older_snapshot_file`, `future_source_date`는 서버 시각과 원본 날짜를 대조합니다. `digest_mismatch`나 `publication_changed`는 공개본 발행 완료 후 다시 시도합니다. `invalid_*`는 스키마·경로·자료 관계 변경 여부를 조사합니다. 검사를 우회해 개별 파일을 덮어쓰지 않습니다.
- 상태 파일 쓰기 자체가 실패하면 실패 내용이 파일에 남지 않을 수 있습니다. 타이머 등록만 보지 말고 서비스 종료 코드와 저널도 감시합니다. `running`이 지속되면 실행 중인 프로세스를 먼저 확인합니다. 강제 종료 후 남은 잠금은 실행 중인 작업이 없음을 확인하고 운영자가 별도로 복구합니다.
- 검증 실패한 임시 묶음은 정리합니다. 정상 발행한 과거 묶음은 자동 삭제하지 않습니다. 디스크 사용량을 감시하고 활성·직전 묶음과 상태 파일을 함께 백업합니다. 손상 시 예약과 챗봇을 멈추고 검증된 백업 전체를 복구한 뒤 `status` 검사부터 다시 진행합니다. 사용량 DB는 복구 대상에서 분리합니다.
