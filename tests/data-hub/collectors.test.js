// tests/data-hub/collectors.test.js
// 데이터 허브 개별 수집기 프로덕션 함수 직결 단위 테스트

import { TestRunner, assert } from '../test-helper.js';
import { decodeXml, parseYouTubeRss } from '../../scripts/data-hub/collectors/youtube.js';
import { getInstaKey, slimFeed } from '../../scripts/data-hub/collectors/sns.js';

export async function run() {
  const runner = new TestRunner('Data Hub - Collectors Engine');
  runner.run();

  // 1. YouTube 수집기: decodeXml & parseYouTubeRss 직접 호출
  await runner.testAsync('YouTube Collector: decodeXml 엔티티 디코딩 및 parseYouTubeRss 쇼츠/일반 영상 판별', async () => {
    assert.strictEqual(
      decodeXml('&lt;RESCENE&gt; &amp; &quot;Love&quot; &#39;Attack&#39;'),
      '<RESCENE> & "Love" \'Attack\''
    );

    const originalFetch = globalThis.fetch;
    globalThis.fetch = async (url) => ({
      status: String(url).includes('shortVid01') ? 200 : 303
    });

    try {
      const xml = `<feed>
        <entry>
          <yt:videoId>v_test_01</yt:videoId>
          <title>&lt;RESCENE&gt; 뮤직뱅크 비하인드</title>
          <published>2026-09-05T10:00:00+00:00</published>
          <link rel="alternate" href="https://www.youtube.com/watch?v=v_test_01"/>
        </entry>
        <entry>
          <yt:videoId>shortVid01</yt:videoId>
          <title>RESCENE 챌린지 #Shorts</title>
          <published>2026-09-06T12:00:00+00:00</published>
        </entry>
      </feed>`;

      const videos = await parseYouTubeRss(xml, 'RESCENE');
      assert.strictEqual(videos.length, 2);
      assert.strictEqual(videos[0].id, 'v_test_01');
      assert.strictEqual(videos[0].title, '<RESCENE> 뮤직뱅크 비하인드');
      assert.strictEqual(videos[0].published, '2026-09-05');
      assert.strictEqual(videos[0].isShorts, false);
      assert.strictEqual(videos[1].id, 'shortVid01');
      assert.strictEqual(videos[1].isShorts, true);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  // 2. SNS 수집기: getInstaKey & slimFeed 직접 호출
  runner.test('SNS Collector: getInstaKey 중복 방지 키 추출 및 slimFeed 플랫폼별 경량화', () => {
    assert.strictEqual(getInstaKey({ shortcode: 'ABC123xyz' }), 'ABC123xyz');
    assert.strictEqual(
      getInstaKey({ link: 'https://www.instagram.com/reel/XYZ987abc/?utm_source=ig_web' }),
      'XYZ987abc'
    );
    assert.strictEqual(getInstaKey({ id: 'insta_101' }), 'insta_101');
    assert.strictEqual(getInstaKey(null), '');

    const slimIg = slimFeed({
      id: 'ig1',
      link: 'https://www.instagram.com/reel/REEL999/',
      desc: '내용 없음',
      thumb: 'https://cdn.example.com/huge.jpg'
    }, 'instagram');
    assert.strictEqual(slimIg.shortcode, 'REEL999');
    assert.strictEqual(slimIg.type, 'reel');
    assert.strictEqual(slimIg.desc, undefined);
    assert.strictEqual(slimIg.thumb, undefined);

    const slimX = slimFeed({
      id: 'x1',
      desc: '트위터 공지',
      link: 'https://x.com/RESCENEofficial/status/x1?utm_source=test'
    }, 'x');
    assert.strictEqual(slimX.id, 'x1');
    assert.strictEqual(slimX.desc, '트위터 공지');
    assert(!slimX.link.includes('utm_source'), '추적 파라미터가 제거되어야 합니다.');

    const slimTt = slimFeed({
      id: 'tt1',
      title: '틱톡 챌린지',
      cover: 'https://cdn.example.com/cover.jpg'
    }, 'tiktok');
    assert.strictEqual(slimTt.thumb, 'https://cdn.example.com/cover.jpg');
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('collectors.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
