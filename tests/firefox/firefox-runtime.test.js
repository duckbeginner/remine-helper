// tests/firefox/firefox-runtime.test.js
// Firefox MV2 호환성, 실제 safeStorageGet/Set 콜백 동작 및 Firefox 빌드 산출물 검증

import fs from 'fs';
import path from 'path';
import { execFileSync } from 'child_process';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

function createChromeStubForBackground(mockStore) {
  const noop = () => {};
  return {
    runtime: {
      getManifest: () => ({ version: '1.0.5' }),
      onInstalled: { addListener: noop },
      onStartup: { addListener: noop },
      onMessage: { addListener: noop },
      getURL: (p) => `moz-extension://test/${p}`,
      lastError: null
    },
    alarms: {
      create: noop,
      clear: noop,
      get: (_n, cb) => cb && cb(null),
      onAlarm: { addListener: noop }
    },
    notifications: {
      create: noop,
      onClicked: { addListener: noop },
      onButtonClicked: { addListener: noop }
    },
    sidePanel: { setPanelBehavior: () => Promise.resolve() },
    tabs: {
      onUpdated: { addListener: noop },
      query: (_q, cb) => cb && cb([]),
      create: noop,
      update: noop
    },
    storage: {
      local: {
        // Firefox MV2 콜백 전용 시그니처: Promise를 반환하지 않고 undefined 반환
        get: (keys, callback) => {
          setTimeout(() => {
            const result = {};
            if (Array.isArray(keys)) {
              keys.forEach((k) => {
                if (k in mockStore) result[k] = mockStore[k];
              });
            } else if (typeof keys === 'string') {
              if (keys in mockStore) result[keys] = mockStore[keys];
            } else if (keys === null) {
              Object.assign(result, mockStore);
            }
            if (typeof callback === 'function') callback(result);
          }, 1);
          return undefined;
        },
        set: (items, callback) => {
          Object.assign(mockStore, items);
          if (typeof callback === 'function') setTimeout(callback, 1);
          return undefined;
        }
      }
    }
  };
}

export async function run() {
  const runner = new TestRunner('Firefox - Runtime & Storage Compatibility');
  runner.run();

  const bgPath = path.join(ROOT_DIR, 'remine-helper/background.js');
  const bgContent = fs.readFileSync(bgPath, 'utf8');

  // 1. background.js 정적 계약 검증
  await runner.testAsync('Static Guards: safeStorage 래퍼, onBeforeSendHeaders 미사용, 초기 동기화 가드 확인', async () => {
    assert(bgContent.includes('safeStorageGet'), 'safeStorageGet 정의가 있어야 합니다.');
    assert(bgContent.includes('safeStorageSet'), 'safeStorageSet 정의가 있어야 합니다.');
    assert(
      !bgContent.includes('onBeforeSendHeaders') ||
      bgContent.includes('uaPatterns.length > 0') ||
      bgContent.includes('USER_AGENT_RULES.length > 0'),
      'onBeforeSendHeaders가 제거되었거나 빈 배열 가드가 있어야 합니다.'
    );
    assert(
      bgContent.includes('checkInitialDataOnStartup') || bgContent.includes('executeAllBackgroundRefreshes'),
      '초기 데이터 확인 및 백그라운드 동기화 로직이 있어야 합니다.'
    );
  });

  // 2. 실제 background.js safeStorageGet / safeStorageSet을 Firefox MV2 콜백 전용 환경으로 직접 호출
  await runner.testAsync('Production Call: Firefox MV2 Callback-Only 환경에서 실제 safeStorageGet/Set 동작 검증', async () => {
    const prevChrome = globalThis.chrome;
    const prevBrowser = globalThis.browser;
    const prevFetch = globalThis.fetch;

    const mockStore = {
      blipSchedules: [{ id: 's1', title: 'Firefox Test Schedule' }],
      latestVideos: [{ id: 'v1', title: 'Firefox Video' }]
    };

    try {
      delete globalThis.browser;
      globalThis.chrome = createChromeStubForBackground(mockStore);
      globalThis.fetch = async () => ({ ok: false, status: 304, headers: { get: () => null } });

      const bgMod = await import(`../../remine-helper/background.js?ff=${Date.now()}`);
      const data = await bgMod.safeStorageGet(['blipSchedules', 'latestVideos', 'nonExistent']);
      assert(data !== undefined && data !== null, 'safeStorageGet은 undefined/null을 반환하면 안 됩니다.');
      assert(Array.isArray(data.blipSchedules) && data.blipSchedules.length === 1, 'blipSchedules 조회 성공');
      assert.strictEqual(data.nonExistent, undefined, '미존재 키는 undefined');

      await bgMod.safeStorageSet({ newKey: 'savedInFirefox' });
      const updated = await bgMod.safeStorageGet(['newKey']);
      assert.strictEqual(updated.newKey, 'savedInFirefox', 'safeStorageSet 저장 값 조회 성공');
    } finally {
      globalThis.chrome = prevChrome;
      if (prevBrowser !== undefined) globalThis.browser = prevBrowser;
      globalThis.fetch = prevFetch;
    }
  });

  // 3. 실제 Firefox 빌드 산출물 무결성 검증
  await runner.testAsync('Build Output: build-firefox.sh 산출물 MV2 규격 및 구문 검증', async () => {
    const tmpBuildDir = path.join(ROOT_DIR, 'build/firefox-runtime-verify');
    try {
      execFileSync('bash', ['scripts/build-firefox.sh', tmpBuildDir], { cwd: ROOT_DIR, stdio: 'pipe' });
      const ffManifest = JSON.parse(fs.readFileSync(path.join(tmpBuildDir, 'manifest.json'), 'utf8'));
      assert.strictEqual(ffManifest.manifest_version, 2, 'Firefox manifest_version은 2여야 합니다.');
      assert(ffManifest.browser_specific_settings?.gecko?.id, 'gecko.id가 존재해야 합니다.');
      assert(fs.existsSync(path.join(tmpBuildDir, 'common/modules/schedule-store.js')), 'schedule-store.js가 포함되어야 합니다.');
      assert(!fs.existsSync(path.join(tmpBuildDir, 'test-sandbox.html')), 'test-sandbox.html은 배제되어야 합니다.');
      execFileSync('node', ['--check', path.join(tmpBuildDir, 'background.js')], { stdio: 'pipe' });
    } finally {
      if (fs.existsSync(tmpBuildDir)) fs.rmSync(tmpBuildDir, { recursive: true, force: true });
    }
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('firefox-runtime.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
