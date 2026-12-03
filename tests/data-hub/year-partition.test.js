// tests/data-hub/year-partition.test.js
// Data Hub 연도별 아카이브 분할(schedules-{YYYY}.json), 다일 일정 activeItems, extField 제거 및 Gist 연도 파일 해시 검증

import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';
import {
  getKstYear,
  slimPublishedItem,
  buildActiveItems,
  partitionSchedulesByYear
} from '../../scripts/data-hub/fetch-all.js';
import {
  calculateHash,
  collectYearlyScheduleFiles
} from '../../scripts/data-hub/upload-gist.js';

export async function run() {
  const runner = new TestRunner('Data Hub - Yearly Partitioning & Spec v2.0 Slimming');
  runner.run();

  runner.test('getKstYear: UTC 연말 경계 시각(15:00:00Z)은 KST 익년 연도로 판정', () => {
    assert.strictEqual(getKstYear('2025-12-31T14:59:59.000Z'), 2025);
    assert.strictEqual(getKstYear('2025-12-31T15:00:00.000Z'), 2026);
    assert.strictEqual(getKstYear('2026-01-01T00:00:00+09:00'), 2026);
    assert.strictEqual(getKstYear('invalid-date'), null);
  });

  runner.test('slimPublishedItem: extField·isAllday:false·역전/동일 endTime 제거', () => {
    const slim1 = slimPublishedItem({
      id: 'mnet_1',
      title: '테스트',
      startTime: '2026-06-05T10:00:00Z',
      endTime: '2026-06-04T10:00:00Z', // 역전
      isAllday: false,
      channel: 'Mnet',
      extField: { key: '채널', value: 'Mnet' }
    });
    assert.strictEqual(slim1.extField, undefined);
    assert.strictEqual(slim1.isAllday, undefined);
    assert.strictEqual(slim1.endTime, undefined);

    const slim2 = slimPublishedItem({
      id: 'blip_2',
      title: '종일',
      startTime: '2026-06-05T00:00:00+09:00',
      endTime: '2026-06-05T00:00:00+09:00',
      isAllday: true
    });
    assert.strictEqual(slim2.isAllday, true);
    assert.strictEqual(slim2.endTime, undefined);
  });

  runner.test('buildActiveItems: 14일 이전 시작했더라도 endTime이 활성 범위면 포함되고 message는 제거됨', () => {
    const nowTs = Date.parse('2026-12-10T00:00:00Z');
    const items = [
      {
        id: 'mnet_ongoing',
        title: '장기 팝업스토어',
        startTime: '2026-11-10T00:00:00+09:00',
        endTime: '2026-12-15T20:00:00+09:00',
        message: '상세 안내문',
        extField: { key: '장소', value: '성수' }
      },
      {
        id: 'blip_past',
        title: '종료된 일정',
        startTime: '2026-11-01T00:00:00+09:00',
        endTime: '2026-11-03T00:00:00+09:00'
      }
    ];

    const active = buildActiveItems(items, nowTs);
    assert.strictEqual(active.length, 1);
    assert.strictEqual(active[0].id, 'mnet_ongoing');
    assert.strictEqual(active[0].message, undefined);
    assert.strictEqual(active[0].extField, undefined);
  });

  runner.test('partitionSchedulesByYear: 연도별 분할 및 연도 경계 다일 일정 양쪽 연도 포함', () => {
    const items = [
      { id: 'blip_25', title: '2025년 일정', startTime: '2025-11-01T09:00:00+09:00' },
      {
        id: 'mnet_cross',
        title: '연말~연초 전시',
        startTime: '2026-12-28T10:00:00+09:00',
        endTime: '2027-01-03T18:00:00+09:00'
      }
    ];
    const { availableYears, yearPayloads } = partitionSchedulesByYear(items, '2026-12-04T00:00:00Z', 1796342400000);
    assert.deepStrictEqual(availableYears, [2025, 2026, 2027]);
    assert.strictEqual(yearPayloads.get(2025).totalCount, 1);
    assert.strictEqual(yearPayloads.get(2026).year, 2026);
    assert.strictEqual(yearPayloads.get(2026).items[0].id, 'mnet_cross');
    assert.strictEqual(yearPayloads.get(2027).items[0].id, 'mnet_cross');
  });

  runner.test('upload-gist: availableYears 변경 해시 감지 및 schedules-{YYYY}.json 파일 목록 탐색', () => {
    const h1 = calculateHash({ schedules: { activeItems: [], availableYears: [2025, 2026] } }, 'core');
    const h2 = calculateHash({ schedules: { activeItems: [], availableYears: [2025, 2026, 2027] } }, 'core');
    assert.notStrictEqual(h1, h2, 'availableYears 변화가 core 해시에 반영되어야 합니다.');

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'remine-yr-'));
    try {
      fs.writeFileSync(path.join(tmpDir, 'schedules-2026.json'), '{}');
      fs.writeFileSync(path.join(tmpDir, 'schedules-2024.json'), '{}');
      fs.writeFileSync(path.join(tmpDir, 'schedules.json'), '{}');
      fs.writeFileSync(path.join(tmpDir, 'core.json'), '{}');
      assert.deepStrictEqual(collectYearlyScheduleFiles(tmpDir), ['schedules-2024.json', 'schedules-2026.json']);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  return runner.summary();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const res = await run();
  if (res.failed > 0) process.exit(1);
}
