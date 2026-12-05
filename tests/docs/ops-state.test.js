// tests/docs/ops-state.test.js
// docs/shared/ops-state.js 순수 ESM 단일 상태 엔진(v2.0) 단위 테스트

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';
import {
  createEmptyOverridesV2,
  isValidScheduleItem,
  normalizeOverridesV2,
  deriveSchedules,
  computeStagingSummary,
  applyEditToDraft,
  toggleClusterDeleteInDraft,
  restoreScheduleToMasterInDraft,
  unlinkPairInDraft,
  setClusterPrimaryInDraft,
  evaluateCircuitBreaker,
  mergeOverrides3Way
} from '../../docs/shared/ops-state.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const OPS_STATE_PATH = path.join(ROOT_DIR, 'docs/shared/ops-state.js');

export async function run() {
  const runner = new TestRunner('Docs - Ops v2.0 Single State Model (docs/shared/ops-state.js)');
  runner.run();

  runner.test('환경 비의존 순수성: Node 내장 모듈 및 DOM 전역 참조 0건 검증', () => {
    const rawCode = fs.readFileSync(OPS_STATE_PATH, 'utf8');
    const code = rawCode.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert(!/from\s+['"](fs|path|url|http|https|crypto|child_process)['"]/.test(code), 'Node 내장 모듈을 import 해서는 안 됩니다.');
    assert(!/\b(window|document|localStorage|sessionStorage)\b/.test(code), '브라우저 DOM 전역을 직접 참조해서는 안 됩니다.');
  });

  runner.test('normalizeOverridesV2: v1 레거시 키 무시, 비표준 키 차단, 자기참조 링크 배제', () => {
    const raw = {
      version: '2.0.0',
      deleted: ['2026-01-01_구버전'],
      modified: { mod_bad: { title: '레거시' } },
      created: [{ id: 'custom_legacy', title: '무시대상', startTime: '2026-01-01T00:00:00Z' }],
      sourceOverrides: {
        bad_prefix_1: { title: '차단' },
        custom_wrong_bucket: { title: '차단' },
        mnet_1: { title: '수정됨', linkedScheduleIds: ['mnet_1', 'blip_1', 'bad_key'] },
        blip_2: { isDeleted: true, linkedScheduleIds: ['blip_2', 'mnet_1'] }
      },
      customSchedules: {
        custom_261201_abc: {
          id: 'custom_261201_abc',
          title: '커스텀 행사',
          startTime: '2026-12-01T12:00:00+09:00',
          linkedScheduleIds: ['custom_261201_abc', 'mnet_1']
        }
      }
    };

    const norm = normalizeOverridesV2(raw);
    assert.strictEqual(norm.deleted, undefined);
    assert.strictEqual(norm.modified, undefined);
    assert.strictEqual(norm.sourceOverrides.bad_prefix_1, undefined);
    assert.strictEqual(norm.sourceOverrides.custom_wrong_bucket, undefined);
    assert.deepStrictEqual(norm.sourceOverrides.mnet_1.linkedScheduleIds, ['blip_1']);
    assert.deepStrictEqual(norm.sourceOverrides.blip_2.linkedScheduleIds, ['mnet_1']);
    assert.deepStrictEqual(norm.customSchedules.custom_261201_abc.linkedScheduleIds, ['mnet_1']);
    assert.strictEqual(isValidScheduleItem({ id: 'a', title: 'b', startTime: 'invalid' }), false);
  });

  runner.test('deriveSchedules: masterItems 비변이, linkedScheduleIds 직접 대체(언링크 보존), ID 불변', () => {
    const master = [
      {
        id: 'mnet_1',
        source: 'mnet',
        title: '원본',
        startTime: '2026-12-05T18:00:00+09:00',
        linkedScheduleIds: ['blip_1', 'blip_2'],
        starAttendees: [{ name: '원이' }]
      }
    ];
    const draft = normalizeOverridesV2({
      sourceOverrides: {
        mnet_1: { title: '수정본', linkedScheduleIds: ['blip_1'], starAttendees: [] }
      },
      customSchedules: {
        custom_261206_x: {
          id: 'custom_261206_x',
          title: '신규',
          startTime: '2026-12-06T10:00:00+09:00'
        }
      }
    });

    const derived = deriveSchedules(master, draft);
    assert.strictEqual(master[0].title, '원본', 'masterItems 원본이 변이되면 안 됩니다.');
    assert.strictEqual(master[0].linkedScheduleIds.length, 2);

    const modItem = derived.find(d => d.id === 'mnet_1');
    assert.strictEqual(modItem.source, 'mnet');
    assert.strictEqual(modItem.title, '수정본');
    assert.deepStrictEqual(modItem.linkedScheduleIds, ['blip_1'], '언링크된 blip_2가 강제 합집합으로 부활하면 안 됩니다.');
    assert.deepStrictEqual(modItem.starAttendees, []);
    assert.strictEqual(derived.some(d => d.id === 'custom_261206_x' && d._isCustom), true);
  });

  runner.test('applyEditToDraft & restoreScheduleToMasterInDraft: 다일 endTime 보존, 역전 차단, 원본 복원', () => {
    const master = [
      { id: 'blip_1150630', source: 'blip', title: '포토이즘', startTime: '2026-11-27T00:00:00+09:00' }
    ];
    const base = createEmptyOverridesV2();

    assert.throws(() => {
      applyEditToDraft(master, base, {
        ...master[0],
        endTime: '2026-11-26T23:59:00+09:00'
      });
    }, /빠를 수 없습니다/);

    const draft1 = applyEditToDraft(master, base, {
      ...master[0],
      endTime: '2026-12-26T23:59:00+09:00'
    });
    assert.strictEqual(draft1.sourceOverrides.blip_1150630.endTime, '2026-12-26T23:59:00+09:00');
    assert.strictEqual(computeStagingSummary(base, draft1).modifiedIds.length, 1);

    const restored = restoreScheduleToMasterInDraft(draft1, 'blip_1150630');
    assert.strictEqual(restored.sourceOverrides.blip_1150630, undefined);
    assert.strictEqual(computeStagingSummary(draft1, restored).restoredIds[0], 'blip_1150630');
  });

  runner.test('toggleClusterDeleteInDraft & unlinkPairInDraft & setClusterPrimaryInDraft: 묶음 일괄 숨김 및 custom_ 격리', () => {
    const master = [
      { id: 'mnet_1', source: 'mnet', title: '공식 Mnet', startTime: '2026-12-05T15:00:00+09:00', linkedScheduleIds: ['blip_1'] },
      { id: 'blip_1', source: 'blip', title: '공식 Blip', startTime: '2026-12-05T15:00:00+09:00', linkedScheduleIds: ['mnet_1'] }
    ];
    let draft = normalizeOverridesV2({
      customSchedules: {
        custom_1: { id: 'custom_1', title: '커스텀 일정', startTime: '2026-12-05T15:00:00+09:00', linkedScheduleIds: ['mnet_1'] }
      }
    });

    const cluster = deriveSchedules(master, draft);
    draft = toggleClusterDeleteInDraft(master, draft, 'mnet_1', cluster);
    assert.strictEqual(draft.sourceOverrides.mnet_1.isDeleted, true);
    assert.strictEqual(draft.sourceOverrides.blip_1.isDeleted, true);
    assert.strictEqual(draft.customSchedules.custom_1.isDeleted, true);
    assert.strictEqual(draft.sourceOverrides.custom_1, undefined, 'custom_ 일정은 sourceOverrides로 유입되면 안 됩니다.');
    assert.strictEqual(draft.sourceOverrides['공식 Mnet'], undefined, 'title 가상키가 생성되면 안 됩니다.');

    // 일괄 복구
    draft = toggleClusterDeleteInDraft(master, draft, 'mnet_1', deriveSchedules(master, draft));
    assert.strictEqual(draft.sourceOverrides.mnet_1, undefined);
    assert.strictEqual(draft.sourceOverrides.blip_1, undefined);
    assert.strictEqual(draft.customSchedules.custom_1.isDeleted, false);

    // 언링크 & 대표 지정
    const unlinked = unlinkPairInDraft(master, draft, 'mnet_1', 'blip_1');
    assert.deepStrictEqual(unlinked.sourceOverrides.mnet_1.linkedScheduleIds, []);
    assert.deepStrictEqual(unlinked.sourceOverrides.blip_1.linkedScheduleIds, []);

    const primDraft = setClusterPrimaryInDraft(master, draft, 'blip_1', deriveSchedules(master, draft).filter(x => !x._isCustom));
    assert.strictEqual(primDraft.sourceOverrides.blip_1.isPrimary, true);
  });

  runner.test('mergeOverrides3Way & evaluateCircuitBreaker: 무충돌 3-Way 병합, 충돌 감지, 급감 차단', () => {
    const base = normalizeOverridesV2({
      sourceOverrides: { mnet_1: { title: '기준 제목' } }
    });
    const draft = normalizeOverridesV2({
      sourceOverrides: { mnet_1: { title: '기준 제목' }, blip_2: { isDeleted: true } }
    });
    const remote = normalizeOverridesV2({
      sourceOverrides: { mnet_1: { title: '기준 제목' }, yt_3: { location: '원격 추가' } }
    });

    const { mergedOverrides, conflicts } = mergeOverrides3Way(base, draft, remote, []);
    assert.strictEqual(conflicts.length, 0);
    assert.strictEqual(mergedOverrides.sourceOverrides.blip_2.isDeleted, true);
    assert.strictEqual(mergedOverrides.sourceOverrides.yt_3.location, '원격 추가');

    // 동시 수정 충돌 감지
    const conflictDraft = normalizeOverridesV2({ sourceOverrides: { mnet_1: { title: '로컬 수정' } } });
    const conflictRemote = normalizeOverridesV2({ sourceOverrides: { mnet_1: { title: '원격 수정' } } });
    const res2 = mergeOverrides3Way(base, conflictDraft, conflictRemote, []);
    assert.deepStrictEqual(res2.conflicts, ['mnet_1']);

    // Fail-Closed 서킷 브레이커 전 구간 검증: 15건 -> 3건 급감 차단
    const bigRemote = normalizeOverridesV2({
      sourceOverrides: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`mnet_${i}`, { title: `T${i}` }]))
    });
    assert.throws(() => {
      evaluateCircuitBreaker(bigRemote, base, { mnet_0: { title: 'T0' } }, {});
    }, /안전 차단기/);

    // 100+ 소스 30% 이상 급감 차단
    const hundredRemote = normalizeOverridesV2({
      sourceOverrides: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`mnet_${i}`, { title: `T${i}` }]))
    });
    assert.throws(() => {
      evaluateCircuitBreaker(
        hundredRemote,
        base,
        Object.fromEntries(Array.from({ length: 60 }, (_, i) => [`mnet_${i}`, { title: `T${i}` }])),
        {}
      );
    }, /안전 차단기/);

    // 10+ 커스텀 50% 이상 급감 차단
    const customRemote = normalizeOverridesV2({
      customSchedules: Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`custom_${i}`, { id: `custom_${i}`, title: `C${i}`, startTime: '2026-12-01T10:00:00+09:00' }]))
    });
    assert.throws(() => {
      evaluateCircuitBreaker(
        customRemote,
        base,
        {},
        Object.fromEntries(Array.from({ length: 4 }, (_, i) => [`custom_${i}`, { id: `custom_${i}` }]))
      );
    }, /커스텀 일정/);

    // 10~29 링크 급감 차단 (12 -> 4) & 30+ 링크 급감 차단 (30 -> 15) & 정상 범위 통과 (15 -> 12)
    const linkRemote12 = normalizeOverridesV2({
      sourceOverrides: Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`mnet_${i}`, { linkedScheduleIds: [`blip_${i}`] }]))
    });
    assert.throws(() => {
      evaluateCircuitBreaker(
        linkRemote12,
        base,
        Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`mnet_${i}`, i < 4 ? { linkedScheduleIds: [`blip_${i}`] } : { title: 'x' }])),
        {}
      );
    }, /연결 일정/);

    const linkRemote30 = normalizeOverridesV2({
      sourceOverrides: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`mnet_${i}`, { linkedScheduleIds: [`blip_${i}`] }]))
    });
    assert.throws(() => {
      evaluateCircuitBreaker(
        linkRemote30,
        base,
        Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`mnet_${i}`, i < 15 ? { linkedScheduleIds: [`blip_${i}`] } : { title: 'x' }])),
        {}
      );
    }, /연결 일정/);

    assert.strictEqual(
      evaluateCircuitBreaker(
        bigRemote,
        base,
        Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`mnet_${i}`, { title: `T${i}` }])),
        {}
      ),
      true
    );

    // pipelineConfig & filterRules 3-Way 병합 + custom_ 삭제 격리
    const baseCfg = normalizeOverridesV2({
      pipelineConfig: { mode: 'auto', approvedScheduleIds: ['mnet_1'] },
      customSchedules: { custom_del: { id: 'custom_del', title: '삭제대상', startTime: '2026-12-01T10:00:00+09:00' } }
    });
    const draftCfg = normalizeOverridesV2({
      pipelineConfig: { mode: 'review', approvedScheduleIds: ['mnet_1', 'mnet_2'] },
      customSchedules: { custom_del: { id: 'custom_del', title: '삭제대상', startTime: '2026-12-01T10:00:00+09:00', isDeleted: true } },
      filterRules: { enabled: true, excludeKeywords: ['직캠'], excludeShorts: true, excludeTypes: [], excludeChannels: [] }
    });
    const remoteCfg = normalizeOverridesV2({
      pipelineConfig: { mode: 'auto', approvedScheduleIds: ['mnet_1', 'mnet_3'] }
    });
    const mergedCfg = mergeOverrides3Way(baseCfg, draftCfg, remoteCfg, []);
    assert.strictEqual(mergedCfg.mergedOverrides.pipelineConfig.mode, 'review');
    assert(mergedCfg.mergedOverrides.pipelineConfig.approvedScheduleIds.includes('mnet_2'));
    assert(mergedCfg.mergedOverrides.pipelineConfig.approvedScheduleIds.includes('mnet_3'));
    assert.strictEqual(mergedCfg.mergedOverrides.customSchedules.custom_del.isDeleted, true);
    assert.strictEqual(mergedCfg.mergedOverrides.sourceOverrides.custom_del, undefined);
    assert.deepStrictEqual(mergedCfg.mergedOverrides.filterRules.excludeKeywords, ['직캠']);
  });

  return runner.summary();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const res = await run();
  if (res.failed > 0) process.exit(1);
}
