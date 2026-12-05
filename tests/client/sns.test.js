// tests/client/sns.test.js
// SNS 임베드 렌더러(sns-embeds.js) 실제 프로덕션 모듈 직접 검증

import { TestRunner, assert } from '../test-helper.js';

export async function run() {
  const runner = new TestRunner('Client - SNS Embeds Module (Production Direct)');
  runner.run();

  const prevDoc = globalThis.document;
  const prevWin = globalThis.window;

  const makeMockEl = (tag = 'div') => ({
    tagName: tag.toUpperCase(),
    className: '',
    innerHTML: '',
    dataset: {},
    children: [],
    style: {},
    setAttribute() {},
    appendChild(child) {
      if (child && child.children && child.tagName === 'FRAGMENT') {
        this.children.push(...child.children);
      } else {
        this.children.push(child);
      }
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    addEventListener() {},
    closest() { return null; }
  });

  globalThis.document = {
    createElement: (tag) => makeMockEl(tag),
    createDocumentFragment: () => makeMockEl('fragment')
  };
  globalThis.window = { addEventListener() {} };

  try {
    const { renderInstaEmbeds, renderTiktokEmbeds } = await import('../../remine-helper/common/modules/sns-embeds.js');

    runner.test('renderInstaEmbeds: 포스트(/p/) 및 릴스(/reel/, /reels/) 중복 shortcode 제거 및 iframe 생성', () => {
      const container = makeMockEl('div');
      renderInstaEmbeds(container, [
        { link: 'https://www.instagram.com/p/C_abc123XYZ/?igsh=1' },
        { link: 'https://www.instagram.com/p/C_abc123XYZ/' },
        { link: 'https://www.instagram.com/reel/D_xyz987ABC/' },
        { link: 'https://www.instagram.com/reels/E_lmn456OPQ/' }
      ], true);

      assert.strictEqual(container.children.length, 3, '중복 shortcode 1건 제거 후 3개 iframe wrapper 생성');
      assert(container.children[0].innerHTML.includes('instagram.com/p/C_abc123XYZ/embed/captioned/?theme=dark'));
      assert(container.children[1].innerHTML.includes('instagram.com/reel/D_xyz987ABC/embed/captioned/?theme=dark'));
      assert(container.children[2].innerHTML.includes('instagram.com/reels/E_lmn456OPQ/embed/captioned/?theme=dark'));
    });

    runner.test('renderTiktokEmbeds: 비디오 ID 기반 중복 제거 및 틱톡 카드 생성', () => {
      const container = makeMockEl('div');
      renderTiktokEmbeds(container, [
        { id: '7412345678901234567', thumb: 'https://example.com/t.jpg', title: '틱톡1' },
        { id: '7412345678901234567', thumb: 'https://example.com/t.jpg', title: '중복' }
      ], false);

      assert.strictEqual(container.children.length, 1);
      assert(container.children[0].innerHTML.includes('틱톡1'));
      assert.strictEqual(container.children[0].dataset.videoId, '7412345678901234567');
    });
  } finally {
    globalThis.document = prevDoc;
    globalThis.window = prevWin;
  }

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('sns.test.js')) {
  run().then(res => {
    if (!res.isSuccess) process.exit(1);
  });
}
