// tests/shared/schedule-core.test.js
// docs/shared/schedule-core.js 순수 ESM 코어 모듈의 단위 테스트 및 실제 마스터 데이터 정합성 검증

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';
const assertEqual = assert.strictEqual;
const assertDeepEqual = assert.deepStrictEqual;
import {
  CANONICAL_ID_PREFIX_REGEX,
  normalizeCanonicalId,
  normalizeLinkedScheduleIds,
  extractGistFileContent,
  computePureDiff,
  preserveDeletedLinkedScheduleIds,
  buildScheduleClusterTransitive,
  determineClusterPrimary,
  synthesizeCluster
} from '../../docs/shared/schedule-core.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const CORE_PATH = path.join(ROOT_DIR, 'docs/shared/schedule-core.js');
const MASTER_PATH = path.join(ROOT_DIR, 'docs/api/v1/master-schedules.json');
const OVERRIDES_PATH = path.join(ROOT_DIR, '.cache/schedule-overrides.json');

export async function run() {
  const runner = new TestRunner('Shared Domain Core (docs/shared/schedule-core.js)');
  runner.run();

  runner.test('환경 비의존 순수성: Node 내장 모듈 및 DOM 전역 참조 0건 검증', () => {
    const rawCode = fs.readFileSync(CORE_PATH, 'utf8');
    const code = rawCode.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    assert(!/from\s+['"](fs|path|url|http|https|crypto|child_process)['"]/.test(code), 'Node 내장 모듈을 import 해서는 안 됩니다.');
    assert(!/\b(window|document|localStorage|sessionStorage)\b/.test(code), '브라우저 DOM 전역을 직접 참조해서는 안 됩니다.');
  });

  runner.test('normalizeCanonicalId & normalizeLinkedScheduleIds: 허용 접두사·중복 제거·자기참조 배제', () => {
    assertEqual(CANONICAL_ID_PREFIX_REGEX.test('mnet_123'), true);
    assertEqual(normalizeCanonicalId('  yt_abc  '), 'yt_abc');
    assertEqual(normalizeCanonicalId('invalid_999'), '');
    assertEqual(normalizeCanonicalId(null), '');

    const linked = normalizeLinkedScheduleIds(
      ['blip_1', 'blip_1', ' custom_2 ', 'bad_3', 'mnet_self', 'yt_4'],
      'mnet_self'
    );
    assertDeepEqual(linked, ['blip_1', 'custom_2', 'yt_4']);
  });

  await runner.testAsync('extractGistFileContent: truncated:true 및 파싱 실패 시 raw_url 폴백 검증', async () => {
    const inlineObj = { truncated: false, content: '{"version":2,"sourceOverrides":{"mnet_1":{"title":"A"}}}' };
    const res1 = await extractGistFileContent(inlineObj, async () => {
      throw new Error('should not fetch');
    });
    assertEqual(res1.sourceOverrides.mnet_1.title, 'A');

    let fetchedUrl = '';
    const truncObj = {
      truncated: true,
      content: '{"version":2',
      raw_url: 'https://gist.githubusercontent.com/raw/test.json'
    };
    const res2 = await extractGistFileContent(truncObj, async (url) => {
      fetchedUrl = url;
      return { ok: true, json: async () => ({ version: 2, fromRaw: true }) };
    });
    assertEqual(res2.fromRaw, true);
    assert(fetchedUrl.startsWith('https://gist.githubusercontent.com/raw/test.json?t='), 'raw_url에 캐시 버스팅 쿼리가 붙어야 합니다.');

    const fallbackObj = { truncated: true, content: '{"recovered":true}', raw_url: 'https://example.com/fail.json' };
    const res3 = await extractGistFileContent(fallbackObj, async () => ({ ok: false }));
    assertEqual(res3.recovered, true);
  });

  runner.test('computePureDiff: diff 최소화, 종료일 단축 보존, 역전 종료일 차단, 링크 보존 검증', () => {
    const base = {
      id: 'mnet_100',
      title: '뮤직뱅크',
      startTime: '2026-06-01 17:00:00',
      endTime: '2026-06-03 18:00:00',
      isAllday: false,
      starAttendees: [{ name: '유나' }]
    };

    assertEqual(computePureDiff(base, { ...base }), null, '변경점이 없으면 null을 반환해야 합니다.');
    assertDeepEqual(computePureDiff(base, { ...base, isDeleted: true }), { isDeleted: true });

    // 다일 일정의 종료일을 시작일과 같도록 단축하면 diff에 반드시 보존되어야 함
    const shortened = computePureDiff(base, { ...base, endTime: '2026-06-01 17:00:00' });
    assert(shortened && shortened.endTime === '2026-06-01 17:00:00', '다일 일정의 종료일 단축이 diff에 반영되어야 합니다.');

    // 시작일과 동일한 종료일은 base에 endTime이 없었을 때 diff에 노이즈로 포함되지 않음
    const singleBase = { id: 'mnet_101', title: '단일', startTime: '2026-06-01 17:00:00' };
    assertEqual(computePureDiff(singleBase, { ...singleBase, endTime: '2026-06-01 17:00:00' }), null);

    // 역전된 endTime (< startTime)은 diff에 기록되지 않아야 함
    const inverted = computePureDiff(singleBase, { ...singleBase, endTime: '2026-05-31 23:59:59' });
    assertEqual(inverted, null, 'startTime보다 앞선 endTime은 차단되어야 합니다.');

    // 링크 안전망: editLinked.length > 0 이면 항상 보존
    const withLink = computePureDiff(singleBase, { ...singleBase, linkedScheduleIds: ['blip_1'] });
    assertDeepEqual(withLink, { linkedScheduleIds: ['blip_1'] });
  });

  runner.test('preserveDeletedLinkedScheduleIds: 삭제 일정 링크 대칭·오프라인 복구·명시 해제 반영', () => {
    const src = {
      blip_del: { isDeleted: true },
      mnet_host: { linkedScheduleIds: ['blip_del'] },
      yt_unlinked: { linkedScheduleIds: [] }
    };
    const remote = {
      sourceOverrides: {
        blip_del: { isDeleted: true, linkedScheduleIds: ['yt_unlinked', 'custom_offline'] }
      }
    };
    const out = preserveDeletedLinkedScheduleIds(
      src,
      {},
      remote,
      { blip_del: ['mnet_pre'] },
      { mnet_live_removed: [] }
    );
    assertDeepEqual(out.blip_del.linkedScheduleIds, ['custom_offline', 'mnet_host', 'mnet_pre']);
  });

  runner.test('determineClusterPrimary: 명세 v2.0 (isPrimary > custom > mnet > youtube > blip > timed > ID)', () => {
    const blip = { id: 'blip_1', source: 'blip', title: '블립', isAllday: false, channel: 'KBS', location: '서울' };
    const youtube = { id: 'yt_1', source: 'youtube', title: '유튜브', isAllday: false };
    const mnet = { id: 'mnet_1', source: 'mnet', title: '엠넷', isAllday: true };
    const custom = { id: 'custom_1', source: 'custom', _isCustom: true, title: '커스텀' };

    // 1) custom > mnet > youtube > blip (세부 메타데이터나 _isModified 유무와 무관)
    assertEqual(determineClusterPrimary([blip, youtube, mnet, custom]).id, 'custom_1');
    assertEqual(determineClusterPrimary([blip, youtube, { ...mnet, _isModified: false }]).id, 'mnet_1');
    assertEqual(determineClusterPrimary([blip, youtube]).id, 'yt_1');
    assertEqual(determineClusterPrimary([{ ...blip, _isModified: true }, mnet]).id, 'mnet_1');

    // 2) isPrimary: true 최우선
    assertEqual(determineClusterPrimary([{ ...blip, isPrimary: true }, custom, mnet]).id, 'blip_1');

    // 3) 동일 출처 내 시간 구체성(timed > isAllday) 및 ID localeCompare
    const mnetTimed = { id: 'mnet_z', source: 'mnet', isAllday: false };
    const mnetAllDay = { id: 'mnet_a', source: 'mnet', isAllday: true };
    assertEqual(determineClusterPrimary([mnetAllDay, mnetTimed]).id, 'mnet_z');
    assertEqual(determineClusterPrimary([
      { id: 'mnet_b', source: 'mnet', isAllday: false },
      { id: 'mnet_a', source: 'mnet', isAllday: false }
    ]).id, 'mnet_a');
  });

  runner.test('buildScheduleClusterTransitive & synthesizeCluster: N-hop 클러스터링 및 필드 합성', () => {
    const a = {
      id: 'mnet_1',
      source: 'mnet',
      title: '쇼케이스',
      startTime: '2026-06-10 18:00:00',
      endTime: '2026-06-09 18:00:00', // 역전 테스트
      linkedScheduleIds: ['yt_1'],
      starAttendees: [{ name: '유나' }]
    };
    const b = {
      id: 'yt_1',
      source: 'youtube',
      title: '아주 긴 유튜브 쇼케이스 제목 전체 버전',
      channel: 'YouTube',
      mediaIds: ['media_yt_1'],
      linkedScheduleIds: ['blip_1']
    };
    const c = {
      id: 'blip_1',
      source: 'blip',
      title: '블립 제목',
      location: 'KSPO DOME',
      starAttendees: [{ name: '유나' }, { name: '설윤' }],
      extField: { value: 'legacy' }
    };

    const cluster = buildScheduleClusterTransitive(a, [a, b, c]);
    assertEqual(cluster.length, 3, '2-hop 전이적 클러스터는 3개 일정을 모두 수집해야 합니다.');

    const syn = synthesizeCluster(cluster);
    assertEqual(syn.id, 'mnet_1', '대표는 mnet_1 이어야 합니다.');
    assertEqual(syn.title, '쇼케이스', '대표 일정의 title이 우선 유지되어야 합니다.');
    assertEqual(syn.channel, 'YouTube');
    assertEqual(syn.location, 'KSPO DOME');
    assertDeepEqual(syn.mediaIds, ['media_yt_1']);
    assertEqual(syn.starAttendees.length, 2);
    assertEqual(syn.endTime, undefined, '역전된 endTime은 합성 결과에서 제거되어야 합니다.');
    assertDeepEqual(syn.linkedScheduleIds, ['yt_1', 'blip_1']);
    assertEqual(syn.extField, undefined, '기본 옵션에서는 extField를 전파하지 않아야 합니다.');

    const synLegacy = synthesizeCluster(cluster, { preserveLegacyExtField: true });
    assertDeepEqual(synLegacy.extField, { value: 'legacy' });
  });

  runner.test('실데이터 정합성 검증: master-schedules.json 클러스터링 및 합성 불변식 확인', () => {
    if (!fs.existsSync(MASTER_PATH)) {
      console.log('    ℹ️ master-schedules.json 없음 - 실데이터 검증 건너뜀');
      return;
    }
    const masterData = JSON.parse(fs.readFileSync(MASTER_PATH, 'utf8'));
    const items = Array.isArray(masterData.items) ? masterData.items : [];
    assert(items.length > 0, 'master-schedules.json 에 1건 이상의 일정이 있어야 합니다.');

    let deletedIds = new Set();
    if (fs.existsSync(OVERRIDES_PATH)) {
      const ov = JSON.parse(fs.readFileSync(OVERRIDES_PATH, 'utf8'));
      const srcOv = ov.sourceOverrides || {};
      for (const [id, patch] of Object.entries(srcOv)) {
        if (patch && patch.isDeleted) deletedIds.add(id);
      }
    }

    const activeItems = items.filter(it => it && !it.isDeleted && !deletedIds.has(it.id));
    const visited = new Set();
    let clusterCount = 0;

    for (const item of activeItems) {
      if (visited.has(item.id)) continue;
      const cluster = buildScheduleClusterTransitive(item, activeItems);
      cluster.forEach(c => visited.add(c.id));
      const syn = synthesizeCluster(cluster, { preserveLegacyExtField: true });
      assert(syn && syn.id, '합성된 클러스터에는 반드시 id가 존재해야 합니다.');
      assert(!(syn.linkedScheduleIds || []).includes(syn.id), `${syn.id}: 자기 자신 ID가 linkedScheduleIds에 포함되면 안 됩니다.`);
      if (syn.startTime && syn.endTime) {
        const sMs = Date.parse(syn.startTime);
        const eMs = Date.parse(syn.endTime);
        assert(Number.isNaN(sMs) || Number.isNaN(eMs) || eMs >= sMs, `${syn.id}: endTime < startTime 위반`);
      }
      clusterCount++;
    }
    assert(clusterCount > 0, '실데이터 클러스터링 결과가 1건 이상이어야 합니다.');
  });

  return runner.summary();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const res = await run();
  if (res.failed > 0) process.exit(1);
}
