# Remine Helper 시스템 목적 및 아키텍처 기준 명세서 (Core System Specification)

- **문서 버전**: v2.0.0
- **상태**: 공식 확정 (Ratified)
- **적용 대상**: `scripts/data-hub/`, `docs/ops.js`, `docs/`, `remine-helper/`

---

## 1. 시스템 목적 및 명세 문서 역할 분리

Remine Helper는 걸그룹 **RESCENE(리센느)**의 일정, 미디어, 공식 SNS 정보를 팬에게 전달하는 브라우저 확장 프로그램과 이를 운영·큐레이션하는 Ops 관리 시스템입니다.

### 1.1 문서 역할 분리 (3단 SSOT)
1. **[DATA_SPECIFICATION.md](./DATA_SPECIFICATION.md)**: 확장 프로그램이 소비하는 외부 배포 JSON(`core.json`, `schedules-{YYYY}.json`, `schedules.json`) 스키마 및 하위 호환 계약 전용.
2. **본 문서 (`SYSTEM_PURPOSE_AND_ARCHITECTURE_SPEC.md`)**: 시스템 기능 계약, 3계층 데이터 흐름, 공유 도메인 규칙, Ops/확장 내부 아키텍처 전용. (AI 개발 프로세스 규정은 `~/.gemini/GEMINI.md` 및 `CLAUDE.md`에서 관리하며 본 문서에서 중복 서술하지 않음.)
3. **[specs/adr/](./adr/README.md)**: 주요 아키텍처 결정 배경 및 불변 제약 이력 보존.

---

## 2. 3계층 단방향 아키텍처 및 공유 도메인 코어 SSOT

시스템의 데이터 흐름은 단방향(Unidirectional)으로 유지하며, 배포본 데이터가 원천 마스터나 오버라이드를 역방향으로 덮어쓰는 순환 오염을 금지합니다.

```mermaid
flowchart LR
    subgraph Layer1 [1계층: 원천 수집 (Ingestion)]
        Crawlers["Mnet / Blip / YouTube"] --> RawMaster["순수 마스터 아카이브<br/>(master-schedules.json)"]
    end

    subgraph Layer2 [2계층: 관리 큐레이션 (Ops Curation)]
        OpsPortal["관리자 Ops 포털"] <--> Overrides["보정 차분 SSOT<br/>(schedule-overrides.json)"]
    end

    subgraph Core [공유 도메인 코어 SSOT]
        DomainCore["대표 선출 · 클러스터링 · Pure Diff · 합성 · Gist 로더"]
    end

    subgraph Layer3 [3계층: 합성 및 배포 (Build & Serve)]
        RawMaster --> Synthesizer["빌더 (fetch-all.js)"]
        Overrides --> Synthesizer
        Core --> OpsPortal
        Core --> Synthesizer
        Synthesizer --> Dist["core.json / schedules-{YYYY}.json / schedules.json"]
    end

    Dist --> Clients["확장 프로그램 & 웹 캘린더"]
```

- **공유 도메인 코어 (Single Domain Core)**:
  - 브라우저 Ops(`docs/ops.js`)와 Node 파이프라인(`scripts/data-hub/`)은 대표 일정 선출(`determineClusterPrimary`), 전이적 클러스터링, Pure Diff(`computePureDiff`), 오버라이드 합성, Gist Truncation 안전 로더를 각각 복제 구현하지 않고 **동일한 순수 JS 도메인 모듈**을 공유합니다(Phase 2 구축 대상).

---

## 3. 데이터 자산 소유권 및 Gist 버전 관리·동시성 격리

| 파일명 | 저장소 | 단일 소유자 (Writer) | 역할 |
| :--- | :--- | :--- | :--- |
| **`master-schedules.json`** | Gist / Git / Pages | 수집기 (`schedule.js`) | 크롤링 공식 원본 아카이브 (`linkedScheduleIds`, `isDeleted`, `custom_` 유입 금지) |
| **`schedule-overrides.json`** | Gist | Ops 포털 (`ops.js`) | 관리자 수동 보정(Pure Diff), 커스텀 일정, 필터·운영 모드 설정 |
| **`core.json`** | Gist / Pages | 빌더 (`fetch-all.js`) | 초기 구동 초경량 헤드 (최근 영상, SNS, 활성 일정, `availableYears` 인덱스) |
| **`schedules-{YYYY}.json`** | Gist / Pages | 빌더 (`fetch-all.js`) | 연도별 정제·클러스터링 완료 스케줄 아카이브 |
| **`schedules.json`** | Gist / Pages | 빌더 (`fetch-all.js`) | *(전환기 유예)* 연도별 지연 로드 클라이언트 보급 전까지 현행 확장 버전용 병행 생성 |

