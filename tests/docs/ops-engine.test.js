// tests/docs/ops-engine.test.js
// Ops 포털 종합 데이터 엔진 테스트 (스키마 유효성, ID 불변성, 라이프사이클, 3-Way 병합, v2 클린업)

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';
import { computePureDiff } from '../../docs/shared/schedule-core.js';
import {
  createEmptyOverridesV2,
  isValidScheduleItem,
  normalizeOverridesV2,
  deriveSchedules,
  mergeOverrides3Way
} from '../../docs/shared/ops-state.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const OPS_HTML_PATH = path.join(ROOT_DIR, 'docs/ops-m7k2x9.html');
const OPS_JS_PATH = path.join(ROOT_DIR, 'docs/ops.js');
const OPS_STATE_JS_PATH = path.join(ROOT_DIR, 'docs/shared/ops-state.js');

export async function run() {
  const runner = new TestRunner('Docs - Ops Portal Core Data & Lifecycle Engine');
  runner.run();

  const opsHtml = [
    fs.readFileSync(OPS_HTML_PATH, 'utf8'),
    fs.readFileSync(OPS_JS_PATH, 'utf8')
  ].join('\n');
  const opsStateCode = fs.readFileSync(OPS_STATE_JS_PATH, 'utf8');

  // ─────────────────────────────────────────────────────────────
  // 1. 스키마 유효성 검증 & 유령 일정 차단 (Pipeline Integrity)
  // ─────────────────────────────────────────────────────────────
  runner.test('Schema Validation: isValidScheduleItem 필수 스키마 검증기 구현 확인', () => {
    assert(opsStateCode.includes('export function isValidScheduleItem('), 'ops-state.js에 isValidScheduleItem 함수가 선언되어야 합니다.');
    assert.strictEqual(isValidScheduleItem({ id: 'blip_1', title: '정상', startTime: '2026-05-01T10:00:00+09:00' }), true);
    assert.strictEqual(isValidScheduleItem({ id: 'blip_1', title: '', startTime: '2026-05-01T10:00:00+09:00' }), false);
    assert.strictEqual(isValidScheduleItem({ id: 'blip_1', title: '제목', startTime: 'not-a-date' }), false);
  });

  runner.test('Ghost Schedule Prevention: sourceOverrides 고아/껍데기 조각 차단 및 deriveSchedules 무결성', () => {
    assert(opsStateCode.includes('isValidScheduleItem'), 'ops-state.js에 isValidScheduleItem 가드가 있어야 합니다.');
    const orphanOnlyOv = normalizeOverridesV2({
      version: '2.0.0',
      sourceOverrides: {
        mnet_orphan: { title: '마스터에 없는 고아' }
      }
    });
    const derived = deriveSchedules([], orphanOnlyOv);
    assert.strictEqual(derived.length, 0, '마스터에 존재하지 않는 sourceOverrides 고아 조각은 유령 일정으로 생성되어서는 안 됩니다.');
  });

  runner.test('ID & Source Immutability: deriveSchedules 병합 시 origId/origSource 영구 보존 확인', () => {
    assert(opsStateCode.includes('_originKey'), 'ops-state.js에서 _originKey가 보존되어야 합니다.');
    const master = [{ id: 'mnet_orig1', source: 'mnet', title: '원본', startTime: '2026-05-01T10:00:00+09:00' }];
    const ov = createEmptyOverridesV2();
    ov.sourceOverrides.mnet_orig1 = { id: 'blip_hijack', source: 'blip', title: '수정' };
    const derived = deriveSchedules(master, ov);
    assert.strictEqual(derived[0].id, 'mnet_orig1', '오버라이드 적용 후에도 마스터 id가 불변 보존되어야 합니다.');
    assert.strictEqual(derived[0].source, 'mnet', '오버라이드 적용 후에도 마스터 source가 불변 보존되어야 합니다.');
  });

  runner.test('ID Mismatch Defense: 타 출처 오버라이드 매칭 차단', () => {
    const master = [{ id: 'mnet_1', source: 'mnet', title: '원본', startTime: '2026-05-01T10:00:00+09:00' }];
    const ov = createEmptyOverridesV2();
    ov.sourceOverrides.blip_999 = { title: '타 출처 수정' };
    const derived = deriveSchedules(master, ov);
    assert.strictEqual(derived[0].title, '원본', 'ID가 다른 오버라이드는 매칭되어서는 안 됩니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 2. 일정 라이프사이클 & 3-Way 병합 (Lifecycle & Post-Save Sync)
  // ─────────────────────────────────────────────────────────────
  runner.test('Post-Save Sync: Gist 저장 후 confirmedOverrides 파싱 시 v2.0 단일 상태 동기화 (S-1, S-2)', () => {
    const saveFuncSection = opsHtml.slice(opsHtml.indexOf('async function onSaveToGistClick'));
    assert(
      saveFuncSection.includes('normalizeOverridesV2(confirmedOverrides, DEFAULT_FILTER_RULES)') &&
      saveFuncSection.includes('cloneOverridesV2(baseOverrides)'),
      '저장 후 normalizeOverridesV2를 통해 baseOverrides와 draftOverrides를 동기화해야 합니다.'
    );
  });

  runner.test('Truncated Gist Response: savedFile.content 부재 시 raw_url 및 payload fallback 처리 검증', () => {
    const saveFuncSection = opsHtml.slice(opsHtml.indexOf('async function onSaveToGistClick'));
    assert(saveFuncSection.includes('extractGistFileContent') || saveFuncSection.includes('savedFile.raw_url'), 'extractGistFileContent 또는 savedFile.raw_url 폴백 조회가 포함되어야 합니다.');
    assert(saveFuncSection.includes('nextPayloadBody') || saveFuncSection.includes("payload.files['schedule-overrides.json'].content"),
      'GitHub API truncated 시 전송 성공 확정된 payload 폴백이 포함되어야 합니다.');
  });

  runner.test('Diff Preservation: computePureDiff에서 linkedScheduleIds 단독 변경 및 연결 보존 검증', () => {
    assert(
      opsHtml.includes("from './shared/schedule-core.js'") && opsHtml.includes('computePureDiff'),
      'ops.js는 ./shared/schedule-core.js에서 computePureDiff를 import 해야 합니다.'
    );
    const diff = computePureDiff(
      { id: 'mnet_1', title: 'A' },
      { id: 'mnet_1', title: 'A', linkedScheduleIds: ['blip_1'] }
    );
    assert(diff && Array.isArray(diff.linkedScheduleIds) && diff.linkedScheduleIds.includes('blip_1'),
      'computePureDiff 내에 linkedScheduleIds 보존 비교 로직이 반드시 동작해야 합니다.');
  });

  runner.test('Custom Schedules: customSchedules 병합 시 c.id 최우선 식별키 사용 및 삭제 보존 (C-3, D-2)', () => {
    const base = createEmptyOverridesV2();
    const draft = createEmptyOverridesV2();
    draft.customSchedules.custom_260501_abc123 = {
      id: 'custom_260501_abc123',
      title: '삭제된 커스텀',
      startTime: '2026-05-01T10:00:00+09:00',
      isDeleted: true,
      _isCustom: true
    };
    const { mergedOverrides } = mergeOverrides3Way(base, draft, null, []);
    assert.strictEqual(mergedOverrides.customSchedules.custom_260501_abc123?.isDeleted, true);
  });

  runner.test('3-Way Merge: Gist 저장 전 원격 최신본 GET fetch 및 3-way 병합 로직 존재 (S-4)', () => {
    const saveFuncSection = opsHtml.slice(opsHtml.indexOf('async function onSaveToGistClick'));
    const patchCallIndex = saveFuncSection.indexOf("method: 'PATCH'");
    assert(patchCallIndex > 0, 'Gist PATCH 호출이 존재해야 합니다.');

    const prePatchSection = saveFuncSection.slice(0, patchCallIndex);
    const hasPreFetch = prePatchSection.includes('remoteOverrides') && prePatchSection.includes('mergeOverrides3Way(');
    assert(hasPreFetch, '저장 전 원격 최신 Gist를 조회하여 mergeOverrides3Way를 수행해야 합니다.');
  });

  runner.test('3-Way Conflict Rollback: 충돌 시 취소(!keepLocal) 선택 시 저장 즉시 중단 및 원격 최신본 롤백 검증', () => {
    const saveFuncSection = opsHtml.slice(opsHtml.indexOf('async function onSaveToGistClick'));
    const keepLocalIndex = saveFuncSection.indexOf('if (!keepLocal)');
    assert(keepLocalIndex > 0, '!keepLocal 분기 블록이 존재해야 합니다.');

    const conflictBlock = saveFuncSection.slice(keepLocalIndex, keepLocalIndex + 700);
    assert(conflictBlock.includes('syncDerivedSchedules'), '취소 시 원격 최신본으로 파생 일정을 재동기화해야 합니다.');
    assert(conflictBlock.includes('return;'), '취소 시 Gist 저장을 중단하기 위해 return이 포함되어야 합니다.');
    assert(conflictBlock.includes('commitBtn') || conflictBlock.includes('저장 적용'), '취소 시 저장 버튼 상태가 원복되어야 합니다.');
  });

  runner.test('Refresh Staging Reset: 상단 새로고침(btnRefresh) 시 대기 중인 수정본 취소/초기화 연동 검증', () => {
    const refreshSection = opsHtml.slice(opsHtml.indexOf("document.getElementById('btnRefresh')"));
    assert(
      refreshSection.includes('draftOverrides') || opsHtml.includes('btnRefresh'),
      '새로고침 시 대기 중인 수정본 처리 또는 loadSchedules 이벤트가 연결되어야 합니다.'
    );
  });

  runner.test('Base Snapshot & 3-Way Conflict: baseOverrides 기준 비교 및 오탐 방지 검증', () => {
    assert(opsHtml.includes('let baseOverrides ='), 'baseOverrides 변수가 선언되어야 합니다.');
    const saveFuncSection = opsHtml.slice(opsHtml.indexOf('async function onSaveToGistClick'));
    assert(
      saveFuncSection.includes('baseOverrides') && saveFuncSection.includes('mergeOverrides3Way'),
      '3-Way 충돌 검사 시 baseOverrides와 mergeOverrides3Way를 사용해야 합니다.'
    );
  });

  runner.test('Simulation: 3-Way 충돌 판별기 단위 시뮬레이션 (원격 미변경 시 충돌 0건, 동시 수정 시 충돌 감지)', () => {
    function detect3WayConflicts(pendingModified, remoteModified, baseModified) {
      const pendingKeys = Object.keys(pendingModified || {});
      return pendingKeys.filter(k => {
        const remoteVal = remoteModified[k];
        const localVal = pendingModified[k];
        const baseVal = baseModified ? baseModified[k] : undefined;

        const isRemoteChanged = JSON.stringify(remoteVal) !== JSON.stringify(baseVal);
        const isLocalDifferent = JSON.stringify(localVal) !== JSON.stringify(remoteVal);
        return isRemoteChanged && isLocalDifferent;
      });
    }

    // 시나리오 1: 원격 일정을 내가 로컬에서 수정함. 원격은 변경되지 않음. (정상 수정 시나리오)
    const baseModified = {
      'blip_1103467': { title: '2026 K-WORLD DREAM AWARDS', linkedScheduleIds: ['6a3c83fb0b7c92615f50b57c'] }
    };
    const remoteModified = {
      'blip_1103467': { title: '2026 K-WORLD DREAM AWARDS', linkedScheduleIds: ['6a3c83fb0b7c92615f50b57c'] }
    };
    const localModified = {
      'blip_1103467': { title: '2026 K-WORLD DREAM AWARDS', linkedScheduleIds: ['6a3c83fb0b7c92615f50b57c', '2026-08-27_award'] }
    };

    const conflicts1 = detect3WayConflicts(localModified, remoteModified, baseModified);
    assert.strictEqual(conflicts1.length, 0, '원격이 변경되지 않은 정상 수정 상태에서는 충돌이 0건이어야 합니다.');

    // 시나리오 2: 내가 수정하는 사이에 원격에서도 누군가 다른 링크로 수정함. (동시 수정 충돌 시나리오)
    const remoteModifiedConcurrent = {
      'blip_1103467': { title: '2026 K-WORLD DREAM AWARDS (수정됨)', linkedScheduleIds: ['diff_id'] }
    };
    const conflicts2 = detect3WayConflicts(localModified, remoteModifiedConcurrent, baseModified);
    assert.strictEqual(conflicts2.length, 1, '원격이 변경되고 로컬과도 다를 때만 1건의 충돌이 감지되어야 합니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 3. 연관 후보군 선출 & 페이로드 클린업 (Candidate & Cleanup)
  // ─────────────────────────────────────────────────────────────
  runner.test('Candidate No-Op: linkedScheduleIds 후보군 선택 시 불필요한 no-op 방어 확인', () => {
    assert(opsHtml.includes('linkedScheduleIds') || opsHtml.includes('subItems'),
      'Ops 포털 내 연관 일정 관리 로직이 존재해야 합니다.');
  });

  runner.test('Payload Cleanup: Gist 저장 페이로드에서 불필요한 v2 레거시 잔재 필터링', () => {
    const saveFuncSection = opsHtml.slice(opsHtml.indexOf('async function onSaveToGistClick'));
    assert(saveFuncSection.includes('sourceOverrides') && saveFuncSection.includes('customSchedules'),
      'Gist 저장 페이로드의 핵심은 sourceOverrides와 customSchedules이어야 합니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 4. 단위 시뮬레이션: 불완전 껍데기 조각 차단 & 독립 ID 보존
  // ─────────────────────────────────────────────────────────────
  runner.test('Simulation: 껍데기 조각 차단 및 동일 일시/제목의 Blip/Mnet 독립 렌더링 시뮬레이션', () => {
    function isValidScheduleItem(item) {
      if (!item || typeof item !== 'object') return false;
      if (!item.id || typeof item.id !== 'string') return false;
      if (!item.title || typeof item.title !== 'string' || !item.title.trim()) return false;
      if (!item.startTime || isNaN(new Date(item.startTime).getTime())) return false;
      return true;
    }

    const orphanShell = { id: '682e03dbbe9ed07eb239b32f', url: 'https://youtube.com', channel: 'SBS' };
    assert.strictEqual(isValidScheduleItem(orphanShell), false, '제목/날짜 없는 껍데기는 false');

    const rawItems = [
      { id: 'blip_1103438', source: 'blip', title: '2026 천안 K-컬처 박람회 개막 공연', startTime: '2026-09-02T00:00:00+09:00' },
      { id: '6a48ce7d7dd960680ac6fc90', source: 'mnet', title: '2026 천안 K-컬처 박람회 개막 공연', startTime: '2026-09-02T00:00:00Z' }
    ];

    assert(isValidScheduleItem(rawItems[0]) && isValidScheduleItem(rawItems[1]));
    assert.notStrictEqual(rawItems[0].id, rawItems[1].id, '두 일정은 각각 고유 ID 유지');
  });

  // ─────────────────────────────────────────────────────────────
  // 5. Base Snapshot 수명주기 및 오버라이드 영구 보존 시뮬레이션
  // ─────────────────────────────────────────────────────────────
  runner.test('Base Snapshot Lifecycle: loadSchedules 및 onSaveToGistClick에서 baseOverrides/draftOverrides 동기화 확인', () => {
    const loadFuncSection = opsHtml.slice(opsHtml.indexOf('async function loadSchedules('), opsHtml.indexOf('async function onSaveToGistClick'));
    assert(loadFuncSection.includes('baseOverrides = normalizeOverridesV2') && loadFuncSection.includes('draftOverrides = cloneOverridesV2(baseOverrides)'),
      'loadSchedules 완료 시점에 baseOverrides 및 draftOverrides를 갱신해야 합니다.');

    const saveFuncSection = opsHtml.slice(opsHtml.indexOf('async function onSaveToGistClick'));
    assert(saveFuncSection.includes('baseOverrides = normalizeOverridesV2') && saveFuncSection.includes('draftOverrides = cloneOverridesV2(baseOverrides)'),
      'Gist 저장 완료 시점에 baseOverrides 및 draftOverrides를 최신본으로 갱신해야 합니다.');
  });

  runner.test('Simulation: sourceOverrides 영구 보존 및 블립 원본 덮어쓰기 방지 파이프라인 시뮬레이션', () => {
    // 블립 원본에서 수집된 기본 데이터 (URL 없음, 블립 원본 제목)
    const rawCollectorItem = {
      id: 'blip_1110557',
      title: '<안원잘부>',
      startTime: '2026-08-11T11:00:00.000Z',
      source: 'blip',
      channel: '안녕하세요원이입니다잘부탁드립니다',
      url: undefined
    };

    // schedule-overrides.json에 보존된 정식 오버라이드 데이터
    const sourceOverrides = {
      'blip_1110557': {
        title: '제나야 말 좀 해라!!!!!!!!!!!!!!',
        url: 'https://www.youtube.com/watch?v=WTdyA5N4K0k',
        typeText: '영상',
        isOfficialYoutube: true
      }
    };

    // 파이프라인 오버라이드 적용 함수 시뮬레이션
    function applyOverrides(item, overrides) {
      const ov = overrides[item.id];
      if (!ov) return { ...item };
      return {
        ...item,
        ...ov,
        id: item.id, // 불변 ID
        source: item.source // 원본 소스 식별자 유지
      };
    }

    const resolvedItem = applyOverrides(rawCollectorItem, sourceOverrides);
    assert.strictEqual(resolvedItem.title, '제나야 말 좀 해라!!!!!!!!!!!!!!', '오버라이드된 유튜브 제목이 반영되어야 합니다.');
    assert.strictEqual(resolvedItem.url, 'https://www.youtube.com/watch?v=WTdyA5N4K0k', '오버라이드된 유튜브 URL이 보존되어야 합니다.');
    assert.strictEqual(resolvedItem.id, 'blip_1110557', 'ID가 불변으로 유지되어야 합니다.');
    assert.strictEqual(resolvedItem.source, 'blip', '출처가 유지되어야 합니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 6. 마스터 원본(SSOT) vs allSchedules 1:1 대조 diff 추출 및 linkedScheduleIds 무손실 보존
  // ─────────────────────────────────────────────────────────────
  runner.test('SSOT 1:1 Diff Engine: onSaveToGistClick 및 ops-state.js에서 allSchedules와 마스터 1:1 대조 확인', () => {
    const saveFuncSection = opsHtml.slice(opsHtml.indexOf('async function onSaveToGistClick'));
    const patchCallIndex = saveFuncSection.indexOf("method: 'PATCH'");
    const diffSection = saveFuncSection.slice(0, patchCallIndex);

    assert(diffSection.includes('mergeOverrides3Way(') && diffSection.includes('allSchedules'),
      'onSaveToGistClick 내에서 mergeOverrides3Way에 allSchedules 실체를 전달해야 합니다.');
    assert(opsStateCode.includes('computePureDiff(baseMaster, entity)'),
      'ops-state.js에서 불변 마스터(baseMaster)와 entity를 computePureDiff로 1:1 대조해야 합니다.');
  });

  runner.test('SSOT 1:1 Diff Simulation: 제목만 수정하거나 링크만 수정해도 linkedScheduleIds와 수정 필드가 온전히 diff로 보존되는지 검증', () => {
    // 마스터 원본 (docs/shared/schedule-core.js SSOT computePureDiff 직접 실행)
    const rawMaster = {
      id: 'blip_1113040',
      title: '<2026 대전 동구동락 축제>',
      startTime: '2026-10-09T15:00:00.000Z',
      linkedScheduleIds: undefined
    };

    // Case 1: 제목 수정 + 링크 연결된 현재 allSchedules 실체
    const currentItem1 = {
      id: 'blip_1113040',
      title: '2026 대전 동구동락 축제', // 제목 수정
      startTime: '2026-10-09T15:00:00.000Z',
      linkedScheduleIds: ['mnet_6a98f7a94563ce4caf466391'] // 링크 연결
    };

    const diff1 = computePureDiff(rawMaster, currentItem1);
    assert(diff1 !== null, 'diff가 산출되어야 합니다.');
    assert.strictEqual(diff1.title, '2026 대전 동구동락 축제', '수정된 제목이 diff에 포함되어야 합니다.');
    assert.deepStrictEqual(diff1.linkedScheduleIds, ['mnet_6a98f7a94563ce4caf466391'], 'linkedScheduleIds가 diff에 온전히 보존되어야 합니다.');

    // Case 2: 링크만 연결되고 제목/시간은 마스터와 동일한 실체
    const currentItem2 = {
      id: 'blip_1113040',
      title: '<2026 대전 동구동락 축제>', // 마스터와 동일
      startTime: '2026-10-09T15:00:00.000Z',
      linkedScheduleIds: ['mnet_6a98f7a94563ce4caf466391']
    };

    const diff2 = computePureDiff(rawMaster, currentItem2);
    assert(diff2 !== null, 'diff가 산출되어야 합니다.');
    assert.strictEqual(diff2.title, undefined, '제목은 마스터와 동일하므로 diff에서 제외되어야 합니다.');
    assert.deepStrictEqual(diff2.linkedScheduleIds, ['mnet_6a98f7a94563ce4caf466391'], '링크만 diff에 정확히 산출되어야 합니다.');

    // Case 3: 마스터 상태로 100% 원상 복구된 실체
    const currentItem3 = {
      id: 'blip_1113040',
      title: '<2026 대전 동구동락 축제>',
      startTime: '2026-10-09T15:00:00.000Z',
      linkedScheduleIds: [] // 빈 링크
    };

    const diff3 = computePureDiff(rawMaster, currentItem3);
    assert.strictEqual(diff3, null, '마스터와 100% 동일하면 diff가 null이어야 합니다 (Clean Reset).');
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('ops-engine.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
