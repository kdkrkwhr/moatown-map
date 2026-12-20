# 모아타운 현황지도

서울시가 선정한 모아타운과 세부 사업구역을 찾는 공개 지도입니다. 검색창에 `강북구 착공`처럼 입력하거나 자치구와 사업 단계 필터를 함께 선택하세요. 관리계획 승인은 대상지 단위로, 조합설립·사업인가·착공은 하위 구역 단위로 찾을 수 있습니다. 검색 결과를 누르면 해당 상세와 원문이 열립니다. 모바일은 하단 검색 패널을 누르거나 위로 끌어 올려 사용합니다.

[![서울 모아타운 현황지도 공개 화면](./docs/images/readme-preview.png)](https://moatownmap.com/)

[지도 열기](https://moatownmap.com/) · [Q&A](https://moatownmap.com/qa.html) · [상세 설계](docs/architecture.md)

## 대상지와 세부구역이 지도에 표시되는 과정

```mermaid
flowchart TD
    snapshot["검증된 날짜별 자료<br/>moatown-data/latest.json이 가리키는 스냅샷"] --> towns["대상지·세부구역 명부"]
    snapshot --> shapes["경계 GeoJSON · 대표 위치"]
    towns --> search["지역·단계·시공사 검색"]
    shapes --> map["지도 경계와 핀"]
    search --> detail["선택한 대상지·세부구역 상세"]
    map --> detail
    detail --> source["항목별 기준일·원문"]
    detail --> model["3D 보기<br/>선택한 대상지의 건물·계획 자료"]
```

## 지도에서 찾아보기

### 사업 단계와 시공사

- [착공 구역](https://moatownmap.com/?progress=construction) · [관리계획 승인 대상지](https://moatownmap.com/?plan=approved) · [취소 이력](https://moatownmap.com/?plan=canceled)
- [시공사가 선정된 사업](https://moatownmap.com/?contractor=all)에서 업체별 사업을 모아 보거나 검색창에 시공사명을 입력하세요. 구역과 조합별로 선정 근거를 열 수 있습니다.
- [시공사 선정 절차가 확인된 구역](https://moatownmap.com/?contractor=pending)에서 입찰 참여 업체, 우선협상대상자, 공고 일정과 근거를 확인할 수 있습니다.
- [모아타운 Q&A](https://moatownmap.com/qa.html)에서 주소, 추진 단계, 시공사, 3D 계획에 대한 답을 읽고 해당 화면을 바로 열 수 있습니다.
- [공식 자료와 언론 보도](https://moatownmap.com/news.html)에서 지역과 출처를 고르거나 관련 대상지의 지도 상세를 열 수 있습니다.
- [위성 지도와 지적편집도 보기](https://moatownmap.com/?map=hybrid&cadastral=1)

### 기존 건물과 건축 후 예상 배치

- [서울 108개 대상지 기존 건물 3D 목록](docs/3d-city-results.md) · [화곡동 354](https://moatownmap.com/?town=mt-202603-public-002&view=3d) · [신월동 102-33](https://moatownmap.com/?town=mt-202603-public-067&view=3d) · [번동 429-114](https://moatownmap.com/?town=mt-202603-public-034&view=3d) · [면목동 86-3](https://moatownmap.com/?town=mt-202603-public-010&view=3d)
- [전체 대상지 건축 후 예상 3D 수록·보류 현황](docs/3d-plan-coverage.md) · [시흥동 817 일대](https://moatownmap.com/?town=mt-202603-public-025&view=3d&mode=after) · [화곡동 1087 구역별·전체 배치](https://moatownmap.com/?town=mt-202603-public-001&view=3d&mode=after)
- 건축 후 3D 배치 보기 · [번동 1~5구역](https://moatownmap.com/?town=mt-202603-public-034&view=3d&mode=after) · [면목역 1·2·4·6구역](https://moatownmap.com/?town=mt-202603-public-010&view=3d&mode=after) · [신월동 A1~A4](https://moatownmap.com/?town=mt-202603-public-067&view=3d&mode=after)
- [3D 시범 수집·검증 결과](docs/3d-pilot-results.md) · [시범 작업 지시서](docs/3d-pilot.md)

### 자료와 설계 문서

- [데이터 출처와 수집 범위](docs/data-sources.md)
- [2026.11.25 전체 데이터 검수와 항목별 수록률](docs/data-audit-2026-11-25.md)
- [최신 데이터 스냅샷](moatown-data/latest.json)
- [배경지도 출처 및 표시 원칙](docs/basemap.md)
- [제품 기획서](docs/product-spec.html)
- [상세 설계](docs/architecture.md)

## 첫 공개 범위

- 서울시 공식 선정 대상지. 신청만 한 곳은 제외합니다.
- 서울 전역 → 모아타운 → 세부 사업구역. 확인하지 못한 경계·위치·수치는 추정하지 않습니다.
- GitHub Pages에서 공개 정적 데이터를 읽습니다. 로그인, 운영진 기능, 소식 수집 배치, AI는 이번 범위가 아닙니다.

## 저장소 구성

- `docs/`: README를 제외한 모든 문서
- `moatown-data/`: 한국시간 기준 날짜별 공개 데이터
- `index.html`: 공개 지도와 대상지 목록 진입점
- `app.mjs`, `map-engine.mjs`, `styles.css`: 지도 화면과 배경지도·경계 및 선택 동작
- `vendor/turf/`: 주소 좌표와 참고 외곽의 포함 관계를 판별하는 Turf 모듈과 라이선스

완성된 스냅샷을 검증한 뒤 `moatown-data/latest.json`을 변경합니다. Pages 배포 시 최신 명부에서 대상지와 세부구역별 정적 상세 페이지(`/towns/<townId>/`, `/towns/<townId>/<zoneId>/`)와 사이트맵을 생성합니다. 첫 HTML에 추진 단계, 자료 기준일과 원문 링크가 들어가며, 지도가 준비되면 같은 주소에서 탐색을 계속할 수 있습니다. 기존 쿼리 링크도 지원합니다. 로컬 미리보기 전에는 `node scripts/build-sitemap.mjs`를 실행합니다.


## AI 컨텍스트 브리프 v1

첫 공개 이후 추가한 기능입니다. ‘AI 컨텍스트 브리프’는 이 사이트에서 사용하는 공개 페이지 요약의 이름입니다. 공인 표준이나 특정 안경·검색 서비스의 자동 인식을 전제하지 않습니다. 모델 호출 없이 수록 자료에서 생성하며 관심구역, 열람 기록, 주소 검색 내용은 사용하지 않습니다.

각 대표 페이지의 첫 HTML에서 아래와 같은 링크를 찾고, `href`를 **요청한 사이트의 루트** 기준으로 해석해 GET으로 가져옵니다. 응답은 UTF-8 JSON입니다. JavaScript는 필요하지 않습니다.

```html
<link id="context-brief" rel="alternate" type="application/json" title="AI 컨텍스트 브리프" href="/briefs/index.json">
```

| 대표 경로 | JSON 경로 | `type` |
|---|---|---|
| `/` | `/briefs/index.json` | `map` |
| `/towns/<townId>/` | `/briefs/towns/<townId>/index.json` | `town` |
| `/towns/<townId>/<zoneId>/` | `/briefs/towns/<townId>/<zoneId>/index.json` | `zone` |
| `/news.html` | `/briefs/news.json` | `news` |
| `/qa.html` | `/briefs/qa.json` | `qa` |

모든 브리프에 `version`(정수 1), `page_url`(공개 canonical), `type`, `title`, `summary`가 있습니다. 클라이언트는 지원하는 버전인지, `page_url`이 해당 페이지의 canonical과 일치하는지 확인합니다. 필터·검색·탭·3D·취소 이력은 별도 대표 페이지로 생성하지 않습니다.

- 지도와 구역의 `source_url`은 공개 데이터 파일입니다. `snapshot_date`는 수록본 기준일이며 `coverage: "partial"`은 전수 확인이 끝나지 않았다는 뜻입니다. 지도에는 수록 건수와 `limitations`도 있습니다.
- 구역은 `town_id`와 세부구역일 때만 있는 `zone_id`로 식별합니다. `stage`는 해당 레코드의 명시적 관리계획 또는 사업 추진 단계입니다. `value`, 공식 원문 `source_url`, 원자료 기준일 `source_as_of`(일 또는 월), 확인일 `checked_on`, 기록된 경우 적용 범위 `scope`를 제공합니다. 대상지 승인고시는 같은 이름의 신규 고시가 하나일 때 그 원문으로도 대조합니다.
- `recent_official`은 같은 ID 조합에 직접 연결된 공식 소식 중 확인 가능한 최근 한 건입니다. 상위 대상지에는 하위 구역 전용 소식을 넣지 않습니다. 소식 제목에서 단계를 추론하지 않습니다.
- 사업 소식은 `official`과 `media`별로 피드 `source_url`, 수집일 `collected_on`, 게시일순 첫 확인 항목 `latest`를 제공합니다. 소식에는 `id`, `title`, 원문 `source_url`, 게시일 `published_on`, 확인일 `verified_on`이 있습니다.
- Q&A의 `topics`는 각 주제의 첫 질문과 답변 첫 문단, 해당 문답의 첫 출처 및 주제 링크를 제공합니다. `checked_on`은 푸터의 `data-topics`가 지정한 문답 그룹 확인일입니다.

날짜는 `YYYY-MM-DD` 형식이며 월만 기록된 원자료에는 `YYYY-MM`을 유지합니다. 미확인 값은 `null` 또는 생략으로 표시합니다. 원문이나 확인일이 없는 단계와 소식은 제외합니다. `null`을 사업 취소, 무변화, 소식 부재로 해석하지 마세요.

입력 자료나 문답 수정 후 저장소 루트에서 `node scripts/build-sitemap.mjs`를 실행하면 상세 HTML, 브리프, 사이트맵과 robots가 함께 생성됩니다. HTML·모듈을 바꿨다면 아래 캐시 동기화를 먼저 실행합니다. `node --test tests/context-brief.test.mjs`로 정적 링크와 실제 응답을 검사합니다.

`briefs/`와 `towns/`는 Git에서 제외한 생성물입니다. 명부에서 빠진 경로는 이전 사이트맵과 상세 HTML 끝의 해시로 확인합니다. 이전 빌드가 만든 HTML과 JSON이 모두 그대로인 경우에만 두 파일을 정리합니다.

## 로컬 확인

저장소 루트에서 `python3 -m http.server 8000`을 실행한 다음 `http://localhost:8000/`을 엽니다. 네이버 배경지도를 로컬에서 확인하려면 해당 주소를 Maps 애플리케이션의 Web 서비스 URL에 등록해야 합니다. 지도·소식·Q&A 페이지의 HTML, CSS, 모듈 또는 여기에서 참조하는 `assets/` 이미지를 수정한 후에는 `node scripts/sync-assets.mjs`를 실행하고 변경된 참조를 함께 커밋합니다. `node --test`는 공개 페이지와 하위 모듈, 이미지의 캐시 태그도 검사합니다.

네이버 일반·위성 지도에서 지적편집도를 겹쳐 보거나 거리 재기로 두 지점의 직선거리를 확인할 수 있습니다. 법정 경계는 관할 기관의 최신 고시에서 확인하세요.