### 3.1 동시성 격리 및 Gist Git 롤백
- **파일 단위 격리 쓰기 (Atomic File Patch)**: Ops 포털은 `schedule-overrides.json`만 PATCH하고, 파이프라인(`upload-gist.js`)은 배포 산출물과 `master-schedules.json`만 갱신합니다.
- **엔티티 스코프 3-Way 병합**: 저장 직전 원격 최신본을 조회하되, 관리자가 현재 편집 중인 대상 일정(Target Entity) 단위로만 `Base`·`Local`·`Remote` 충돌 여부를 판정합니다. 무관한 타 일정의 원격 변경분은 자동 병합합니다.
- **Gist 버전 관리 활용**: Gist는 Git 저장소이므로 스키마 오염이나 저장 유실 시 로컬 캐시(`.cache/`)가 아니라 Gist 원격 Git 커밋 히스토리를 기준으로 복구합니다.

---

## 4. 순수 마스터 · Pure Diff · 커스텀(`custom_`) 단일 SSOT

1. **순수 마스터 불변성**: 관리자가 일정을 수정·숨김·연결하더라도 `master-schedules.json`의 원천 레코드는 변형하거나 삭제하지 않습니다. (검수 보조 태그 외 변조 금지)
2. **Pure Diff (최소 차분)**: `sourceOverrides[id]`에는 마스터 원본(`rawBase`) 대비 실제로 달라진 필드만 기록합니다.
3. **재수집 원복 방지 (Anti-Reversion)**: 크롤러가 원천 일정을 다시 수집하더라도 `schedule-overrides.json`의 보정 값과 삭제 상태가 원천 데이터를 우선합니다.
4. **Canonical ID & `custom_` 단일 SSOT**:
   - 모든 일정 ID는 `custom_`, `mnet_`, `yt_`, `blip_` 접두사를 따릅니다.
   - 수동 추가 일정(`custom_`)은 `customSchedules` 객체에만 존재하며, 삭제 시 `customSchedules[id].isDeleted = true`로 관리합니다. `sourceOverrides`에는 `custom_` 키를 기록하지 않습니다(Dual-SSOT 금지).

---

## 5. 클러스터링 및 대표 일정 선출 단일 규칙

동일 행사로 연결된(`linkedScheduleIds`) 다중 출처 일정을 1개의 대표 카드로 합성할 때 적용하는 결정론적 규칙입니다.

### 5.1 대표 일정(`determineClusterPrimary`) 선출 순위
1. **관리자 명시 대표 지정**: `isPrimary: true`가 설정된 일정 우선 (복수 시 ID 사전순)
2. **출처 기본 우선순위**: **`custom` > `mnet` > `youtube` > `blip`**
3. **시간 구체성**: 종일 일정(`isAllday: true`)보다 시작 시각이 명시된 일정 우선
4. **결정론적 고정**: 동순위 시 ID 사전순(`localeCompare`)

> *(주의: 현행 코드의 `_isModified` 우선 및 `blip > mnet` 점수식은 Phase 2에서 본 규칙으로 통일하며, 전환 전 기존 묶음의 대표 변경 내역을 실측으로 사전 검증합니다.)*

### 5.2 속성별 합성 규칙
- **`title`**: 대표 일정 제목 우선 (관리자 보정이 있으면 보정값 우선)
- **`startTime` / `endTime`**: 시각이 명시된 소스 우선 (단, `endTime >= startTime` 제약 준수)
- **`location` / `channel` / `url`**: 비어있지 않은 공식 정보를 보유한 소스에서 보완 (대표 우선 후 서브 보충)
- **`mediaIds`**: 클러스터 내 서브 일정들의 미디어 ID(`yt:`, `ig:`, `x:`, `tt:`) 합집합 (중복 제거)
- **`starAttendees`**: 클러스터 내 참석 멤버를 이름(`name`) 기준 합집합으로 병합
- **`linkedScheduleIds`**: 클러스터에 묶인 상호 ID 목록 (자기 자신 제외, 대표 카드 내 보존)

