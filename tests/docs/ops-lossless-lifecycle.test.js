// tests/docs/ops-lossless-lifecycle.test.js
// Ops 포털 및 데이터 허브 전주기 무손실(Round-Trip Lossless) 아키텍처 불변성 테스트

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';
import { computePureDiff } from '../../docs/shared/schedule-core.js';
import {
  SAFE_OVERRIDE_FIELDS,
  createEmptyOverridesV2,
  deriveSchedules,
  applyEditToDraft,
  evaluateCircuitBreaker,
  normalizeOverridesV2
} from '../../docs/shared/ops-state.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const OPS_JS_PATH = path.join(ROOT_DIR, 'docs/ops.js');
const OPS_STATE_JS_PATH = path.join(ROOT_DIR, 'docs/shared/ops-state.js');
const HUB_SCHEDULE_JS_PATH = path.join(ROOT_DIR, 'scripts/data-hub/collectors/schedule.js');

export async function run() {
  const runner = new TestRunner('Docs & Hub - Full Lifecycle Lossless Architecture');
  runner.run();

  const opsCode = fs.readFileSync(OPS_JS_PATH, 'utf8');
  const opsStateCode = fs.readFileSync(OPS_STATE_JS_PATH, 'utf8');
  const hubScheduleCode = fs.readFileSync(HUB_SCHEDULE_JS_PATH, 'utf8');

  // ─────────────────────────────────────────────────────────────
  // 1. [DEFECT-01 방어 검증] Gist diff 기준 객체는 불변 원본(masterItems / rawBaseSchedules)이어야 함
  // ─────────────────────────────────────────────────────────────
  runner.test('DEFECT-01 Guard: applyEditToDraft 및 mergeOverrides3Way가 불변 마스터 기준으로 diff를 추출해야 함', () => {
    assert(
      opsCode.includes("from './shared/ops-state.js'") &&
      opsCode.includes('applyEditToDraft(') &&
      opsCode.includes('mergeOverrides3Way('),
      'ops.js는 ./shared/ops-state.js의 applyEditToDraft 및 mergeOverrides3Way를 사용해야 합니다.'
    );
    assert(
      opsStateCode.includes('computePureDiff(baseMaster, entity)'),
      'ops-state.js applyEditToDraft는 불변 masterItem 기준으로 computePureDiff를 수행해야 합니다.'
    );

    const master = [{ id: 'mnet_1', title: '원본 제목', startTime: '2026-05-01T10:00:00+09:00', source: 'mnet' }];
    let draft = createEmptyOverridesV2();
    draft = applyEditToDraft(master, draft, { id: 'mnet_1', title: '수정 제목', startTime: '2026-05-01T10:00:00+09:00' });
    assert.strictEqual(draft.sourceOverrides.mnet_1?.title, '수정 제목');
    // 다시 원본 제목으로 되돌리면 diff가 null이 되어 sourceOverrides에서 제거되어야 함
    draft = applyEditToDraft(master, draft, { id: 'mnet_1', title: '원본 제목', startTime: '2026-05-01T10:00:00+09:00' });
    assert.strictEqual(draft.sourceOverrides.mnet_1, undefined, '마스터 원본과 일치 시 sourceOverrides 엔트리가 제거되어야 합니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 2. [DEFECT-02 방어 검증] 포털 새로고침 하이드레이션 SAFE_OVERRIDE_FIELDS 완전성
  // ─────────────────────────────────────────────────────────────
  runner.test('DEFECT-02 Guard: SAFE_OVERRIDE_FIELDS 및 deriveSchedules 하이드레이션에 starAttendees, isPrimary 완비', () => {
    assert(SAFE_OVERRIDE_FIELDS.includes('starAttendees'), 'SAFE_OVERRIDE_FIELDS에 starAttendees가 포함되어야 합니다.');
    assert(SAFE_OVERRIDE_FIELDS.includes('isPrimary'), 'SAFE_OVERRIDE_FIELDS에 isPrimary가 포함되어야 합니다.');
    assert(SAFE_OVERRIDE_FIELDS.includes('endTime'), 'SAFE_OVERRIDE_FIELDS에 endTime이 포함되어야 합니다.');

    const master = [{ id: 'blip_10', title: '방송', startTime: '2026-05-01T10:00:00+09:00', source: 'blip' }];
    const ov = createEmptyOverridesV2();
    ov.sourceOverrides.blip_10 = { starAttendees: [{ name: '원희' }], isPrimary: 1 };
    const derived = deriveSchedules(master, ov);
    assert(Array.isArray(derived[0].starAttendees) && derived[0].starAttendees.length === 1, 'starAttendees 배열 복사가 보장되어야 합니다.');
    assert.strictEqual(derived[0].isPrimary, true, 'isPrimary 불린 정규화가 보장되어야 합니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 3. [DEFECT-03 방어 검증] linkedScheduleIds 강제 합집합(Union) 금지 (언링크 불가 방어)
  // ─────────────────────────────────────────────────────────────
  runner.test('DEFECT-03 Guard: 포털 및 허브에서 linkedScheduleIds 강제 합집합([...base, ...ov]) 박멸 검증', () => {
    // 1) ops.js의 하이드레이션 부분에서 강제 합집합 금지
    assert(
      !opsCode.includes('[...(itemCopy.linkedScheduleIds || []), ...mod.linkedScheduleIds]'),
      'ops.js에서 오버라이드된 연관 일정을 원본과 강제 합집합해서는 안 됩니다. (언링크 기능 마비 차단)'
    );

    // 2) schedule.js의 applyScheduleOverrides에서 강제 합집합 금지
    assert(
      !hubScheduleCode.includes('[...(baseItem.linkedScheduleIds || []), ...ov.linkedScheduleIds]'),
      'schedule.js에서 오버라이드된 연관 일정을 원본과 강제 합집합해서는 안 됩니다. (언링크 기능 마비 차단)'
    );

    // 3) 덮어쓰기 로직 존재 확인
    assert(
      hubScheduleCode.includes('baseItem.linkedScheduleIds = normalizeLinkedScheduleIds(ov.linkedScheduleIds)'),
      'schedule.js는 오버라이드된 linkedScheduleIds로 직접 대체(덮어쓰기)해야 합니다.'
    );
  });

  // ─────────────────────────────────────────────────────────────
  // 4. [DEFECT-04 & 06 방어 검증] 서킷 브레이커 Fail-Closed 및 종합 보호망
  // ─────────────────────────────────────────────────────────────
  runner.test('DEFECT-04, 06 Guard: Circuit Breaker의 Fail-Closed 동작 및 소규모/커스텀 보호망 확인', () => {
    assert(
      opsCode.includes('evaluateCircuitBreaker('),
      'ops.js 저장 경로에서 evaluateCircuitBreaker를 호출해야 합니다.'
    );
    assert(
      opsStateCode.includes('baselineSourceCount >= 10 && baselineSourceCount < 100'),
      '서킷 브레이커는 10~99건의 소규모 데이터셋도 50% 급감 방어로 보호해야 합니다.'
    );
  });

  // ─────────────────────────────────────────────────────────────
  // 5. [DEFECT-05 & DEFECT-09 방어 검증] 모달 저장 가드 (starAttendees / isPrimary)
  // ─────────────────────────────────────────────────────────────
  runner.test('DEFECT-05 & 09 Guard: 모달 멤버 전체 해제 빈 배열 명시 및 starAttendees/isPrimary 변경 시 오판 롤백 방어', () => {
    assert(
      opsCode.includes('allAttendeeCbs.length > 0') && opsCode.includes('starAttendees = Array.from(attendeeCbs)'),
      '모달에 멤버 UI가 존재할 때 체크된 멤버가 없으면 빈 배열 []로 명시하여 해제를 전달해야 합니다.'
    );
    const coreCode = fs.readFileSync(path.join(ROOT_DIR, 'docs/shared/schedule-core.js'), 'utf8');
    assert(
      coreCode.includes('editedItem.starAttendees !== undefined'),
      '공유 코어 computePureDiff에서 starAttendees !== undefined 검사를 수행하여 빈 배열 변경을 감지해야 합니다.'
    );

    const master = [{ id: 'mnet_2', title: '방송', startTime: '2026-05-01T10:00:00+09:00', starAttendees: [{ name: '원희' }], isPrimary: false }];
    const draftAfterAttendeesClear = applyEditToDraft(master, createEmptyOverridesV2(), {
      id: 'mnet_2',
      title: '방송',
      startTime: '2026-05-01T10:00:00+09:00',
      starAttendees: [],
      isPrimary: false
    });
    assert(
      Array.isArray(draftAfterAttendeesClear.sourceOverrides.mnet_2?.starAttendees) &&
      draftAfterAttendeesClear.sourceOverrides.mnet_2.starAttendees.length === 0,
      '제목/시간이 동일해도 starAttendees 빈 배열 해제 시 롤백되지 않고 보존되어야 합니다.'
    );
    const draftAfterPrimary = applyEditToDraft(master, createEmptyOverridesV2(), {
      id: 'mnet_2',
      title: '방송',
      startTime: '2026-05-01T10:00:00+09:00',
      starAttendees: [{ name: '원희' }],
      isPrimary: true
    });
    assert.strictEqual(draftAfterPrimary.sourceOverrides.mnet_2?.isPrimary, true, 'isPrimary 변경 시 롤백되지 않고 보존되어야 합니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 6. [POTENTIAL-01 방어 검증] custom_ 접두사 안전 격리
  // ─────────────────────────────────────────────────────────────
  runner.test('POTENTIAL-01 Guard: custom_ 접두사 항목이 sourceOverrides로 유입되지 않고 customSchedules에 격리됨', () => {
    const customOnly = { id: 'custom_260501_test1', title: '커스텀', startTime: '2026-05-01T10:00:00+09:00' };
    const draft = applyEditToDraft([], createEmptyOverridesV2(), customOnly, { isCreate: true });
    assert(draft.customSchedules.custom_260501_test1, 'custom_ 항목은 customSchedules에 저장되어야 합니다.');
    assert.strictEqual(draft.sourceOverrides.custom_260501_test1, undefined, 'custom_ 항목은 sourceOverrides에 들어가면 안 됩니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 7. [DEFECT-08 방어 검증] 데이터 허브 schedule.js 복사 목록에 typeId 완비
  // ─────────────────────────────────────────────────────────────
  runner.test('DEFECT-08 Guard: schedule.js 오버라이드 필드에 typeId 포함 확인', () => {
    const hubFieldsMatch = hubScheduleCode.match(/\[\s*'title'[\s\S]*?'isPrimary'\s*\]/);
    assert(hubFieldsMatch, 'applyScheduleOverrides 내 복사 필드 목록이 존재해야 합니다.');
    assert(hubFieldsMatch[0].includes("'typeId'"), 'applyScheduleOverrides 복사 필드에 typeId가 포함되어야 합니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 7. [프로덕션 런타임 검증] computePureDiff 실제 함수 로직 실행 검증
  // ─────────────────────────────────────────────────────────────
  runner.test('Runtime Pure Diff: starAttendees 및 linkedScheduleIds 언링크(빈 배열) 차분 추출 검증', () => {
    const computePureDiffFn = computePureDiff;

    // 1) 멤버 전체 해제 (starAttendees: [] 빈 배열 변경)
    const base1 = { id: 'test_1', starAttendees: [{ name: '원이' }] };
    const edit1 = { id: 'test_1', starAttendees: [] };
    const diff1 = computePureDiffFn(base1, edit1);
    assert(diff1 !== null, '기존 멤버를 전체 해제한 경우 diff가 반드시 생성되어야 합니다.');
    assert(Array.isArray(diff1.starAttendees) && diff1.starAttendees.length === 0, 'diff.starAttendees가 빈 배열이어야 합니다.');

    // 2) 연관 일정 전체 분리 (linkedScheduleIds: [] 빈 배열 변경)
    const base2 = { id: 'test_2', linkedScheduleIds: ['link_a', 'link_b'] };
    const edit2 = { id: 'test_2', linkedScheduleIds: [] };
    const diff2 = computePureDiffFn(base2, edit2);
    assert(diff2 !== null, '기존 연결을 모두 분리한 경우 diff가 반드시 생성되어야 합니다.');
    assert(Array.isArray(diff2.linkedScheduleIds) && diff2.linkedScheduleIds.length === 0, 'diff.linkedScheduleIds가 빈 배열이어야 합니다.');

    // 3) 변경 사항 없는 경우 null 반환
    const base3 = { id: 'test_3', title: '동일 제목', isPrimary: false };
    const edit3 = { id: 'test_3', title: '동일 제목', isPrimary: false };
    const diff3 = computePureDiffFn(base3, edit3);
    assert(diff3 === null, '변경 사항이 없으면 diff는 null이어야 합니다.');
  });

  // ─────────────────────────────────────────────────────────────
  // 8. [프로덕션 런타임 검증] Circuit Breaker Fail-Closed 검증 (ops-state.js 직접 구동)
  // ─────────────────────────────────────────────────────────────
  runner.test('Runtime Circuit Breaker: 원격 실패 시 로컬 baseOverrides 기준선 Fail-Closed 검증', () => {
    // 시나리오 1: 원격 조회 실패(null) 상태에서 로컬에 500건 있었는데 버그로 0건 저장 시도 -> Fail-Closed 차단!
    let blocked1 = false;
    try {
      const mockBase = {
        ...createEmptyOverridesV2(),
        sourceOverrides: Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`mnet_${i}`, { title: `T${i}` }]))
      };
      evaluateCircuitBreaker(null, mockBase, {}, {});
    } catch (e) {
      if (e.message.includes('안전 차단기')) blocked1 = true;
    }
    assert(blocked1, '원격 조회가 null이어도 로컬 스냅샷(500건) 기준으로 빈 저장을 차단해야 합니다. (Fail-Closed)');

    // 시나리오 2: 소규모 데이터셋 (50건)에서 20건으로 50% 초과 급감 -> 차단!
    let blocked2 = false;
    try {
      const mockBase = {
        ...createEmptyOverridesV2(),
        sourceOverrides: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`mnet_${i}`, { title: `T${i}` }]))
      };
      const newSource = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`mnet_${i}`, { title: `T${i}` }]));
      evaluateCircuitBreaker(null, mockBase, newSource, {});
    } catch (e) {
      if (e.message.includes('안전 차단기')) blocked2 = true;
    }
    assert(blocked2, '50건 중 20건만 남는 소규모 데이터셋 급감 시에도 차단되어야 합니다.');

    // 시나리오 3: 커스텀 일정 20건 중 5건으로 급감 -> 차단!
    let blocked3 = false;
    try {
      const mockBase = {
        ...createEmptyOverridesV2(),
        customSchedules: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`custom_${i}`, { id: `custom_${i}` }]))
      };
      const newCustom = Object.fromEntries(Array.from({ length: 5 }, (_, i) => [`custom_${i}`, { id: `custom_${i}` }]));
      evaluateCircuitBreaker(null, mockBase, {}, newCustom);
    } catch (e) {
      if (e.message.includes('안전 차단기')) blocked3 = true;
    }
    assert(blocked3, '커스텀 일정이 20건 중 5건으로 급감할 때 차단되어야 합니다.');

    // 시나리오 4 (SEC-02 & DEF-01): 연결 일정 소규모(10~29건) 구간 급감 차단 실질 검증
    let blocked4 = false;
    try {
      const mockBase = {
        ...createEmptyOverridesV2(),
        sourceOverrides: Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`mnet_${i}`, { linkedScheduleIds: ['blip_1'] }]))
      };
      const newSource = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [
        `mnet_${i}`,
        i < 5 ? { linkedScheduleIds: ['blip_1'] } : { title: '제목만 수정' }
      ]));
      evaluateCircuitBreaker(null, mockBase, newSource, {});
    } catch (e) {
      if (e.message.includes('안전 차단기') && e.message.includes('연결 일정')) blocked4 = true;
    }
    assert(blocked4, '20건 중 5건으로 급감하는 소규모 링크 구간에서도 evaluateCircuitBreaker가 차단해야 합니다. (SEC-02 실질 검증)');

    // 시나리오 5 (DEF-02): customSchedules 내 링크도 서킷 브레이커 감시 대상에 포함되는지 검증
    let blocked5 = false;
    try {
      const mockRemote = {
        sourceOverrides: {},
        customSchedules: Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`custom_${i}`, { linkedScheduleIds: ['blip_1'] }]))
      };
      const newCustom = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [
        `custom_${i}`,
        i < 3 ? { linkedScheduleIds: ['blip_1'] } : { id: `custom_${i}` }
      ]));
      evaluateCircuitBreaker(mockRemote, null, {}, newCustom);
    } catch (e) {
      if (e.message.includes('안전 차단기') && e.message.includes('연결 일정')) blocked5 = true;
    }
    assert(blocked5, 'customSchedules에만 정의된 링크 급감 시에도 서킷 브레이커가 차단해야 합니다. (DEF-02 실질 검증)');
  });

  // ─────────────────────────────────────────────────────────────
  // 6. [SEC-01 & SEC-03 방어 검증] Pure Diff 링크 무조건 보존 & Canonical 접두사 가드
  // ─────────────────────────────────────────────────────────────
  runner.test('SEC-01 & SEC-03 Guard: computePureDiff 링크 무조건 보존 및 mergedDeleted 접두사 가드 정적/런타임 검증', () => {
    assert(
      opsCode.includes("from './shared/schedule-core.js'") && opsCode.includes('computePureDiff'),
      'ops.js는 ./shared/schedule-core.js에서 computePureDiff를 import 해야 합니다.'
    );
    const coreCode = fs.readFileSync(path.join(ROOT_DIR, 'docs/shared/schedule-core.js'), 'utf8');
    assert(
      coreCode.includes('editLinked.length > 0'),
      '공유 코어 computePureDiff에서 editLinked.length > 0일 때 무조건 diff에 보존하는 방어적 2중 안전망이 존재해야 합니다. (SEC-01)'
    );
    const preserved = computePureDiff(
      { id: 'mnet_1', title: '동일', linkedScheduleIds: ['blip_1'] },
      { id: 'mnet_1', title: '동일', linkedScheduleIds: ['blip_1'] }
    );
    assert(
      preserved && Array.isArray(preserved.linkedScheduleIds) && preserved.linkedScheduleIds.includes('blip_1'),
      '동일 링크라도 editLinked.length > 0 안전망으로 diff에 보존되어야 합니다.'
    );

    // 2) sourceOverrides Canonical 접두사 가드 검증 (SEC-03)
    assert(
      opsStateCode.includes('CANONICAL_ID_PREFIX_REGEX') || opsStateCode.includes('/^(custom_|blip_|mnet_|yt_)/'),
      'ops-state.js에 Canonical 접두사(/^(custom_|blip_|mnet_|yt_)/) 검증 가드가 존재해야 합니다. (SEC-03)'
    );
    const normalizedSec = normalizeOverridesV2({
      version: '2.0.0',
      sourceOverrides: {
        '2026-05-01_가상키': { isDeleted: true },
        mnet_valid1: { isDeleted: true }
      }
    });
    assert.strictEqual(normalizedSec.sourceOverrides['2026-05-01_가상키'], undefined);
    assert.strictEqual(normalizedSec.sourceOverrides.mnet_valid1?.isDeleted, true);
  });

  return runner.summary();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().then(res => {
    process.exit(res && res.isSuccess ? 0 : 1);
  }).catch(err => {
    console.error(err);
    process.exit(1);
  });
}
