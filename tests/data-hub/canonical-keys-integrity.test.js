// tests/data-hub/canonical-keys-integrity.test.js
// Canonical Schedule ID, Media URL 복원, linkedScheduleIds 정규화 무결성 검증

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';
import {
  generateScheduleId,
  getCanonicalScheduleId,
  slimScheduleItem,
  formatMediaUrl,
  extractMediaIdentifier
} from '../../scripts/data-hub/collectors/schedule.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');

export async function run() {
  const runner = new TestRunner('Data Hub - Canonical Keys & Media URL Integrity');
  runner.run();

  // 1. Schedule ID Canonical Format Enforcement by Source
  runner.test('출처(source)가 mnet이면 ID 형태(hex, 숫자, 영문 등)와 무관하게 반드시 mnet_ 접두사 부여', () => {
    const hexItem = { id: '682e02bd6517824a134411c0', title: '팬사인회', source: 'mnet' };
    assert.strictEqual(getCanonicalScheduleId('mnet', hexItem), 'mnet_682e02bd6517824a134411c0');
    assert.strictEqual(generateScheduleId('mnet', hexItem), 'mnet_682e02bd6517824a134411c0');

    const numItem = { id: '998877', title: '음악방송', source: 'mnet' };
    assert.strictEqual(getCanonicalScheduleId('mnet', numItem), 'mnet_998877');
    assert.strictEqual(generateScheduleId('mnet', numItem), 'mnet_998877');

    const eventItem = { eventId: 'event_abc_123', title: '스페셜 스테이지' };
    assert.strictEqual(generateScheduleId('mnet', eventItem), 'mnet_event_abc_123');
  });

  runner.test('출처(source)가 blip이면 scheduleId 또는 id에 blip_ 접두사 부여', () => {
    const blipItem = { scheduleId: 1116119, title: '팝업스토어', source: 'blip' };
    assert.strictEqual(generateScheduleId('blip', blipItem), 'blip_1116119');
    assert.strictEqual(getCanonicalScheduleId('blip', blipItem), 'blip_1116119');

    const blipRawIdItem = { id: '1116119', title: '팝업스토어', source: 'blip' };
    assert.strictEqual(generateScheduleId('blip', blipRawIdItem), 'blip_1116119');
    assert.strictEqual(getCanonicalScheduleId('blip', blipRawIdItem), 'blip_1116119');
  });

  runner.test('출처(source)가 youtube이면 videoId 또는 id에 yt_ 접두사 부여', () => {
    const ytItem = { videoId: '8T0J9NrvxYs', title: '쇼케이스', source: 'youtube' };
    assert.strictEqual(generateScheduleId('youtube', ytItem), 'yt_8T0J9NrvxYs');
    assert.strictEqual(getCanonicalScheduleId('youtube', ytItem), 'yt_8T0J9NrvxYs');
  });

  runner.test('이미 출처 접두사가 부여된 ID(blip_, mnet_, custom_, yt_)는 중복 없이 유지', () => {
    assert.strictEqual(getCanonicalScheduleId('blip', { id: 'blip_1116119' }), 'blip_1116119');
    assert.strictEqual(getCanonicalScheduleId('mnet', { id: 'mnet_682e02bd6517824a134411c0' }), 'mnet_682e02bd6517824a134411c0');
    assert.strictEqual(getCanonicalScheduleId('mnet', { id: 'mnet_998877' }), 'mnet_998877');
    assert.strictEqual(getCanonicalScheduleId('custom', { id: 'custom_240326_8tiybf' }), 'custom_240326_8tiybf');
    assert.strictEqual(getCanonicalScheduleId('youtube', { id: 'yt_8T0J9NrvxYs' }), 'yt_8T0J9NrvxYs');
  });

  // 2. Media URL Formatting & mediaIds Generation
  runner.test('formatMediaUrl은 미디어 ID(yt:, x:, ig:)를 Full URL로 복원', () => {
    assert.strictEqual(formatMediaUrl('yt:8T0J9NrvxYs'), 'https://www.youtube.com/watch?v=8T0J9NrvxYs');
    assert.strictEqual(formatMediaUrl('yt:uuqvKCPYvvE?t=4771'), 'https://www.youtube.com/watch?v=uuqvKCPYvvE&t=4771');
    assert.strictEqual(formatMediaUrl('x:2096843493100708320'), 'https://x.com/i/status/2096843493100708320');
    assert.strictEqual(formatMediaUrl('ig:DJI7pooRaRP'), 'https://www.instagram.com/p/DJI7pooRaRP/');
    assert.strictEqual(formatMediaUrl('https://blip.kr/schedule/1116119'), 'https://blip.kr/schedule/1116119');
  });

  runner.test('slimScheduleItem은 url에 미디어 ID가 들어있어도 Full URL로 복원하고 mediaIds 배열 생성', () => {
    const rawItem = {
      id: 'custom_240326_8tiybf',
      title: 'RESCENE DEBUT SHOWCASE',
      startTime: '2024-03-25T15:00Z',
      url: 'yt:8T0J9NrvxYs'
    };

    const slim = slimScheduleItem(rawItem);
    assert.strictEqual(slim.url, 'https://www.youtube.com/watch?v=8T0J9NrvxYs', 'url must be full url');
    assert(Array.isArray(slim.mediaIds), 'mediaIds must be an array');
    assert.deepStrictEqual(slim.mediaIds, ['yt:8T0J9NrvxYs'], 'mediaIds must contain yt identifier');
  });

  runner.test('message 본문에만 트위터 링크가 있는 경우 extractMediaIdentifier가 정상 추출', () => {
    const msg = '📅 9/15(화) ~ 9/23(수)\n📍 더현대 서울\nhttps://x.com/Withmuu_twt/status/2096843493100708320';
    const mediaId = extractMediaIdentifier(msg);
    assert.strictEqual(mediaId, 'x:2096843493100708320');
  });

  // 3. linkedScheduleIds Canonical Key Integrity & No Orphan Rules
  runner.test('linkedScheduleIds 내에는 표준 Canonical ID만 보존되고 비표준 키는 배제', () => {
    const rawItem = {
      id: 'custom_260721_88df20',
      title: '테스트',
      startTime: '2026-07-21T00:00Z',
      linkedScheduleIds: ['mnet_6a3c8eb65493961cbe898c9e', 'mnet_682e02bd6517824a134411c0', 'invalid_key_without_prefix']
    };

    const slim = slimScheduleItem(rawItem);
    assert(slim.linkedScheduleIds.includes('mnet_6a3c8eb65493961cbe898c9e'));
    assert(slim.linkedScheduleIds.includes('mnet_682e02bd6517824a134411c0'));
    assert(!slim.linkedScheduleIds.includes('invalid_key_without_prefix'));
  });

  runner.test('linkedScheduleIds 내의 비표준 가상 해시 키(mod_*)나 레거시 키는 정제', () => {
    const rawItem = {
      id: 'blip_1116119',
      title: '팝업',
      startTime: '2026-09-14T15:00Z',
      linkedScheduleIds: ['mod_db9f1f5d', 'mod_09511a70', 'blip_1116951']
    };

    const slim = slimScheduleItem(rawItem);
    assert(!slim.linkedScheduleIds.includes('mod_db9f1f5d'), 'mod_ keys must not remain');
    assert(!slim.linkedScheduleIds.includes('mod_09511a70'), 'mod_ keys must not remain');
    assert(slim.linkedScheduleIds.includes('blip_1116951'), 'valid canonical keys must remain');
  });

  // 4. Pipeline Output Transformation Integrity Assertion
  runner.test('slimScheduleItem 변환기는 모든 마스터 항목을 Canonical ID, Full URL, mediaIds, 정규화된 linkedScheduleIds로 변환', () => {
    const masterFile = path.join(ROOT_DIR, 'docs/api/v1/master-schedules.json');
    if (!fs.existsSync(masterFile)) return;

    const data = JSON.parse(fs.readFileSync(masterFile, 'utf8'));
    const rawItems = data.items || data;
    const processedItems = rawItems.map(item => slimScheduleItem(item));

    processedItems.forEach(item => {
      assert(
        /^(blip_|mnet_|yt_|custom_)/.test(item.id),
        `Item ID must be canonical: ${item.id}`
      );

      if (item.url) {
        assert(
          item.url.startsWith('http://') || item.url.startsWith('https://'),
          `Item url must be full http/https: ${item.url}`
        );
        assert(
          !item.url.startsWith('yt:') && !item.url.startsWith('x:') && !item.url.startsWith('ig:'),
          `Item url must not be short media id: ${item.url}`
        );
      }

      if (item.url && (item.url.includes('youtube.com') || item.url.includes('youtu.be') || item.url.includes('instagram.com/p/') || item.url.includes('instagram.com/reel/') || item.url.includes('x.com') || item.url.includes('twitter.com'))) {
        assert(
          Array.isArray(item.mediaIds) && item.mediaIds.length > 0,
          `Item with media URL must have mediaIds array: ${item.id} (${item.url})`
        );
      }

      if (Array.isArray(item.linkedScheduleIds)) {
        item.linkedScheduleIds.forEach(targetId => {
          assert(
            /^(blip_|mnet_|yt_|custom_)/.test(targetId),
            `Linked target ID must be canonical: ${targetId} (in ${item.id})`
          );
        });
      }
    });
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('canonical-keys-integrity.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