---

## 6. 다일 일정(Multi-day) 및 숨김(`isDeleted`)·링크 라이프사이클

### 6.1 다일 일정(`startTime` ~ `endTime`) 처리 규칙
1. **Ops 종료일 표시 및 편집**:
   - Ops 일정 카드에는 시작일~종료일이 다른 경우 기간 배지(`MM.DD ~ MM.DD`)를 표시합니다.
   - Ops 추가/수정 모달은 시작일/시작시간과 별도로 **종료일/종료시간** 입력을 제공합니다.
   - 저장 시 `item.endTime = startTime`으로 강제 덮어쓰기를 금지하며, `endTime < startTime` 역전 입력을 차단합니다.
2. **단일 다일 레코드 숨김**:
   - `startTime`~`endTime`을 가진 단일 레코드가 `isDeleted: true`로 숨김 처리되면, 파이프라인은 `core.json`, `schedules-{YYYY}.json`, `schedules.json`에서 해당 레코드를 제외하므로 **시작일부터 종료일까지 어느 날짜에도 노출되지 않아야 합니다.**
   - *(구분: 원천 플랫폼에서 날짜별로 서로 다른 ID로 분할 수집된 다일 행사 — 예: DAY1 `blip_1141361`, DAY2 `1141362` — 는 별도 레코드로 다룹니다.)*

### 6.2 묶음(클러스터) 숨김 및 연관 링크 라이프사이클
```
[묶음 대표 카드에서 🗑️ 숨김 클릭]
      └── 연결된 클러스터 내 일정 전체를 isDeleted: true 로 마킹 (해당 행사 비노출)
[서브 일정 상세 행에서 개별 숨김 클릭]
      └── 해당 출처 1건만 isDeleted: true 로 마킹 (잔여 비삭제 출처 중 차순위 대표 자동 승격)
```
- **삭제 일정의 링크 영속성**: 일정이 숨김(`isDeleted: true`) 처리되더라도 기존에 맺었던 `linkedScheduleIds`는 `sourceOverrides`에 함께 보존해, 복구 시 원래 묶음으로 즉시 복귀할 수 있게 합니다.
- **명시적 언링크 시 유령 링크 제거**: 비삭제 활성 일정이 삭제 일정과의 연결을 명시적으로 해제하면, 삭제 일정 쪽의 잔존 대칭 링크도 함께 제거합니다.

---

## 7. 연도별 아카이브 분리 및 레거시 폐기 규정

1. **연도별 아카이브 분리 (Expand-Contract)**:
   - 배포본을 `schedules-{YYYY}.json`으로 분할하고, `core.json`의 `schedules.availableYears`에 연도 목록을 제공합니다.
   - `core.schedules.activeItems`는 `startTime >= (현재 - 14일) || endTime >= (현재 - 14일)` 기준으로 진행 중인 다일 일정을 포함합니다.
   - 신규 확장 버전 보급 전까지 기존 통합 `schedules.json`을 병행 생성합니다.
2. **폐기 대상 기술 부채**:
   - `extField` 보조 객체 생성 및 소비 계층 제거 (`channel`, `location` 최상위 필드 단일화).
   - 파이프라인의 v1 스키마 마이그레이션(`migrateOverridesV1toV2`, `legacyAliases`) 제거.
   - Ops 브라우저 메모리의 v1 3원 분해(`created`/`modified`/`deleted`) 및 가상키 폴백(`_originKey`, `getScheduleKey`) 제거.

---

## 8. Staging vs Production 안전 격리 및 용량 SLA

