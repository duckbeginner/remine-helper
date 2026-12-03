# Remine Helper 데이터 명세 기준 (Data Specification Contract v2.0)

본 문서는 **Remine Helper**의 클라이언트(Chrome/Firefox 확장 프로그램 및 GitHub Pages 웹 앱)와 데이터 파이프라인(`scripts/data-hub/`) 간의 **외부 배포 JSON 데이터 계약(Data Contract)**만 정의합니다.

- 시스템 목적·기능 명세·파이프라인/Ops 내부 아키텍처: [SYSTEM_PURPOSE_AND_ARCHITECTURE_SPEC.md](./SYSTEM_PURPOSE_AND_ARCHITECTURE_SPEC.md)
- 과거 설계 결정 이력: [specs/adr/](./adr/README.md)

---

## 1. 기본 원칙 및 하위 호환성 정책 (Expand-Contract)

1. **활성 클라이언트 무중단 호환 (Expand-Contract)**:
   - 스토어에 이미 배포되어 실사용자가 사용 중인 확장 프로그램이 소비하는 기존 배포 파일과 필수 필드는 대체 클라이언트 배포 전까지 계약 파괴 없이 유지합니다.
   - 신규 기능에 필요한 필드나 분할 엔드포인트는 기존 스키마를 깨뜨리지 않는 범위에서 먼저 확장(Expand)하고, 신규 클라이언트 보급이 완료된 이후 구 경로를 단계적으로 축소(Contract)합니다.
2. **`extField` 제거 확정 (Deprecated → Removed in Phase 3)**:
   - 과거 하위 호환 유예 대상이었던 `extField`는 제거로 확정합니다.
   - 방송사/플랫폼 채널명과 오프라인 장소는 최상위 표준 필드인 `channel`, `location`만 단일 공급하며, Phase 3 파이프라인 정비를 통해 `core.json`, `schedules-{YYYY}.json`, `schedules.json` 배포본에서 `extField` 생성을 중단합니다.
3. **연도별 아카이브 분리 및 기존 `schedules.json` 병행 유예**:
   - 연간 스케줄 누적에 따른 단일 파일 용량 증가에 대응하기 위해 연도별 평탄 아카이브 파일 `schedules-{YYYY}.json`을 도입합니다.
   - GitHub Gist는 하위 디렉터리를 지원하지 않으므로, Gist 루트와 GitHub Pages(`docs/api/v1/`) 파일명을 동일하게 평탄 구조(`schedules-2024.json`, `schedules-2025.json`, `schedules-2026.json` 등)로 맞춥니다.
   - 연도별 지연 로드를 지원하는 확장 프로그램 버전이 Chrome/Firefox 스토어에 배포될 때까지는 현행 클라이언트가 참조하는 통합 `schedules.json`을 병행 생성하여 하위 호환을 유지합니다.

---

## 2. API 엔드포인트 구성 및 용량 상한선 (Budget)

배포 베이스 URL: `https://duckbeginner.github.io/remine-helper/api/v1/` (Gist Raw 파일명과 1:1 일치)

| 파일명 | 역할 및 용도 | 갱신 주기 | 용량 목표 / 하드 상한 |
| :--- | :--- | :---: | :---: |
| **`core.json`** | 초기 구동용 초경량 헤드 (최신 영상, 라이브 상태, SNS 피드, 활성 스케줄, 연도 인덱스) | 매 20분 | 목표 `<= 60 KB` / 상한 **`80 KB`** |
| **`schedules-{YYYY}.json`** | 해당 연도(`YYYY`)의 정제·클러스터링 완료 스케줄 아카이브 | 매 20분 | 연도당 상한 **`250 KB`** |
| **`schedules.json`** | *(전환기 병행 유예)* 현행 확장 버전용 전수 스케줄 아카이브 | 매 20분 | 목표 `<= 300 KB` / 상한 **`450 KB`** |

- 전환기 통합 `schedules.json`은 `extField` 제거 및 기본값(`isAllday: false` 등) 생략을 적용해 불필요한 바이트를 줄입니다.

---

## 3. 스케줄 데이터 스키마 (`ScheduleItem`)

### 3.1 필드 정의 테이블

