// tests/client/background-runtime.test.js
// background.js 실제 프로덕션 함수 직결 런타임 테스트 (연도별 지연 로드, 304 교착 방어, 폴백, 중복 방지, 다일 알림)

import { TestRunner, assert } from '../test-helper.js';

export async function run() {
  const runner = new TestRunner('Client - Background Runtime (Production Direct)');
  runner.run();

  const prevChrome = globalThis.chrome;
  const prevFetch = globalThis.fetch;

  let storageData = {};
  let notificationsCreated = [];
  let fetchCalls = [];
  let fetchHandler = async () => ({ ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) });

  const resetEnv = (initialStorage = {}) => {
    storageData = { ...initialStorage };
    notificationsCreated = [];
    fetchCalls = [];
  };

  globalThis.chrome = {
    runtime: {
      getManifest: () => ({ version: '1.0.5' }),
      onMessage: { addListener: () => {} },
      onInstalled: { addListener: () => {} },
      onStartup: { addListener: () => {} },
      lastError: null
    },
    storage: {
      local: {
        get: (keys, cb) => {
          const out = {};
          const list = Array.isArray(keys) ? keys : (typeof keys === 'string' ? [keys] : Object.keys(storageData));
          for (const k of list) {
            if (k in storageData) out[k] = storageData[k];
          }
          if (cb) cb(out);
          return Promise.resolve(out);
        },
        set: (items, cb) => {
          Object.assign(storageData, items);
          if (cb) cb();
          return Promise.resolve();
        }
      }
    },
    alarms: {
      create: () => {},
      clear: (_name, cb) => { if (cb) cb(); },
      onAlarm: { addListener: () => {} }
    },
    notifications: {
      create: (id, opts, cb) => {
        notificationsCreated.push({ id, opts });
        if (cb) cb(id);
      },
      onClicked: { addListener: () => {} }
    },
    webRequest: {
      onHeadersReceived: { addListener: () => {} }
    },
    tabs: {
      onUpdated: { addListener: () => {} }
    },
    sidePanel: {
      setPanelBehavior: () => Promise.resolve()
    }
  };

  globalThis.fetch = async (url, opts = {}) => {
    fetchCalls.push({ url: String(url), headers: opts.headers || {} });
    return fetchHandler(String(url), opts);
  };

  const bg = await import('../../remine-helper/background.js');
  const {
    ensureScheduleYearLoaded,
    applyCentralDataToStorage,
    checkDailyScheduleNotification,
    checkUpcomingScheduleAlerts,
    isVideoScheduleItem
  } = bg;

  try {
    await runner.testAsync('ensureScheduleYearLoaded: 캐시 히트 시 네트워크 fetch 0회 및 즉시 반환', async () => {
      resetEnv({
        schedulesMasterUpdatedAt: 'v1',
        schedulesByYear: { 2026: [{ id: 'mnet_1', title: '방송', startTime: '2026-05-01T10:00:00+09:00' }] },
        scheduleYearVersions: { 2026: 'v1' }
      });

      const res = await ensureScheduleYearLoaded(2026, false);
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.cached, true);
      assert.strictEqual(fetchCalls.length, 0);
    });

    await runner.testAsync('ensureScheduleYearLoaded: 마스터 갱신 후 로컬 배열 부재 시 ETag 304 교착 방어 및 본문 재수신', async () => {
      resetEnv({
        schedulesMasterUpdatedAt: 'v2',
        schedulesByYear: {},
        scheduleYearVersions: {},
        scheduleYearEtags: { '2025': '"stale-etag"' },
        activeSchedules: []
      });

      fetchHandler = async (_url, opts) => {
        // effectiveForce=true 여야 If-None-Match가 전송되지 않고 200 본문을 수신함
        assert.strictEqual(opts.headers['If-None-Match'], undefined, '로컬 배열 부재 시 If-None-Match를 보내면 안 됩니다.');
        return {
          ok: true,
          status: 200,
          headers: { get: (k) => (k.toLowerCase() === 'etag' ? '"etag-2025-v2"' : null) },
          json: async () => ({
            year: 2025,
            items: [{ id: 'blip_2025_1', title: '2025 일정', startTime: '2025-08-01T12:00:00+09:00' }]
          })
        };
      };

      const res = await ensureScheduleYearLoaded(2025, false);
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.count, 1);
      assert.strictEqual(storageData.schedulesByYear[2025].length, 1);
      assert.strictEqual(storageData.scheduleYearEtags['2025'], '"etag-2025-v2"');
      assert.strictEqual(storageData.blipSchedules.length, 1);
    });

    await runner.testAsync('ensureScheduleYearLoaded: 로컬 배열 존재 + 304 수신 시 기존 캐시 유지 및 버전 갱신', async () => {
      const existing = [{ id: 'mnet_2025_1', title: '유지 일정', startTime: '2025-09-01T10:00:00+09:00' }];
      resetEnv({
        schedulesMasterUpdatedAt: 'v3',
        schedulesByYear: { 2025: existing },
        scheduleYearVersions: {},
        scheduleYearEtags: { '2025': '"etag-2025-v2"' }
      });

      fetchHandler = async (_url, opts) => {
        assert.strictEqual(opts.headers['If-None-Match'], '"etag-2025-v2"');
        return { ok: false, status: 304, headers: { get: () => null }, json: async () => ({}) };
      };

      const res = await ensureScheduleYearLoaded(2025, false);
      assert.strictEqual(res.success, true);
      assert.strictEqual(res.notModified, true);
      assert.strictEqual(storageData.scheduleYearVersions[2025], 'v3');
    });

    await runner.testAsync('ensureScheduleYearLoaded: Gist 실패 시 Pages 폴백 및 연도 전체 실패 시 schedules.json 폴백', async () => {
      resetEnv({ schedulesMasterUpdatedAt: 'v4', schedulesByYear: {}, activeSchedules: [] });

      fetchHandler = async (url) => {
        if (url.includes('gist.githubusercontent.com') && url.includes('schedules-2024.json')) {
          return { ok: false, status: 500, headers: { get: () => null }, json: async () => ({}) };
        }
        if (url.includes('duckbeginner.github.io') && url.includes('schedules-2024.json')) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => '"pages-2024"' },
            json: async () => ({ year: 2024, items: [{ id: 'blip_2024_1', title: '2024 데뷔', startTime: '2024-03-26T18:00:00+09:00' }] })
          };
        }
        return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
      };

      const resPages = await ensureScheduleYearLoaded(2024, false, true);
      assert.strictEqual(resPages.success, true);
      assert.strictEqual(storageData.blipSchedules[0].id, 'blip_2024_1');

      // 연도 파일 2곳 모두 실패 + fallbackFullIfMissing=true -> schedules.json 폴백
      resetEnv({ schedulesMasterUpdatedAt: 'v5', schedulesByYear: {}, activeSchedules: [] });
      fetchHandler = async (url) => {
        if (url.includes('/schedules.json')) {
          return {
            ok: true,
            status: 200,
            headers: { get: () => '"full-etag"' },
            json: async () => ({ items: [{ id: 'custom_full_1', title: '전체 폴백', startTime: '2026-01-01T10:00:00+09:00' }] })
          };
        }
        return { ok: false, status: 404, headers: { get: () => null }, json: async () => ({}) };
      };

      const resFull = await ensureScheduleYearLoaded(2023, false, true);
      assert.strictEqual(resFull.success, true);
      assert.strictEqual(resFull.fallback, 'full');
      assert.strictEqual(storageData.blipSchedules[0].id, 'custom_full_1');
    });

    await runner.testAsync('ensureScheduleYearLoaded: 동시 중복 호출 시 inFlightYearFetches로 fetch 1회만 수행', async () => {
      resetEnv({ schedulesMasterUpdatedAt: 'v6', schedulesByYear: {}, activeSchedules: [] });
      fetchHandler = async () => {
        await new Promise(r => setTimeout(r, 20));
        return {
          ok: true,
          status: 200,
          headers: { get: () => '"etag-dedup"' },
          json: async () => ({ year: 2026, items: [{ id: 'mnet_dedup', title: '중복방지', startTime: '2026-06-01T10:00:00+09:00' }] })
        };
      };

      const [r1, r2] = await Promise.all([
        ensureScheduleYearLoaded(2026, false),
        ensureScheduleYearLoaded(2026, false)
      ]);
      assert.strictEqual(r1.success, true);
      assert.strictEqual(r2.success, true);
      assert.strictEqual(fetchCalls.length, 1);
    });

    await runner.testAsync('applyCentralDataToStorage: 데이터 동일 시 스토리지 전체 재기록 생략, 변경 시 ETag 초기화 및 현재 연도 로드', async () => {
      const samplePayload = {
        _newEtag: '"core-etag-2"',
        updatedAt: '2026-12-05T10:00:00Z',
        youtube: { isLive: false, liveInfo: null, officialVideos: [{ id: 'v1' }], playlistVideos: [], woniVideos: [] },
        schedules: {
          activeItems: [{ id: 'mnet_a1', title: '활성 일정', startTime: '2026-12-05T18:00:00+09:00' }],
          availableYears: [2025, 2026],
          masterUpdatedAt: 'm-v1'
        },
        sns: { x: [], instagram: [], tiktok: [] },
        metadata: null
      };

      // 1) 이미 동일 데이터 + 동일 masterUpdatedAt이면 불필요한 전체 쓰기 스킵
      resetEnv({
        latestVideos: [{ id: 'v1' }],
        officialPlaylistVideos: [],
        woniVideos: [],
        isLive: false,
        isLiveStreaming: false,
        liveVideoInfo: null,
        activeSchedules: samplePayload.schedules.activeItems,
        xFeeds: [],
        instaFeeds: [],
        tiktokFeeds: [],
        serverMetadata: null,
        blipSchedules: samplePayload.schedules.activeItems,
        schedulesMasterUpdatedAt: 'm-v1',
        userSettings: { notifications: { enabled: false } }
      });
      await applyCentralDataToStorage(samplePayload, false);
      assert.strictEqual(storageData.centralCoreEtag, '"core-etag-2"');
      assert.strictEqual(storageData.availableScheduleYears, undefined, '변경 없을 때는 무거운 키를 다시 쓰지 않아야 함');

      // 2) masterUpdatedAt 변경 시 scheduleYearEtags 초기화 + availableScheduleYears 저장
      resetEnv({
        blipSchedules: [{ id: 'old' }],
        schedulesMasterUpdatedAt: 'm-v1',
        scheduleYearEtags: { '2025': '"old-2025"' },
        userSettings: { notifications: { enabled: false } }
      });
      fetchHandler = async () => ({
        ok: true,
        status: 200,
        headers: { get: () => '"new-2026"' },
        json: async () => ({ year: 2026, items: samplePayload.schedules.activeItems })
      });
      await applyCentralDataToStorage({ ...samplePayload, schedules: { ...samplePayload.schedules, masterUpdatedAt: 'm-v2' } }, false);
      await new Promise(r => setTimeout(r, 20));
      assert.deepStrictEqual(storageData.availableScheduleYears, [2025, 2026]);
      assert.strictEqual(storageData.scheduleYearEtags['2025'], undefined, '타 연도 구버전 ETag는 초기화되어야 합니다.');
      assert.strictEqual(storageData.scheduleYearEtags['2026'], '"new-2026"', '현재 연도 새 ETag만 저장되어야 합니다.');
    });

    await runner.test('checkDailyScheduleNotification & checkUpcomingScheduleAlerts: 다일 진행 일정 포함 및 영상 제외/중복 차단', () => {
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const toLocalIso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:00`;

      const yesterday = new Date(now.getTime() - 86400000);
      const tomorrow = new Date(now.getTime() + 86400000);
      const soon = new Date(now.getTime() + 15 * 60000);

      resetEnv({
        userSettings: { notifications: { enabled: true, schedule: true, dailyScheduleTime: '00:00' } },
        notifiedScheduleIds: {}
      });

      const dailyList = [
        { id: 'mnet_ongoing', title: '오늘 진행 중 팝업', startTime: toLocalIso(yesterday), endTime: toLocalIso(tomorrow), typeText: '행사' },
        { id: 'blip_today', title: '오늘 예정 음악방송', startTime: toLocalIso(now), isAllday: true, typeText: '방송' },
        { id: 'yt_skip_daily', title: '공식 영상', startTime: toLocalIso(now), typeText: '영상' }
      ];
      const upcomingList = [
        { id: 'mnet_ongoing', title: '오늘 진행 중 팝업', startTime: toLocalIso(yesterday), endTime: toLocalIso(tomorrow), typeText: '행사' },
        { id: 'blip_soon', title: '곧 시작하는 음악방송', startTime: toLocalIso(soon), typeText: '방송' },
        { id: 'yt_skip', title: '공식 영상', startTime: toLocalIso(soon), typeText: '영상' }
      ];

      assert.strictEqual(isVideoScheduleItem(upcomingList[2]), true);
      assert.strictEqual(isVideoScheduleItem(dailyList[0]), false);

      checkDailyScheduleNotification(dailyList);
      assert.strictEqual(notificationsCreated.length, 1, '오늘 알림 1회 발송');
      assert(notificationsCreated[0].opts.title.includes('오늘 2개의 일정이 있습니다'), '진행 중인 다일 일정(1건) + 오늘 시작 일정(1건) 총 2건이 포함되고 영상은 제외되어야 함');
      assert(!notificationsCreated[0].opts.message.includes('공식 영상'), '영상 일정은 제외되어야 함');

      // 같은 날 재호출 시 중복 발송 차단
      checkDailyScheduleNotification(dailyList);
      assert.strictEqual(notificationsCreated.length, 1);

      // 임박 알림 검증
      notificationsCreated = [];
      checkUpcomingScheduleAlerts(upcomingList);
      assert.strictEqual(notificationsCreated.length, 1, '15분 뒤 일반 일정 1건 임박 알림 발송');
      assert(notificationsCreated[0].opts.message.includes('곧 시작하는 음악방송'));
      // 동일 ID 재호출 시 중복 발송 차단
      checkUpcomingScheduleAlerts(upcomingList);
      assert.strictEqual(notificationsCreated.length, 1);
    });
  } finally {
    globalThis.chrome = prevChrome;
    globalThis.fetch = prevFetch;
  }

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('background-runtime.test.js')) {
  run().then(res => {
    if (!res.isSuccess) process.exit(1);
  });
}
