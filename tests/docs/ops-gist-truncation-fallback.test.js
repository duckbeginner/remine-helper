import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TestRunner, assert } from '../test-helper.js';
import {
  extractGistFileContent,
  preserveDeletedLinkedScheduleIds
} from '../../docs/shared/schedule-core.js';
import {
  createEmptyOverridesV2,
  normalizeOverridesV2,
  toggleClusterDeleteInDraft,
  mergeOverrides3Way
} from '../../docs/shared/ops-state.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const OPS_JS_PATH = path.join(ROOT_DIR, 'docs/ops.js');

export async function run() {
  const runner = new TestRunner('Ops Portal - Gist Truncation Fallback & Deleted Link Preservation');
  runner.run();

  const opsCode = fs.readFileSync(OPS_JS_PATH, 'utf8');

  runner.test('ops.js 파일 내 공유 코어 extractGistFileContent 및 preserveDeletedLinkedScheduleIds import 확인', () => {
    assert(
      opsCode.includes("from './shared/schedule-core.js'") &&
      opsCode.includes('extractGistFileContent') &&
      !opsCode.includes('async function extractGistFileContent('),
      'ops.js는 중복 정의 대신 ./shared/schedule-core.js에서 extractGistFileContent를 import 해야 합니다.'
    );
    assert(
      opsCode.includes('preserveDeletedLinkedScheduleIds') &&
      !opsCode.includes('function preserveDeletedLinkedScheduleIds('),
      'ops.js는 중복 정의 대신 ./shared/schedule-core.js에서 preserveDeletedLinkedScheduleIds를 import 해야 합니다.'
    );
  });

  await runner.testAsync('extractGistFileContent: truncated=true 및 파싱 불가 content 시 raw_url 호출 및 JSON 복원 검증', async () => {

    const mockFileObj = {
      size: 156393,
      truncated: true,
      content: '{"version":"2.0.0","sourceOverrides":{"mnet_6a8d652f0baf003252ac6223":{"titl',
      raw_url: 'https://gist.githubusercontent.com/raw/schedule-overrides.json'
    };

    let fetchedUrl = null;
    const mockFetch = async (url) => {
      fetchedUrl = url;
      return {
        ok: true,
        json: async () => ({
          version: '2.0.0',
          sourceOverrides: {
            mnet_6a8d652f0baf003252ac6223: { title: '2026 수원대학교 너나들이' }
          }
        })
      };
    };

    const result = await extractGistFileContent(mockFileObj, mockFetch);
    assert(result, '결과가 null이 아니어야 합니다.');
    assert(
      fetchedUrl && fetchedUrl.startsWith('https://gist.githubusercontent.com/raw/schedule-overrides.json'),
      'raw_url을 호출해야 합니다.'
    );
    assert(
      result.sourceOverrides['mnet_6a8d652f0baf003252ac6223'].title === '2026 수원대학교 너나들이',
      '오버라이드 항목이 정상 복원되어야 합니다.'
    );
  });

  await runner.testAsync('extractGistFileContent: truncated=false 및 유효 content 시 불필요한 raw_url 호출 방지 검증', async () => {

    const mockFileObj = {
      size: 400,
      truncated: false,
      content: JSON.stringify({ version: '2.0.0', count: 42 }),
      raw_url: 'https://gist.githubusercontent.com/raw/core.json'
    };

    let fetchCalled = false;
    const mockFetch = async () => {
      fetchCalled = true;
      return { ok: true, json: async () => ({}) };
    };

    const result = await extractGistFileContent(mockFileObj, mockFetch);
    assert(fetchCalled === false, 'truncated=false이고 유효한 content일 때는 raw_url fetch를 호출하지 않아야 합니다.');
    assert(result.count === 42, '인라인 content 파싱이 정상이어야 합니다.');
  });

  runner.test('preserveDeletedLinkedScheduleIds: 비삭제 일정이 삭제 일정을 링크할 때 삭제 일정 링크 대칭 보존 (비대칭 0건)', () => {
    const sourceOverrides = {
      blip_1104762: { linkedScheduleIds: ['mnet_6a48cd9b2abffc033aa33c90'] },
      mnet_6a48cd9b2abffc033aa33c90: { isDeleted: true }
    };

    preserveDeletedLinkedScheduleIds(sourceOverrides, {}, null, new Map());

    const deletedLinks = sourceOverrides.mnet_6a48cd9b2abffc033aa33c90.linkedScheduleIds || [];
    assert(
      deletedLinks.includes('blip_1104762') && deletedLinks.length === 1,
      '삭제 일정에도 비삭제 호스트와 동일한 linkedScheduleIds가 대칭 보존되어야 합니다.'
    );
  });

  runner.test('preserveDeletedLinkedScheduleIds: 비삭제 일정의 명시적 언링크([]) 시 삭제 일정의 원격 잔존 링크 제거', () => {
    const sourceOverrides = {
      blip_1104762: { title: '수정됨', linkedScheduleIds: [] },
      mnet_6a48cd9b2abffc033aa33c90: { isDeleted: true }
    };
    const remoteOverrides = {
      sourceOverrides: {
        mnet_6a48cd9b2abffc033aa33c90: { isDeleted: true, linkedScheduleIds: ['blip_1104762'] }
      }
    };
    const preDeleteLinksMap = new Map([
      ['mnet_6a48cd9b2abffc033aa33c90', ['blip_1104762']]
    ]);

    preserveDeletedLinkedScheduleIds(sourceOverrides, {}, remoteOverrides, preDeleteLinksMap);

    assert(
      sourceOverrides.mnet_6a48cd9b2abffc033aa33c90.linkedScheduleIds === undefined,
      '비삭제 호스트가 명시적으로 언링크하면 삭제 일정의 잔존 유령 링크도 제거되어야 합니다.'
    );
  });

  runner.test('preserveDeletedLinkedScheduleIds: computePureDiff === null로 호스트가 sourceOverrides에서 빠져도 liveActiveHostLinks로 언링크 유령 링크 제거', () => {
    // blip_1104762는 computePureDiff === null로 sourceOverrides에 미포함,
    // blip_1112328은 title만 수정되어 linkedScheduleIds === undefined 상태
    const sourceOverrides = {
      blip_1112328: { title: '제목만 수정' },
      mnet_6a48cd9b2abffc033aa33c90: { isDeleted: true }
    };
    const remoteOverrides = {
      sourceOverrides: {
        mnet_6a48cd9b2abffc033aa33c90: {
          isDeleted: true,
          linkedScheduleIds: ['blip_1104762', 'blip_1112328', 'blip_9999999']
        }
      }
    };
    const liveActiveHostLinks = new Map([
      ['blip_1104762', []],
      ['blip_1112328', []]
    ]);

    preserveDeletedLinkedScheduleIds(sourceOverrides, {}, remoteOverrides, new Map(), liveActiveHostLinks);

    const links = sourceOverrides.mnet_6a48cd9b2abffc033aa33c90.linkedScheduleIds || [];
    assert(
      !links.includes('blip_1104762') && !links.includes('blip_1112328'),
      'allSchedules 기준 언링크된 활성 호스트는 삭제 일정에서 제거되어야 합니다.'
    );
    assert(
      links.length === 1 && links[0] === 'blip_9999999',
      'allSchedules에 미로드된 외부 링크는 임의 소실 없이 보존되어야 합니다.'
    );
  });

  runner.test('preserveDeletedLinkedScheduleIds & normalizeOverridesV2: 비표준 키 차단 및 오프라인 linkedScheduleIds 보존 검증', () => {
    const normalized = normalizeOverridesV2({
      version: '2.0.0',
      sourceOverrides: {
        mnet_6a48cd9b2abffc033aa33c90: {
          isDeleted: true,
          linkedScheduleIds: ['blip_1104762', 'mod_legacy_key', '2026-01-01_제목', 'mnet_6a48cd9b2abffc033aa33c90', '  ']
        }
      }
    });

    const savedDeletedLinks = normalized.sourceOverrides.mnet_6a48cd9b2abffc033aa33c90?.linkedScheduleIds || [];
    assert(
      savedDeletedLinks.length === 1 && savedDeletedLinks[0] === 'blip_1104762',
      'normalizeOverridesV2는 비표준 키(mod_*, 가상키)와 자기참조 ID를 제거하고 Canonical ID만 남겨야 합니다.'
    );

    const sourceOverrides = {
      mnet_6a48cd9b2abffc033aa33c90: { isDeleted: true }
    };
    const preDeleteLinksMap = new Map([
      ['mnet_6a48cd9b2abffc033aa33c90', ['mod_legacy_key', '2026-01-01_제목', '  blip_1104762  ', 'mnet_6a48cd9b2abffc033aa33c90']]
    ]);

    preserveDeletedLinkedScheduleIds(sourceOverrides, {}, null, preDeleteLinksMap);

    const finalLinks = sourceOverrides.mnet_6a48cd9b2abffc033aa33c90.linkedScheduleIds || [];
    assert(
      finalLinks.length === 1 && finalLinks[0] === 'blip_1104762',
      '오프라인(remoteOverrides=null) 시에도 비표준/자기참조 ID는 배제되고 Canonical 링크만 보존되어야 합니다.'
    );
  });

  runner.test('mergeOverrides3Way: custom_ 접두사 삭제 시 customSchedules 단일 SSOT 격리 검증', () => {
    assert(
      opsCode.includes("from './shared/ops-state.js'") && opsCode.includes('mergeOverrides3Way('),
      'ops.js는 ./shared/ops-state.js의 mergeOverrides3Way를 사용해야 합니다.'
    );

    const customItem = {
      id: 'custom_260501_abc123',
      title: '수동 등록 일정',
      startTime: '2026-05-01T10:00:00+09:00',
      _isCustom: true
    };
    const base = createEmptyOverridesV2();
    base.customSchedules[customItem.id] = { ...customItem };
    const draft = toggleClusterDeleteInDraft([], base, customItem.id, [customItem]);
    const { mergedOverrides } = mergeOverrides3Way(base, draft, null, [customItem]);

    assert.strictEqual(
      mergedOverrides.customSchedules[customItem.id]?.isDeleted,
      true,
      'custom_ 일정 삭제는 customSchedules[id].isDeleted=true로 반영되어야 합니다.'
    );
    assert.strictEqual(
      mergedOverrides.sourceOverrides[customItem.id],
      undefined,
      'custom_ 일정은 sourceOverrides에 중복 등록되어서는 안 됩니다.'
    );
  });

  return runner.summary();
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  run().then(res => {
    if (!res.isSuccess) process.exit(1);
  });
}