| 필드명 | 타입 | 필수 여부 | 설명 및 규격 | 예시 |
| :--- | :--- | :---: | :--- | :--- |
| **`id`** | string | **필수** | Canonical 접두사(`custom_`, `mnet_`, `yt_`, `blip_`)를 포함한 불변 고유 식별자 | `"blip_23485"`, `"mnet_678a1b"` |
| **`title`** | string | **필수** | 스케줄 명칭/제목 (앞뒤 공백 제거) | `"[방송] MBC 쇼! 음악중심"` |
| **`startTime`** | string | **필수** | 시작 일시 (ISO-8601) | `"2026-09-15T15:15:00+09:00"` |
| **`endTime`** | string | 선택 | 종료 일시 (ISO-8601). `startTime`과 동일하면 생략 가능하며, 존재 시 반드시 `endTime >= startTime`이어야 함 | `"2026-09-15T16:30:00+09:00"` |
| **`isAllday`** | boolean | 선택 | 종일 일정 여부 (기본값 `false`는 배포본에서 생략 가능) | `true` |
| **`typeId`** | number | 선택 | 표준 카테고리 ID (1:방송, 2:릴리즈, 3:영상, 4:기념일, 5:행사, 6:팬이벤트, 7:일정) | `1` |
| **`typeText`** | string | 선택 | 한글 분류 라벨 ('방송', '라디오', '영상', '행사', '공연', '팬사인회', '기념일', '화보', '릴리즈', '공지', '기타') | `"방송"` |
| **`channel`** | string | 선택 | 방송사/플랫폼 채널명 (최상위 단일 표준 필드) | `"MBC"`, `"KBS2"`, `"SBS"` |
| **`location`** | string | 선택 | 오프라인 장소/공연장 명칭 (최상위 단일 표준 필드) | `"상암 MBC 공개홀"` |
| **`url`** | string | 선택 | 공식 상세 페이지 또는 예매/시청 링크 | `"https://..."` |
| **`thumbnail`** | string | 선택 | 대표 썸네일/포스터 이미지 URL | `"https://..."` |
| **`source`** | string | 선택 | 데이터 출처 식별자 (`"blip"`, `"mnet"`, `"youtube"`, `"custom"`) | `"blip"` |
| **`isOfficialYoutube`** | boolean | 선택 | RESCENE 공식 유튜브 채널 직접 업로드 여부 | `true` |
| **`message`** | string | 선택 | 본문 상세 안내 (공백/줄바꿈 정리) | `"리센느 출연 안내..."` |
| **`mediaIds`** | array | 선택 | 관련 미디어 식별자(`yt:...`, `ig:...`, `x:...`, `tt:...`) 배열 | `["yt:abc123", "x:987"]` |
| **`starAttendees`** | array | 선택 | 참석 멤버 객체 배열 (`AttendeeItem`, 하단 3.2 참조) | `[{ "id": "...", "name": "원이" }]` |
| **`linkedScheduleIds`** | array | 선택 | 동일 행사로 묶인 연관 일정 Canonical ID 배열 (자기 자신 제외) | `["mnet_123", "blip_456"]` |
| **`isPrimary`** | boolean | 선택 | 관리자 명시 대표 일정 지정 여부 (`true`인 경우만 포함 가능) | `true` |

> **폐기 필드 안내 (`extField`)**: 과거 `{ key, value }` 보조 객체였던 `extField`는 제거 확정되었으며 신규 배포 계약에서 제외합니다.

---

### 3.2 참석 멤버 스키마 (`AttendeeItem`)

`starAttendees` 배열에 포함되는 개별 멤버 객체 규격입니다.

```json
{
  "id": "67a5924253c0ed13ba18b38a",
  "name": "리브",
  "nickname": "올리브🫒",
  "profileImg": "icons/member_liv.jpeg"
}
```

| 필드명 | 타입 | 필수 여부 | 설명 |
| :--- | :--- | :---: | :--- |
| **`name`** | string | **필수** | 공인 멤버 활동명 (`"원이"`, `"리브"`, `"미나미"`, `"메이"`, `"제나"` 중 하나) |
| **`id`** | string | 권장 | 플랫폼 고유 불변 ID |
| **`nickname`** | string | 선택 | 수집 당시 플랫폼 내 닉네임 |
| **`profileImg`** | string | 선택 | 프로필 이미지 경로 또는 URL |

