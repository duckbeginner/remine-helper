// tests/performance/benchmark.test.js
// 프로덕션 모듈 직결 성능 벤치마크 및 배포 페이로드 예산(Performance Budget) 검증 스위트

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';
import { createScheduleItemHTML } from '../../remine-helper/common/modules/calendar.js';
import { getRelevantSchedulesForCache } from '../../remine-helper/common/modules/storage.js';
import { mergeYearSchedules } from '../../remine-helper/common/modules/schedule-store.js';
import { mergeSchedulesV2 } from '../../scripts/data-hub/collectors/schedule.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

export async function run() {
  const runner = new TestRunner('Performance - Production Benchmarks & Payload Budgets');
  runner.run();

  // 1. 실제 createScheduleItemHTML 1,000건 렌더링 속도 (< 150ms)
  runner.test('Benchmark 1: 프로덕션 createScheduleItemHTML 1,000건 렌더링 (< 150ms)', () => {
    const items = [];
    const baseTime = new Date('2026-09-01T00:00:00+09:00').getTime();
    for (let i = 0; i < 1000; i++) {
      items.push({
        id: `bench_sched_${i}`,
        title: `리센느 방송 출연 및 팬미팅 ${i}`,
        startTime: new Date(baseTime + i * 3600000).toISOString(),
        channel: i % 2 === 0 ? 'Mnet' : 'KBS',
        location: '상암 CJ ENM',
        starAttendees: [{ name: '원이' }, { name: '미나미' }]
      });
    }

    const t0 = performance.now();
    let htmlBuffer = '';
    for (let i = 0; i < items.length; i++) {
      htmlBuffer += createScheduleItemHTML(items[i], i);
    }
    const elapsed = performance.now() - t0;
    console.log(`     ⚡ [측정 결과] createScheduleItemHTML 1,000건: ${elapsed.toFixed(2)}ms (예산: < 150ms)`);
    assert(elapsed < 150, `1,000건 렌더링은 150ms 미만이어야 하나 ${elapsed.toFixed(2)}ms 소요됨`);
    assert(htmlBuffer.includes('리센느 방송 출연 및 팬미팅 999'));
  });

  // 2. 실제 getRelevantSchedulesForCache 550건 추출 속도 (< 30ms)
  runner.test('Benchmark 2: 프로덕션 getRelevantSchedulesForCache 550건 추출 (< 30ms)', () => {
    const mockSchedules = [];
    const now = Date.now();
    for (let i = -200; i < 350; i++) {
      mockSchedules.push({
        id: `item_${i}`,
        title: `스케줄 ${i}`,
        startTime: new Date(now + i * 86400000).toISOString()
      });
    }

    const t0 = performance.now();
    const relevant = getRelevantSchedulesForCache(mockSchedules);
    const elapsed = performance.now() - t0;
    console.log(`     ⚡ [측정 결과] getRelevantSchedulesForCache 550건: ${elapsed.toFixed(2)}ms (예산: < 30ms)`);
    assert(elapsed < 30, `마이크로 캐시 추출은 30ms 미만이어야 하나 ${elapsed.toFixed(2)}ms 소요됨`);
    assert(relevant.length > 0 && relevant.length <= 30);
  });

  // 3. 실제 mergeSchedulesV2 500건 클러스터링/병합 속도 (< 500ms)
  runner.test('Benchmark 3: 프로덕션 mergeSchedulesV2 500건 머지 연산 (< 500ms)', () => {
    const rawItems = [];
    for (let i = 0; i < 250; i++) {
      const day = String((i % 28) + 1).padStart(2, '0');
      rawItems.push({
        id: `blip_${i}`,
        source: 'blip',
        title: `뮤직뱅크 리센느 생방송 ${i}`,
        startTime: `2026-09-${day}T17:00:00+09:00`,
        channel: 'KBS2',
        starAttendees: [{ name: '원이' }]
      });
      rawItems.push({
        id: `mnet_${i}`,
        source: 'mnet',
        title: `KBS2 뮤직뱅크 ${i}`,
        startTime: `2026-09-${day}T17:00:00+09:00`,
        channel: 'KBS2'
      });
    }

    const t0 = performance.now();
    const res = mergeSchedulesV2(rawItems, {
      version: '2.0.0',
      sourceOverrides: {},
      customSchedules: [],
      deletedKeys: [],
      filterRules: { excludeKeywords: [], excludeCategoryIds: [] }
    });
    const elapsed = performance.now() - t0;
    console.log(`     ⚡ [측정 결과] mergeSchedulesV2 500건: ${elapsed.toFixed(2)}ms (예산: < 500ms)`);
    assert(elapsed < 500, `mergeSchedulesV2 500건 연산은 500ms 미만이어야 하나 ${elapsed.toFixed(2)}ms 소요됨`);
    assert(Array.isArray(res) && res.length > 0);
  });

  // 4. 실제 mergeYearSchedules 다개년 1,000건 병합 속도 (< 50ms)
  runner.test('Benchmark 4: 프로덕션 mergeYearSchedules 3개 연도 1,000건 병합 (< 50ms)', () => {
    const byYear = { 2024: [], 2025: [], 2026: [] };
    for (let i = 0; i < 1000; i++) {
      const yr = 2024 + (i % 3);
      byYear[yr].push({
        id: `yr_${yr}_${i}`,
        title: `일정 ${i}`,
        startTime: `${yr}-05-10T12:00:00+09:00`
      });
    }
    const active = byYear[2026].slice(0, 30);

    const t0 = performance.now();
    const merged = mergeYearSchedules(byYear, active);
    const elapsed = performance.now() - t0;
    console.log(`     ⚡ [측정 결과] mergeYearSchedules 1,000건: ${elapsed.toFixed(2)}ms (예산: < 50ms)`);
    assert(elapsed < 50, `mergeYearSchedules 1,000건 병합은 50ms 미만이어야 하나 ${elapsed.toFixed(2)}ms 소요됨`);
    assert.strictEqual(merged.length, 1000);
  });

  // 5. 배포 데이터 페이로드 용량 예산 준수 검증 (Spec v2.0)
  runner.test('Budget 5: core.json <= 80KB, 연도별 <= 250KB, 전환기 schedules.json <= 450KB 예산 엄격 준수', () => {
    const apiDir = path.join(ROOT_DIR, 'docs/api/v1');
    const corePath = path.join(apiDir, 'core.json');
    const schedulesPath = path.join(apiDir, 'schedules.json');

    if (fs.existsSync(corePath)) {
      const coreSizeKb = fs.statSync(corePath).size / 1024;
      console.log(`     📦 core.json 현재 용량: ${coreSizeKb.toFixed(1)}KB (상한 예산: 80KB)`);
      assert(coreSizeKb <= 80, `core.json 크기는 80KB 이하이어야 함: ${coreSizeKb.toFixed(1)}KB`);
    }

    for (const fileName of fs.readdirSync(apiDir)) {
      if (/^schedules-\d{4}\.json$/.test(fileName)) {
        const yrKb = fs.statSync(path.join(apiDir, fileName)).size / 1024;
        console.log(`     📦 ${fileName} 현재 용량: ${yrKb.toFixed(1)}KB (상한 예산: 250KB)`);
        assert(yrKb <= 250, `${fileName} 크기는 250KB 이하이어야 함: ${yrKb.toFixed(1)}KB`);
      }
    }

    if (fs.existsSync(schedulesPath)) {
      const schedSizeKb = fs.statSync(schedulesPath).size / 1024;
      console.log(`     📦 schedules.json (전환기) 현재 용량: ${schedSizeKb.toFixed(1)}KB (상한 예산: 450KB)`);
      assert(schedSizeKb <= 450, `전환기 schedules.json 크기는 450KB 이하이어야 함: ${schedSizeKb.toFixed(1)}KB`);
    }
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('benchmark.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
