// tests/data-hub/sync-tools.test.js
// Data Hub v2.0 오버라이드 병합(customSchedules / sourceOverrides) 및 extField 배제 단위 테스트

import { TestRunner, assert } from '../test-helper.js';
import { mergeSchedulesV2, slimScheduleItem } from '../../scripts/data-hub/collectors/schedule.js';

export async function run() {
  const runner = new TestRunner('Data Hub - v2.0 Overrides Merge & Slimming');
  runner.run();

  runner.test('mergeSchedulesV2: v2.0 sourceOverrides(수정/삭제) 및 customSchedules 직접 병합 검증', () => {
    const rawItems = [
      {
        id: 'blip_100',
        title: '원본 방송',
        startTime: '2026-09-15T18:00:00+09:00',
        source: 'blip',
        channel: 'KBS2'
      },
      {
        id: 'mnet_200',
        title: '삭제 대상 일정',
        startTime: '2026-09-16T18:00:00+09:00',
        source: 'mnet'
      }
    ];

    const overridesV2 = {
      version: '2.0.0',
      customSchedules: {
        custom_260920_abc123: {
          id: 'custom_260920_abc123',
          title: '신규 팬사인회',
          startTime: '2026-09-20T14:00:00+09:00',
          location: '상암 에스플렉스'
        }
      },
      sourceOverrides: {
        blip_100: { title: '수정된 방송', location: '여의도 KBS' },
        mnet_200: { isDeleted: true }
      }
    };

    const merged = mergeSchedulesV2(rawItems, overridesV2);
    assert.strictEqual(merged.length, 2, '삭제 1건 제외 후 수정 1건 + 커스텀 1건 = 2건이어야 함');

    const modItem = merged.find(it => it.id === 'blip_100');
    const customItem = merged.find(it => it.id === 'custom_260920_abc123');
    assert(modItem && modItem.title === '수정된 방송' && modItem.location === '여의도 KBS');
    assert(customItem && customItem.title === '신규 팬사인회' && customItem.location === '상암 에스플렉스');
    assert.strictEqual(merged.some(it => it.id === 'mnet_200'), false, 'isDeleted 일정은 activeItems에서 제외되어야 함');
  });

  runner.test('slimScheduleItem: extField 미생성 및 기본값 isAllday:false 생략 검증', () => {
    const slimmed = slimScheduleItem({
      id: 'blip_300',
      title: '뮤직뱅크',
      startTime: '2026-09-18T17:00:00+09:00',
      isAllday: false,
      source: 'blip',
      channel: 'KBS2',
      extField: { key: '채널', value: 'KBS2' }
    });

    assert.strictEqual(slimmed.extField, undefined, '배포용 슬림 객체에는 extField가 없어야 합니다.');
    assert.strictEqual(slimmed.isAllday, undefined, 'isAllday: false 기본값은 생략되어야 합니다.');
    assert.strictEqual(slimmed.channel, 'KBS2');
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('sync-tools.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