---

## 4. `core.json` 최상위 구조 명세

`core.json`은 확장 프로그램 팝업 및 사이드패널 초기 구동 시 즉시 렌더링하기 위한 초경량 헤드 파일입니다.

```json
{
  "version": "1.0.0",
  "updatedAt": "2026-12-03T14:00:00.000Z",
  "updatedAtTimestamp": 1796306400000,
  "youtube": {
    "isLive": false,
    "liveInfo": null,
    "officialVideos": [],
    "playlistVideos": [],
    "woniVideos": []
  },
  "sns": {
    "instagram": [],
    "tiktok": [],
    "x": []
  },
  "schedules": {
    "activeItems": [],
    "activeCount": 40,
    "totalMasterCount": 1554,
    "masterUpdatedAt": "2026-12-03T14:00:00.000Z",
    "availableYears": [2024, 2025, 2026, 2027, 2028]
  },
  "metadata": {
    "channels": [],
    "fanpages": [],
    "members": {}
  }
}
```

### `schedules.activeItems` 포함 규칙
- **활성 기간 기준**: **`startTime >= (현재 - 14일)` 또는 `endTime >= (현재 - 14일)`** 인 일정을 포함합니다. (14일 이전에 시작했더라도 현재 진행 중인 다일 일정이 초기 화면에서 빠지지 않도록 `endTime`을 함께 판정합니다.)
- **연도 인덱스 (`availableYears`)**: 배포된 `schedules-{YYYY}.json`에 존재하는 연도를 오름차순 정수 배열로 제공합니다. 신규 클라이언트는 이 목록을 기준으로 사용자가 탐색하는 연도 파일만 지연 로드합니다.
- **경량화**: `activeItems`에서는 `message` 본문 등 장문 필드를 생략해 `core.json` 용량 예산(목표 `<= 60 KB`, 상한 `80 KB`)을 준수합니다.

---

## 5. `schedules-{YYYY}.json` 및 `schedules.json` 구조 명세

```json
{
  "version": "1.0.0",
  "year": 2026,
  "updatedAt": "2026-12-03T14:00:00.000Z",
  "updatedAtTimestamp": 1796306400000,
  "totalCount": 391,
  "items": [
    /* 해당 범위의 클러스터링·오버라이드 합성 완료 ScheduleItem 배열 (오름차순 정렬) */
  ]
}
```

- **`schedules-{YYYY}.json`**: `startTime` 또는 `endTime`이 해당 연도(`YYYY`)에 걸치는 합성 완료 일정을 포함하며, 연도를 넘기는 다일 일정(`예: 2026-12-28 ~ 2027-01-02`)은 시작 연도와 종료 연도 양쪽 파일에 각각 포함될 수 있습니다. (`year` 필드 포함)
- **`schedules.json`** *(하위 호환 유예)*: 전체 기간 합성 완료 일정을 담습니다. (`year` 필드 없음)

---

## 6. 품질 및 유효성 검증 규칙 (Validation Rules)

1. **배열 무결성**: `core.schedules.activeItems`, `schedules-{YYYY}.json`, `schedules.json`의 모든 요소는 유효한 `id`, `title`, `startTime`을 가져야 하며, `isDeleted: true` 일정은 0건이어야 합니다.
2. **날짜 및 기간 무결성**:
   - `startTime`과 존재하는 `endTime`은 `new Date(...).getTime()`이 `NaN`이 아닌 유효한 시각이어야 합니다.
   - `endTime`이 존재하면 반드시 **`new Date(endTime).getTime() >= new Date(startTime).getTime()`**을 만족해야 합니다 (`endTime < startTime` 역전 금지).
3. **용량 상한선**:
   - `core.json`: 하드 상한 `80 KB` (목표 `<= 60 KB`)
   - `schedules-{YYYY}.json`: 연도당 하드 상한 `250 KB`
   - `schedules.json` (전환기 유예): 하드 상한 `450 KB` (목표 `<= 300 KB`)
4. **멤버 매핑 표준**: `starAttendees`의 `name`은 공인된 5인 멤버 활동명(`"원이"`, `"리브"`, `"미나미"`, `"메이"`, `"제나"`) 중 하나여야 합니다.