- **2단계 배포 게이트**: Ops 포털의 `저장 적용`은 `schedule-overrides.json`(Staging)까지만 반영하며, GitHub Actions 파이프라인이 합성 결과에 대해 `validate.js` 검증(유효 날짜, ID 규격, 용량 상한, 삭제 노출 0건)을 통과한 경우에만 실서비스 배포본(`core.json`, `schedules-{YYYY}.json`, `schedules.json`)을 갱신합니다.
- **용량 SLA**: [DATA_SPECIFICATION.md](./DATA_SPECIFICATION.md#2-api-엔드포인트-구성-및-용량-상한선-budget)의 상한(`core.json <= 80 KB`, `schedules-{YYYY}.json <= 250 KB`, 유예 기간 `schedules.json <= 450 KB`)을 따릅니다.

---

## 9. 확장 프로그램(`remine-helper/`) 기능 계약 및 순수 뷰어 원칙

1. **기능 범위 (Chrome · Firefox 공통)**:
   - **상단 8개 탭**: `홈`, `스케줄`, `Shorts`, `Instagram`, `X.com`, `Tiktok`, `Clip`, `SceneFlix`
   - **홈**: 실시간 라이브 배너, 공식 채널 바로가기, `RESCENE official` / `RESCENE Archive` / `안녕하세요원이입니다잘부탁드립니다` 유튜브 목록, 팬페이지 바로가기
   - **스케줄**: 월간 캘린더(단일·다일 연속 배지) 및 리스트 뷰, 일정 상세 모달 + 관련 미디어 임베드(`mediaIds`/URL), 오늘/월 이동
   - **설정·환경**: 사이드패널/대시보드 2모드, 다크/라이트 테마, 주기 백그라운드 동기화(ETag 304 조건부 요청) 및 일정 알림
2. **순수 뷰어(Thin Client) 전환 원칙**:
   - 확장 프로그램은 데이터 필터링·중복 제거·병합 연산을 수행하지 않고 파이프라인이 확정한 배포본을 그대로 렌더링합니다.
   - 남아있는 `filterAndDeduplicateSchedules`, `deduplicateScheduleList`, 미사용 `EXCLUDE_SCHEDULE_REGEX`를 Phase 5에서 제거하고 `schedules-{YYYY}.json` 연도별 지연 로드를 적용합니다.

---

## 10. Ops 포털(`docs/ops-m7k2x9.html`) 기능 계약 및 단일 상태 모델

1. **기능 범위**:
   - GitHub 토큰 인증/로그아웃, 월별 탐색·오늘 이동·검색, 새로고침
   - 일정 추가·수정(시작/종료 일시, 종일, 분류, 채널, 장소, URL, URL 메타 가져오기, 메시지, 썸네일, 공식 유튜브 여부, 참석 멤버, 대표 지정), 묶음/개별 숨김·복구, 공식 원본 복원, 연관 일정 연결·해제
   - 파이프라인 `auto` / `review` 운영 모드 전환, 채널·키워드·쇼츠 제외 필터 설정, 변경 내역·사이드패널 사용자 뷰 미리보기, 초기화, 엔티티 스코프 3-Way 저장
2. **아키텍처 단순화 목표 (Phase 4)**:
   - Gist 인입 시 `extractGistFileContent` 단일 진입점을 통해 `truncated: true`인 대용량 파일을 `raw_url`로 안전 조회합니다.
   - 브라우저 내부 상태를 영속 v2.0 스키마와 일치하는 `{ masterItems, overrides }` 단일 모델로 통합하여 3원 분해·역조립 복잡성을 제거합니다.

---

## 11. 모바일 극소형 화면 및 크로스 브라우징 규약

- **최소 뷰포트**: 가로 **320px** (iPhone 13 mini 기준)에서 Ops 상단 헤더, 액션 버튼, 일정 카드, 편집 모달이 겹치거나 잘리지 않아야 합니다.
- **PWA Safe Area**: `viewport-fit=cover` 및 상/하단 `env(safe-area-inset-*)` 적용으로 iOS 홈 화면 추가 환경의 노치/바 겹침을 방지합니다.
- **크로스 브라우징**: Chrome, Firefox 확장 환경과 desktop/iOS Safari 웹 환경에서 레이아웃·데이터 로딩 동등성을 유지합니다.

---

## 12. 브랜드 에셋 분리 및 단계별 스토어 릴리즈 규약

1. **브랜드 에셋 분리**: RESCENE 공식 로고는 공식 채널 표시에만 사용하며, 확장 프로그램 심볼 및 Ops 관리자 아이콘과 분리합니다.
2. **스토어 팩트 준수**: 과장된 수식어를 배제하고 실제 제공 기능만 기술하며, 스토어·소개 페이지 캡처에는 실제 배포 데이터를 사용합니다.
3. **단계별 릴리즈 순서**:
   - `1) Chrome 웹스토어 심사 제출` → `2) Chrome 심사 승인 확인` → `3) 소개 페이지 및 Firefox 배포` 순서로 진행해 버전 불일치를 방지합니다.
   - 승인 감시용 임시 Cron 워크플로우는 릴리즈 확인 후 자동 중단합니다.
