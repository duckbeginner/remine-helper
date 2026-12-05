// tests/client/tabs-theme.test.js
// 테마 순환 엔진(theme.js) 실제 프로덕션 모듈 직접 검증

import { TestRunner, assert } from '../test-helper.js';

export async function run() {
  const runner = new TestRunner('Client - Tabs & Theme Engine (Production Direct)');
  runner.run();

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;
  const prevStorage = globalThis.localStorage;
  const prevChrome = globalThis.chrome;

  const classSet = new Set();
  const bodyClassSet = new Set();
  const makeClassList = (set) => ({
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    toggle: (c, force) => (force === undefined ? (set.has(c) ? (set.delete(c), false) : (set.add(c), true)) : (force ? (set.add(c), true) : (set.delete(c), false))),
    contains: (c) => set.has(c)
  });

  const storageMap = new Map();
  globalThis.localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v))
  };

  let chromeThemeState = 'system';
  globalThis.chrome = {
    storage: {
      local: {
        get: (_keys, cb) => { if (cb) cb({ themeMode: chromeThemeState }); },
        set: (items, cb) => {
          if (items && 'themeMode' in items) chromeThemeState = items.themeMode;
          if (cb) cb();
        }
      },
      onChanged: { addListener: () => {} }
    }
  };

  const mockIframe = { src: 'https://www.instagram.com/p/abc/embed/captioned/?theme=light' };
  const mockBtn = {
    innerHTML: '',
    title: '',
    querySelector: () => null
  };
  const docHandlers = {};

  globalThis.document = {
    documentElement: { classList: makeClassList(classSet), style: {} },
    body: { classList: makeClassList(bodyClassSet) },
    getElementById: () => null,
    addEventListener: (ev, fn) => { docHandlers[ev] = fn; },
    querySelectorAll: (sel) => {
      if (sel === '.feed-iframe-wrapper iframe') return [mockIframe];
      if (sel === '#themeToggleBtn') return [mockBtn];
      return [];
    }
  };
  globalThis.window = {
    matchMedia: () => ({ matches: false, addEventListener: () => {} })
  };

  try {
    const { initThemeEngine } = await import('../../remine-helper/common/modules/theme.js');

    runner.test('initThemeEngine: system -> dark -> light -> system 3단 순환 및 iframe 테마 갱신', () => {
      initThemeEngine(mockBtn, { initialMode: 'system' });
      assert.strictEqual(classSet.has('dark-mode'), false);
      assert.strictEqual(storageMap.get('themeMode'), 'system');

      const clickThemeBtn = () => docHandlers.click({
        target: { closest: (sel) => (sel === '#themeToggleBtn' ? mockBtn : null) }
      });

      // 1회 클릭 -> dark
      clickThemeBtn();
      assert.strictEqual(classSet.has('dark-mode'), true);
      assert.strictEqual(bodyClassSet.has('dark-mode'), true);
      assert.strictEqual(storageMap.get('themeMode'), 'dark');
      assert(mockIframe.src.includes('theme=dark'), '열려있는 iframe src의 theme 쿼리가 dark로 갱신되어야 함');

      // 2회 클릭 -> light
      clickThemeBtn();
      assert.strictEqual(classSet.has('dark-mode'), false);
      assert.strictEqual(storageMap.get('themeMode'), 'light');
      assert(mockIframe.src.includes('theme=light'));

      // 3회 클릭 -> system
      clickThemeBtn();
      assert.strictEqual(storageMap.get('themeMode'), 'system');
    });
    await new Promise(r => setTimeout(r, 400));
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
    globalThis.localStorage = prevStorage;
    globalThis.chrome = prevChrome;
  }

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('tabs-theme.test.js')) {
  run().then(res => {
    if (!res.isSuccess) process.exit(1);
  });
}
