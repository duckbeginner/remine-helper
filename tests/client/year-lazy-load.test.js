// tests/client/year-lazy-load.test.js
// 확장프로그램 연도별 지연 로드 순수 엔진 & 활성 소비자(v1.0.5) 하위 호환 계약 검증

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestRunner, assert } from '../test-helper.js';
import {
  buildYearScheduleUrls,
  mergeYearSchedules,
  getAdjacentUnloadedYear
} from '../../remine-helper/common/modules/schedule-store.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const API_DIR = path.join(ROOT_DIR, 'docs/api/v1');

export async function run() {
  const runner = new TestRunner('Client - Year Lazy Load & Active Consumer Contract');
  runner.run();

  runner.test('buildYearScheduleUrls: Gist Raw -> GitHub Pages 순 연도별 엔드포인트 반환', () => {
    const urls = buildYearScheduleUrls(2026);
    assert.strictEqual(urls.length, 2);
    assert(urls[0].includes('gist.githubusercontent.com') && urls[0].endsWith('/schedules-2026.json'));
    assert(urls[1].includes('duckbeginner.github.io/remine-helper/api/v1/schedules-2026.json'));
    assert.deepStrictEqual(buildYearScheduleUrls('invalid'), []);
  });

  runner.test('mergeYearSchedules: 연도 경계 다일 일정 중복 제거 및 startTime 오름차순 정렬', () => {
    const schedulesByYear = {
      2025: [
        { id: 'mnet_cross', title: '연말 페스티벌', startTime: '2025-12-30T18:00:00+09:00', endTime: '2026-01-02T22:00:00+09:00' },
        { id: 'blip_2025', title: '2025 방송', startTime: '2025-06-01T15:00:00+09:00' }
      ],
      2026: [
        { id: 'mnet_cross', title: '연말 페스티벌', startTime: '2025-12-30T18:00:00+09:00', endTime: '2026-01-02T22:00:00+09:00', message: '상세본' },
        { id: 'blip_2026', title: '2026 팬미팅', startTime: '2026-03-10T19:00:00+09:00' }
      ]
    };
    const activeItems = [
      { id: 'blip_2026', title: '2026 팬미팅 (active)', startTime: '2026-03-10T19:00:00+09:00' },
      { id: 'custom_261201_abc123', title: '최신 활성 일정', startTime: '2026-12-01T10:00:00+09:00' },
      { id: 'broken_no_date', title: '날짜 없음' }
    ];

    const merged = mergeYearSchedules(schedulesByYear, activeItems);
    assert.strictEqual(merged.length, 4, 'mnet_cross, blip_2026 중복이 제거되고 유효 일정 4건만 남아야 함');
    assert.deepStrictEqual(
      merged.map(it => it.id),
      ['blip_2025', 'mnet_cross', 'blip_2026', 'custom_261201_abc123']
    );
    const crossItem = merged.find(it => it.id === 'mnet_cross');
    assert.strictEqual(crossItem.message, '상세본', '병합 시 상세 정보가 포함된 최신/연도 항목이 보존되어야 함');
  });

  runner.test('getAdjacentUnloadedYear: past/future 스크롤 경계 도달 시 미로드 인접 연도 산출', () => {
    const available = [2024, 2025, 2026, 2027];

    assert.strictEqual(getAdjacentUnloadedYear('past', [2026], available, 2026), 2025);
    assert.strictEqual(getAdjacentUnloadedYear('past', [2025, 2026], available, 2025), 2024);
    assert.strictEqual(getAdjacentUnloadedYear('past', [2024, 2025, 2026], available, 2024), null);

    assert.strictEqual(getAdjacentUnloadedYear('future', [2026], available, 2026), 2027);
    assert.strictEqual(getAdjacentUnloadedYear('future', [2026, 2027], available, 2027), null);
    assert.strictEqual(getAdjacentUnloadedYear('past', [2026], [], 2026), null);
  });

  runner.test('Active Consumer Contract: v1.0.5(core+schedules.json) 및 연도 분할 파일 계약 무결성 검증', () => {
    const core = JSON.parse(fs.readFileSync(path.join(API_DIR, 'core.json'), 'utf8'));
    const fullSchedules = JSON.parse(fs.readFileSync(path.join(API_DIR, 'schedules.json'), 'utf8'));

    assert(core.youtube && Array.isArray(core.youtube.officialVideos), 'core.youtube.officialVideos 계약 유지');
    assert(core.schedules && Array.isArray(core.schedules.activeItems), 'core.schedules.activeItems 계약 유지');
    assert(Array.isArray(core.schedules.availableYears) && core.schedules.availableYears.length > 0, 'availableYears 존재');
    assert(Array.isArray(fullSchedules.items) && fullSchedules.items.length > 0, 'v1.0.5 전환기 schedules.json.items 유지');

    for (const yr of core.schedules.availableYears) {
      const yrPath = path.join(API_DIR, `schedules-${yr}.json`);
      assert(fs.existsSync(yrPath), `schedules-${yr}.json 파일 실존`);
      const yrData = JSON.parse(fs.readFileSync(yrPath, 'utf8'));
      assert.strictEqual(yrData.year, yr);
      assert(Array.isArray(yrData.items));
      const deletedCount = yrData.items.filter(it => it && it.isDeleted === true).length;
      const extCount = yrData.items.filter(it => it && it.extField !== undefined).length;
      assert.strictEqual(deletedCount, 0, `schedules-${yr}.json 내 삭제 일정 0건`);
      assert.strictEqual(extCount, 0, `schedules-${yr}.json 내 extField 0건`);
    }
  });

  runner.test('Cache Invalidation & UI Guards: ETag 초기화, wheel 리스너 중복 방지, modalEmbedBodyContent 정리 검증', () => {
    const bgCode = fs.readFileSync(path.join(ROOT_DIR, 'remine-helper/background.js'), 'utf8');
    const calCode = fs.readFileSync(path.join(ROOT_DIR, 'remine-helper/common/modules/calendar.js'), 'utf8');
    const modalCode = fs.readFileSync(path.join(ROOT_DIR, 'remine-helper/common/modules/modals.js'), 'utf8');

    assert(bgCode.includes('storagePayload.scheduleYearEtags = {}'), '마스터 갱신 시 scheduleYearEtags도 함께 초기화되어야 합니다.');
    assert(bgCode.includes('const effectiveForce = Boolean(force || !hasCachedArray)'), '로컬 연도 배열 부재 시 ETag 304 교착을 피하기 위해 force fetch 해야 합니다.');
    assert(bgCode.includes('ensureScheduleYearLoaded(Number(request.year), Boolean(request.force), true)'), 'ENSURE_SCHEDULE_YEAR에서도 전환기 폴백을 지원해야 합니다.');
    assert(calCode.includes("scrollEl.removeEventListener('wheel', scrollEl._remineWheelHandler)"), 'renderScheduleList 재호출 시 wheel 리스너가 누적되지 않아야 합니다.');
    assert(calCode.includes('requestedYears.clear()'), 'setAvailableYears 시 캐시 무효화에 맞춰 requestedYears가 초기화되어야 합니다.');
    assert(modalCode.includes("document.getElementById('modalEmbedBodyContent')") && !modalCode.includes("document.getElementById('embedBodyContent')"), 'closeModal은 modalEmbedBodyContent를 비워야 합니다.');
  });

  return runner.summary();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().then(res => {
    if (!res.isSuccess) process.exit(1);
  });
}
