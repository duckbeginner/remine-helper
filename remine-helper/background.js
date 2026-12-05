import { parseSafeDate, cleanDisplayTitle, decodeHtmlEntities } from './common/modules/utils.js';
import { buildYearScheduleUrls, mergeYearSchedules } from './common/modules/schedule-store.js';

// =========================================================================
// 환경 감지 & 콘솔 로깅 제어 (로컬 개발/테스트 모드에서만 console.log 활성화)
// =========================================================================
(function initConsoleGuard() {
  const isDev = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest && !('update_url' in chrome.runtime.getManifest());
  if (!isDev) {
    const noop = () => {};
    console.log = noop;
    console.info = noop;
    console.debug = noop;
    console.warn = noop;
  }
})();

// =========================================================================
// 크로스 브라우저 비동기 스토리지 래퍼 (Chrome MV3 Promise & Firefox MV2 Callback 호환)
// =========================================================================
async function safeStorageGet(keys) {
  if (typeof browser !== 'undefined' && browser.storage && browser.storage.local) {
    try {
      const res = await browser.storage.local.get(keys);
      return res || {};
    } catch (_e) { }
  }
  return new Promise((resolve) => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.get(keys, (res) => {
        resolve(res || {});
      });
    } else {
      resolve({});
    }
  });
}

async function safeStorageSet(items) {
  if (typeof browser !== 'undefined' && browser.storage && browser.storage.local) {
    try {
      return await browser.storage.local.set(items);
    } catch (_e) { }
  }
  return new Promise((resolve) => {
    if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
      chrome.storage.local.set(items, () => {
        resolve();
      });
    } else {
      resolve();
    }
  });
}

const OFFICIAL_CHANNEL_ID = "UCtKtCiaWRz-d3EZn2xd1mdA";

// Firefox/older browsers에서 DNR 대신 webRequest로 CSP를 조정하는 처리
const FIREFOX_FRAME_ANCESTORS = "frame-ancestors https: http: moz-extension:";
const CSP_URL_PATTERNS = [
  "*://*.mnetplus.world/*",
  "*://adam-yam.github.io/*",
  "*://clip.naver.com/*"
];

function updateResponseCspHeaders(details) {
  const responseHeaders = details.responseHeaders || [];
  let found = false;

  const modifiedHeaders = responseHeaders.map((header) => {
    if (header.name && header.name.toLowerCase() === "content-security-policy") {
      found = true;
      return { ...header, value: FIREFOX_FRAME_ANCESTORS };
    }
    return header;
  });

  if (!found) {
    modifiedHeaders.push({ name: "content-security-policy", value: FIREFOX_FRAME_ANCESTORS });
  }

  return { responseHeaders: modifiedHeaders };
}

try {
  if (chrome.webRequest && chrome.webRequest.onHeadersReceived && CSP_URL_PATTERNS && CSP_URL_PATTERNS.length > 0) {
    chrome.webRequest.onHeadersReceived.addListener(
      updateResponseCspHeaders,
      { urls: CSP_URL_PATTERNS, types: ["sub_frame"] },
      ["blocking", "responseHeaders"]
    );
  }
} catch (e) {
  console.warn('onHeadersReceived listener registration failed:', e && e.message);
}

// 브라우저 툴바 액션 클릭 및 사이드바/사이드패널 동작 설정
chrome.runtime.onInstalled.addListener(() => {
  if (typeof chrome !== 'undefined' && chrome.sidePanel && typeof chrome.sidePanel['setPanelBehavior'] === 'function') {
    chrome.sidePanel['setPanelBehavior']({ openPanelOnActionClick: true })
      .catch((error) => console.error(error));
  }
});

// Firefox 등에서 툴바 아이콘 클릭 시 사이드바 열기 지원
const actionApi = (typeof chrome !== 'undefined' && (chrome.action || chrome.browserAction)) || (typeof browser !== 'undefined' && (browser.action || browser.browserAction));
const sidebarApi = (typeof browser !== 'undefined' && browser.sidebarAction) || (typeof chrome !== 'undefined' && chrome.sidebarAction);

if (actionApi && actionApi.onClicked && sidebarApi && sidebarApi.open) {
  actionApi.onClicked.addListener(() => {
    try {
      sidebarApi.open();
    } catch (e) {
      console.warn('Failed to open sidebar:', e);
    }
  });
}

function setupRefreshAlarms(intervalMinutes = 15) {
  const period = Math.max(Number(intervalMinutes) || 15, 1);
  // Chrome Alarms API: create는 이름이 같으면 기존 알람을 자동으로 즉시 교체(replace)함
  // delayInMinutes를 함께 지정하여 첫 알람 발화 시점을 안정적으로 보장
  chrome.alarms.create("refreshData", {
    delayInMinutes: period,
    periodInMinutes: period
  });
  chrome.alarms.create("fetchSocialFeeds", {
    delayInMinutes: Math.max(period, 30),
    periodInMinutes: Math.max(period, 30)
  });
}

// 당일 종합 스케줄 정밀 알람 설정 (설정된 시각 정각에 정확히 발화)
function setupDailyScheduleAlarm(dailyTimeStr = "09:00") {
  const [targetHour, targetMinute] = (dailyTimeStr || "09:00").split(':').map(val => parseInt(val, 10) || 0);
  const now = new Date();
  let target = new Date(now.getFullYear(), now.getMonth(), now.getDate(), targetHour, targetMinute, 0, 0);

  // 만약 오늘의 지정 시각이 이미 지났다면 다음 날로 예약
  if (now.getTime() >= target.getTime()) {
    target.setDate(target.getDate() + 1);
  }

  const when = target.getTime();
  chrome.alarms.create("dailyScheduleAlarm", {
    when: when,
    periodInMinutes: 24 * 60 // 24시간마다 정각에 반복
  });
  console.log(`⏰ [Alarm] 당일 스케줄 정밀 알람 예약 완료: ${target.toLocaleString()} (주기: 24시간)`);
}

function initBackgroundAlarms() {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(['userSettings'], (res) => {
      const settings = (res && res.userSettings) || {};
      const refreshMin = settings.refreshInterval || 15;
      const dailyTime = (settings.notifications && settings.notifications.dailyScheduleTime) || "09:00";
      setupRefreshAlarms(refreshMin);
      setupDailyScheduleAlarm(dailyTime);
    });
  } else {
    setupRefreshAlarms(15);
    setupDailyScheduleAlarm("09:00");
  }
}

// 서비스 워커 기동 시 최상위 레벨에서 알람 상태 즉시 보장
initBackgroundAlarms();

let lastBackgroundRefreshTime = 0;
let backgroundRefreshPromise = null;

// 초기 로컬 데이터 부재 시(설치 직후 또는 브라우저 재기동 시) 즉시 1회 백그라운드 데이터 동기화 보장
(async function checkInitialDataOnStartup() {
  try {
    const data = await safeStorageGet(['latestVideos', 'blipSchedules', 'activeSchedules']);
    const hasData = (data.latestVideos && data.latestVideos.length > 0) ||
                    (data.blipSchedules && data.blipSchedules.length > 0) ||
                    (data.activeSchedules && data.activeSchedules.length > 0);
    if (!hasData) {
      console.log("⚡ [Startup] 초기 로컬 데이터 없음 -> 즉시 백그라운드 데이터 동기화 시작");
      executeAllBackgroundRefreshes(true);
    }
  } catch (_e) {
    executeAllBackgroundRefreshes(true);
  }
})();

chrome.runtime.onInstalled.addListener(() => {
  executeAllBackgroundRefreshes();
  initBackgroundAlarms();
});

if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.onStartup) {
  chrome.runtime.onStartup.addListener(() => {
    initBackgroundAlarms();
  });
}

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === "refreshData" || alarm.name === "fetchSocialFeeds") {
    executeAllBackgroundRefreshes();
  } else if (alarm.name === "dailyScheduleAlarm") {
    console.log("⏰ [Alarm] dailyScheduleAlarm 정각 발화 -> 당일 일정 브리핑 알림 실행");
    chrome.storage.local.get(['blipSchedules', 'activeSchedules'], (res) => {
      const currentList = (res && (res.blipSchedules || res.activeSchedules)) || [];
      if (currentList.length > 0) {
        checkDailyScheduleNotification(currentList);
      }
    });
  }
});

// =========================================================================
// 공통 유틸리티는 common/modules/utils.js (SSOT)에서 import하여 사용합니다.
// =========================================================================

// =========================================================================
// 알림 전송 및 알림 클릭 이벤트 라우팅
// =========================================================================
function sendNotification(title, message, category = 'all', iconUrl = null, notificationId = null, callback = null) {
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(['userSettings'], (res) => {
      const noti = res && res.userSettings && res.userSettings.notifications;
      if (noti) {
        if (noti.enabled === false) { if (callback) callback(false, "알림 마스터 OFF"); return; }
        if (category === 'youtube' && noti.youtube === false) { if (callback) callback(false, "유튜브 알림 OFF"); return; }
        if (category === 'live' && noti.live === false) { if (callback) callback(false, "라이브 알림 OFF"); return; }
        if (category === 'schedule' && noti.schedule === false) { if (callback) callback(false, "스케줄 알림 OFF"); return; }
      }
      if (chrome.notifications && chrome.notifications.create) {
        const defaultLogo = 'icons/logo128.png';
        const hasValidCustomImage = typeof iconUrl === 'string' && iconUrl.trim().length > 0 && iconUrl !== defaultLogo;
        const isDev = typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.getManifest && !('update_url' in chrome.runtime.getManifest());
        const displayTitle = isDev ? `[DEV] ${title}` : title;

        const notiOptions = {
          type: hasValidCustomImage ? "image" : "basic",
          iconUrl: defaultLogo,
          title: displayTitle,
          message: message,
          priority: 2
        };

        if (hasValidCustomImage) {
          notiOptions.imageUrl = iconUrl;
        }

        const finalNotiId = notificationId || (category === 'schedule' ? `sched_${Date.now()}` : (category === 'youtube' ? `yt_${Date.now()}` : `noti_${Date.now()}`));

        chrome.notifications.create(finalNotiId, notiOptions, (id) => {
          if (chrome.runtime.lastError) {
            chrome.notifications.create(finalNotiId, {
              type: "basic",
              iconUrl: defaultLogo,
              title: displayTitle,
              message: message,
              priority: 2
            }, (fallbackId) => {
              void chrome.runtime.lastError;
              if (callback) callback(true, fallbackId || finalNotiId);
            });
          } else {
            if (callback) callback(true, id || finalNotiId);
          }
        });
      } else {
        if (callback) callback(false, "chrome.notifications not available");
      }
    });
  } else {
    if (callback) callback(false, "chrome.storage not available");
  }
}

chrome.notifications.onClicked.addListener((notificationId) => {
  chrome.notifications.clear(notificationId);
  if (!notificationId) return;

  const isYoutube = notificationId.startsWith('yt_') ||
    notificationId.startsWith('live_') ||
    (!notificationId.startsWith('sched_') && !notificationId.includes('schedule') && /^[a-zA-Z0-9_-]{11}$/.test(notificationId));

  if (isYoutube) {
    let targetVideoId = notificationId;
    if (targetVideoId.startsWith('yt_')) targetVideoId = targetVideoId.replace('yt_', '');
    else if (targetVideoId.startsWith('live_')) targetVideoId = targetVideoId.replace('live_', '');

    chrome.storage.local.get(['viewedVideoIds'], (res) => {
      const viewed = res.viewedVideoIds || {};
      viewed[targetVideoId] = Date.now();
      chrome.storage.local.set({ viewedVideoIds: viewed });
    });

    if (targetVideoId.startsWith('http')) {
      chrome.tabs.create({ url: targetVideoId });
      return;
    }

    chrome.tabs.query({ url: '*://*.youtube.com/watch?v=' + targetVideoId + '*' }, function (tabs) {
      if (tabs && tabs.length > 0) {
        chrome.tabs.update(tabs[0].id, { active: true });
      } else {
        chrome.tabs.create({
          url: 'https://www.youtube.com/watch?v=' + targetVideoId
        });
      }
    });
    return;
  }

  if (typeof chrome !== 'undefined' && chrome.tabs) {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      const currentTab = tabs && tabs[0];
      if (currentTab && chrome.sidePanel && chrome.sidePanel.open) {
        chrome.sidePanel.open({ windowId: currentTab.windowId }).catch(() => {
          chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
        });
      } else {
        chrome.tabs.create({ url: chrome.runtime.getURL('dashboard.html') });
      }
    });
  }
});

// 브라우저 탭에서 사용자가 직접 유튜브 영상을 열었을 때 실시간 감지
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  const targetUrl = changeInfo.url || tab.url;
  if (!targetUrl) return;

  let videoId = null;
  if (targetUrl.includes('youtube.com/watch')) {
    const match = targetUrl.match(/[?&]v=([^&#]+)/);
    if (match) videoId = match[1];
  } else if (targetUrl.includes('youtube.com/shorts/')) {
    const match = targetUrl.match(/youtube\.com\/shorts\/([^?&#/]+)/);
    if (match) videoId = match[1];
  } else if (targetUrl.includes('youtu.be/')) {
    const match = targetUrl.match(/youtu\.be\/([^?&#/]+)/);
    if (match) videoId = match[1];
  }

  if (videoId) {
    chrome.storage.local.get(['viewedVideoIds'], (res) => {
      const viewed = res.viewedVideoIds || {};
      if (!viewed[videoId]) {
        viewed[videoId] = Date.now();
        chrome.storage.local.set({ viewedVideoIds: viewed });
      }
    });
  }
});

// =========================================================================
// 스케줄 알림 검사 (당일 종합 요약 & 임박 알림)
// =========================================================================

// 스케줄 항목이 유튜브 VOD/자체예능/티저 등 '영상 공개' 일정인지 판별
function isVideoScheduleItem(item) {
  if (!item) return false;

  // 1. 방송(음악방송 본방/사전녹화 등), 라디오, 행사, 공연, 팬사인회는 제외하지 않음 (순수 스케줄)
  if (item.typeText === "방송" || item.typeText === "라디오" || item.typeText === "행사" || item.typeText === "공연" || item.typeText === "팬사인회") {
    // 단, 음악방송 직캠/풀캠/쇼츠는 영상으로 분류
    if (/직캠|풀캠|페이스캠|입덕직캠|안방1열|#shorts|#쇼츠|\/shorts\//i.test(item.title || '')) {
      return true;
    }
    return false;
  }

  // 2. 순수 영상 카테고리
  if (item.typeText === "영상") return true;

  const title = item.title || "";

  // 3. 제목 머릿말에 [영상], [공식 영상], [🎬] 등이 붙은 경우
  if (/^\[(?:영상|공식\s*영상|🎬)\]/i.test(title)) return true;
  if (/^\[🐦\]\s*\[🎬\]/i.test(title)) return true;

  // 4. 직캠, 쇼츠, 티저, 브이로그 패턴
  if (/직캠|풀캠|페이스캠|입덕직캠|안방1열|#shorts|#쇼츠|\/shorts\//i.test(title)) return true;
  if (/Teaser|티저|vlog|브이로그/i.test(title)) {
    if (!/뮤직뱅크|인기가요|엠카운트다운|음악중심|더쇼|쇼챔피언/.test(title)) return true;
  }

  // 5. 유튜브 URL이 포함된 자체 VOD 일정
  if (item.url && (item.url.includes("youtube.com/watch") || item.url.includes("youtu.be/"))) {
    if (item.channel === "RESCENE" || item.typeId === 1) {
      if (!/뮤직뱅크|인기가요|엠카운트다운|음악중심|더쇼|쇼챔피언|KBS|MBC|SBS|Mnet|JTBC/.test(title)) return true;
    }
  }

  return false;
}

function checkDailyScheduleNotification(schedules) {
  if (!Array.isArray(schedules) || schedules.length === 0) return;

  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  chrome.storage.local.get(['lastScheduleNotiDate', 'userSettings'], (res) => {
    const lastNotiDate = res && res.lastScheduleNotiDate;
    if (lastNotiDate === todayStr) return;

    const notiSettings = (res && res.userSettings && res.userSettings.notifications) || {};
    if (notiSettings.enabled === false || notiSettings.schedule === false) return;

    const targetTimeStr = notiSettings.dailyScheduleTime || "09:00";
    const [targetHour, targetMinute] = targetTimeStr.split(':').map(val => parseInt(val, 10) || 0);
    const targetDate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), targetHour, targetMinute, 0);

    if (now.getTime() < targetDate.getTime()) {
      return;
    }

    // 영상 일정을 제외한 순수 스케줄만 필터링 (오늘 시작 + 오늘 진행 중인 다일 일정 포함)
    const toLocalYmd = (dateObj) => `${dateObj.getFullYear()}-${String(dateObj.getMonth() + 1).padStart(2, '0')}-${String(dateObj.getDate()).padStart(2, '0')}`;
    const todaySchedules = schedules.filter(item => {
      if (isVideoScheduleItem(item)) return false;
      const d = parseSafeDate(item.startTime);
      if (!d) return false;
      const startDateStr = toLocalYmd(d);
      if (startDateStr === todayStr) return true;
      const endD = item.endTime ? parseSafeDate(item.endTime) : null;
      if (!endD) return false;
      const endDateStr = toLocalYmd(endD);
      return startDateStr <= todayStr && endDateStr >= todayStr;
    });

    if (todaySchedules.length === 0) return;

    todaySchedules.sort((a, b) => {
      const dA = a.startTime ? parseSafeDate(a.startTime) : null;
      const dB = b.startTime ? parseSafeDate(b.startTime) : null;
      const tA = dA ? dA.getTime() : 0;
      const tB = dB ? dB.getTime() : 0;
      return tA - tB;
    });

    const nowMs = now.getTime();
    const remainingSchedules = [];
    const pastSchedules = [];

    todaySchedules.forEach(item => {
      if (item.isAllday || !item.startTime || !item.startTime.includes('T')) {
        remainingSchedules.push(item);
      } else {
        const d = parseSafeDate(item.startTime);
        if (!d) return;
        const itemTimeMs = d.getTime();
        if (itemTimeMs >= nowMs) {
          remainingSchedules.push(item);
        } else {
          pastSchedules.push(item);
        }
      }
    });

    const totalCount = todaySchedules.length;
    let notiTitle = `📅 [RESCENE] 오늘 ${totalCount}개의 일정이 있습니다!`;
    let notiMessage = '';

    if (remainingSchedules.length > 0) {
      const firstRem = remainingSchedules[0];
      const dFirst = parseSafeDate(firstRem.startTime);
      const timeStr = firstRem.isAllday || !firstRem.startTime.includes('T') || !dFirst ? '종일' : dFirst.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      notiMessage = `다가오는 일정: [${timeStr}] ${cleanDisplayTitle(firstRem.title, 25)}`;
      if (remainingSchedules.length > 1) {
        notiMessage += ` 외 ${remainingSchedules.length - 1}건`;
      }
    } else {
      notiTitle = `📅 [RESCENE] 오늘 예정된 모든 일정이 완료되었습니다.`;
      const lastPast = pastSchedules[pastSchedules.length - 1];
      notiMessage = `최근 완료: ${cleanDisplayTitle(lastPast.title, 30)} (총 ${totalCount}건 완료)`;
    }

    sendNotification(notiTitle, notiMessage, 'schedule', null, `sched_daily_${todayStr}`, (success) => {
      if (success) {
        chrome.storage.local.set({ lastScheduleNotiDate: todayStr });
      }
    });
  });
}

function checkUpcomingScheduleAlerts(schedules = []) {
  if (!Array.isArray(schedules) || schedules.length === 0) return;

  const now = Date.now();
  const thirtyMinutesMs = 30 * 60 * 1000;

  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    chrome.storage.local.get(['notifiedScheduleIds'], (res) => {
      const notifiedMap = res && res.notifiedScheduleIds ? res.notifiedScheduleIds : {};
      let hasNewNotification = false;

      schedules.forEach(item => {
        // 영상 일정은 임박 알림에서도 제외 (신규 영상 업로드 알림에서 처리)
        if (!item.startTime || item.isAllday || isVideoScheduleItem(item)) return;
        const d = parseSafeDate(item.startTime);
        if (!d) return;
        const startTimeMs = d.getTime();
        const diffMs = startTimeMs - now;

        if (diffMs > 0 && diffMs <= thirtyMinutesMs) {
          const id = item.id || `${item.title}_${item.startTime}`;
          const legacyKey = `${item.title}_${item.startTime}`;
          if (!notifiedMap[id] && !notifiedMap[legacyKey]) {
            notifiedMap[id] = now;
            notifiedMap[legacyKey] = now;
            hasNewNotification = true;

            const minutesLeft = Math.max(1, Math.round(diffMs / 60000));
            const cleanTitle = cleanDisplayTitle(item.title);
            sendNotification(
              `⏰ [스케줄 임박] ${minutesLeft}분 후 시작 예정!`,
              `${cleanTitle}\n📅 시작 시간: ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`,
              'schedule',
              null,
              `sched_upcoming_${id}`
            );
          }
        }
      });

      if (hasNewNotification) {
        const oneDayMs = 24 * 60 * 60 * 1000;
        Object.keys(notifiedMap).forEach(key => {
          if (now - notifiedMap[key] > oneDayMs) {
            delete notifiedMap[key];
          }
        });
        chrome.storage.local.set({ notifiedScheduleIds: notifiedMap });
      }
    });
  }
}

// =========================================================================
// 신규 영상 & 라이브 알림 검사 (Central Hub 데이터 기반)
// =========================================================================
function checkNewVideosAndNotify(videos = []) {
  if (!Array.isArray(videos) || videos.length === 0) return;

  chrome.storage.local.get(["notifiedVideoIds", "viewedVideoIds"], (result) => {
    let notifiedMap = result.notifiedVideoIds || {};
    const viewedMap = result.viewedVideoIds || {};
    let hasNewNotification = false;

    // 첫 실행 시 폭탄 알림 방지: notifiedVideoIds가 없으면 최신 영상들을 이미 알림된 것으로 마킹
    if (!result.notifiedVideoIds) {
      videos.slice(0, 10).forEach(v => {
        notifiedMap[v.id] = Date.now();
      });
      chrome.storage.local.set({ notifiedVideoIds: notifiedMap });
      return;
    }

    // 신규 공식 VOD 알림 (상위 3개 대상)
    videos.slice(0, 3).forEach((video) => {
      if (!video.isLive && !notifiedMap[video.id] && !viewedMap[video.id]) {
        notifiedMap[video.id] = Date.now();
        hasNewNotification = true;
        sendNotification(
          "🔔 [RESCENE] 새로운 공식 유튜브 영상 업로드!",
          video.title,
          'youtube',
          video.thumbnail || null,
          video.id
        );
      }
    });

    if (hasNewNotification) {
      const thirtyDaysMs = 30 * 24 * 60 * 60 * 1000;
      const now = Date.now();
      Object.keys(notifiedMap).forEach(key => {
        if (now - notifiedMap[key] > thirtyDaysMs) {
          delete notifiedMap[key];
        }
      });
      chrome.storage.local.set({ notifiedVideoIds: notifiedMap });
    }
  });
}

function checkLiveAndNotify(liveInfo) {
  if (!liveInfo || !liveInfo.id) return;

  chrome.storage.local.get(['liveNotificationHistory', 'userSettings'], (res) => {
    const settings = res.userSettings || {};
    if (settings.notifyLive !== false) {
      const notiHistory = res.liveNotificationHistory || {};
      const key = `live_${liveInfo.id}`;
      const now = Date.now();
      if (!notiHistory[key] || (now - notiHistory[key] > 12 * 60 * 60 * 1000)) {
        sendNotification(
          "🔴 RESCENE 유튜브 라이브 시작!",
          liveInfo.title || "지금 RESCENE 공식 유튜브 라이브가 진행 중입니다!",
          "live",
          liveInfo.thumbnail || "icons/rescene-logo.png",
          key
        );
        notiHistory[key] = now;
        chrome.storage.local.set({ liveNotificationHistory: notiHistory });
      }
    }
  });
}


// 0초 딜레이 초고속 공식 유튜브 RSS & 라이브 직접 감지 엔진 (알림 전용)
async function checkDirectYouTubeUpdates() {
  try {
    // 1. 공식 채널 RSS 초경량 직접 조회 (약 3KB)
    const rssUrl = `https://www.youtube.com/feeds/videos.xml?channel_id=${OFFICIAL_CHANNEL_ID}&_t=${Date.now()}`;
    const rssRes = await fetch(rssUrl, { cache: 'no-cache' });
    if (rssRes.ok) {
      const xmlText = await rssRes.text();
      const entryRegex = /<entry>([\s\S]*?)<\/entry>/g;
      let match;
      const parsedVideos = [];

      while ((match = entryRegex.exec(xmlText)) !== null) {
        const entry = match[1];
        const vidMatch = entry.match(/<yt:videoId>([^<]+)<\/yt:videoId>/) || entry.match(/<id>[^<]*?video:([^<]+)<\/id>/);
        const titleMatch = entry.match(/<title>([^<]+)<\/title>/);
        const pubMatch = entry.match(/<published>([^<]+)<\/published>/);

        if (vidMatch && titleMatch) {
          const vid = vidMatch[1].trim();
          const title = decodeHtmlEntities(titleMatch[1].trim());
          parsedVideos.push({
            id: vid,
            title: title,
            publishedAt: pubMatch ? pubMatch[1].trim() : new Date().toISOString(),
            thumbnail: `https://img.youtube.com/vi/${vid}/hqdefault.jpg`,
            url: `https://www.youtube.com/watch?v=${vid}`,
            isLive: false
          });
        }
      }

      if (parsedVideos.length > 0) {
        // 신규 VOD 알림 검사 (notifiedVideoIds 맵과 자동 대조하여 신규 영상 즉시 알림)
        checkNewVideosAndNotify(parsedVideos);
      }
    }
  } catch (err) {
    console.warn("⚠️ [Direct YouTube] RSS 직접 조회 실패:", err);
  }

  try {
    // 2. 공식 유튜브 라이브 온에어 직접 감지
    const liveRes = await fetch(`https://www.youtube.com/@RESCENE_official/live?_t=${Date.now()}`, { cache: 'no-cache' });
    if (liveRes.ok) {
      const liveHtml = await liveRes.text();
      if (liveHtml.includes('"isLiveNow":true') || liveHtml.includes('"isLive":true')) {
        let liveVideoId = null;
        const ogUrlMatch = liveHtml.match(/<meta property="og:url" content="([^"]+)"/i);
        if (ogUrlMatch) {
          const vMatch = ogUrlMatch[1].match(/[?&]v=([^&#]+)/);
          if (vMatch) liveVideoId = vMatch[1];
        }
        if (!liveVideoId) {
          const vIdMatch = liveHtml.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
          if (vIdMatch) liveVideoId = vIdMatch[1];
        }

        let liveTitle = "지금 RESCENE 공식 유튜브 라이브가 진행 중입니다!";
        const titleMatch = liveHtml.match(/<meta name="title" content="([^"]+)"/i) || liveHtml.match(/<title>([^<]+)<\/title>/i);
        if (titleMatch) {
          liveTitle = decodeHtmlEntities(titleMatch[1].replace(/ - YouTube$/i, '').trim());
        }

        const liveInfo = {
          id: liveVideoId || `live_${Date.now()}`,
          title: liveTitle,
          url: liveVideoId ? `https://www.youtube.com/watch?v=${liveVideoId}` : 'https://www.youtube.com/@RESCENE_official/live',
          thumbnail: liveVideoId ? `https://img.youtube.com/vi/${liveVideoId}/hqdefault.jpg` : 'icons/rescene-logo.png'
        };

        checkLiveAndNotify(liveInfo);

        // UI 라이브 배너 즉시 반영을 위한 경량 플래그 업데이트
        chrome.storage.local.set({
          isLive: true,
          isLiveStreaming: true,
          liveVideoInfo: liveInfo
        });
      }
    }
  } catch (err) {
    console.warn("⚠️ [Direct YouTube] 라이브 직접 확인 실패:", err);
  }
}

// =========================================================================
// 중앙 데이터 허브 (Central Data Hub) 연동 엔진
// =========================================================================
const CENTRAL_CORE_URLS = [
  "https://gist.githubusercontent.com/duckbeginner/44b49b328233ef6157499debe03f165c/raw/core.json",
  "https://duckbeginner.github.io/remine-helper/api/v1/core.json"
];

const CENTRAL_SCHEDULES_URLS = [
  "https://gist.githubusercontent.com/duckbeginner/44b49b328233ef6157499debe03f165c/raw/schedules.json",
  "https://duckbeginner.github.io/remine-helper/api/v1/schedules.json"
];

// 1계층: 초경량 core.json 다운로드 (단 20~25 KB, 5분 고속 동기화, ETag 304 조건부 캐싱 지원)
async function fetchFromCentralDataHub(force = false) {
  let savedEtag = null;
  if (!force) {
    const local = await safeStorageGet(['centralCoreEtag']);
    savedEtag = local && local.centralCoreEtag;
  }

  for (const baseUrl of CENTRAL_CORE_URLS) {
    try {
      const url = `${baseUrl}?_t=${Date.now()}`;
      const headers = {
        'Cache-Control': 'no-cache, no-store, must-revalidate',
        'Pragma': 'no-cache'
      };
      if (savedEtag) {
        headers['If-None-Match'] = savedEtag;
      }
      const res = await fetch(url, { headers, cache: 'no-store' });

      // 304 Not Modified: 원격 데이터에 변경 없음 (전송량 0바이트)
      if (res.status === 304) {
        return { notModified: true };
      }

      if (!res.ok) continue;

      const newEtag = res.headers.get('etag');
      const data = await res.json();
      if (data && data.youtube) {
        if (newEtag) {
          data._newEtag = newEtag;
        }
        return data;
      }
    } catch (e) {
      // 다음 엔드포인트 시도
    }
  }
  return null;
}

const inFlightYearFetches = new Map();

// 2계층(연도 분할): 특정 연도 schedules-{YYYY}.json 온디맨드 로드 (ETag 조건부 캐싱 지원)
async function fetchYearSchedules(year, force = false) {
  const urls = buildYearScheduleUrls(year);
  if (urls.length === 0) return null;

  let savedEtag = null;
  if (!force) {
    const local = await safeStorageGet(['scheduleYearEtags']);
    savedEtag = local?.scheduleYearEtags?.[String(year)] || null;
  }

  for (const baseUrl of urls) {
    try {
      const url = `${baseUrl}?_t=${Date.now()}`;
      const headers = {};
      if (savedEtag) {
        headers['If-None-Match'] = savedEtag;
      }
      const res = await fetch(url, { headers, cache: 'no-cache' });

      if (res.status === 304) {
        return { notModified: true, year };
      }
      if (!res.ok) continue;

      const newEtag = res.headers.get('etag');
      const data = await res.json();
      if (data && Array.isArray(data.items)) {
        if (newEtag) data._newEtag = newEtag;
        return data;
      }
    } catch (_e) {
      // 다음 엔드포인트 시도
    }
  }
  return null;
}

// 특정 연도 스케줄이 로컬에 최신 상태로 존재하도록 보장 (미로드 시 온디맨드 fetch 후 병합)
async function ensureScheduleYearLoaded(year, force = false, fallbackFullIfMissing = false) {
  const yr = Number(year);
  if (!Number.isInteger(yr)) return { success: false, reason: 'invalid_year' };

  const flightKey = `${yr}:${force ? '1' : '0'}`;
  if (inFlightYearFetches.has(flightKey)) {
    return inFlightYearFetches.get(flightKey);
  }

  const task = (async () => {
    const local = (await safeStorageGet([
      'schedulesByYear',
      'scheduleYearEtags',
      'scheduleYearVersions',
      'activeSchedules',
      'schedulesMasterUpdatedAt'
    ])) || {};

    const schedulesByYear = (local.schedulesByYear && typeof local.schedulesByYear === 'object')
      ? { ...local.schedulesByYear }
      : {};
    const scheduleYearEtags = (local.scheduleYearEtags && typeof local.scheduleYearEtags === 'object')
      ? { ...local.scheduleYearEtags }
      : {};
    const scheduleYearVersions = (local.scheduleYearVersions && typeof local.scheduleYearVersions === 'object')
      ? { ...local.scheduleYearVersions }
      : {};
    const masterVer = local.schedulesMasterUpdatedAt || null;

    const hasCachedArray = Array.isArray(schedulesByYear[yr]);
    if (!force && hasCachedArray && scheduleYearVersions[yr] === masterVer) {
      return { success: true, cached: true, year: yr };
    }

    const effectiveForce = Boolean(force || !hasCachedArray);
    const result = await fetchYearSchedules(yr, effectiveForce);
    if (result && result.notModified && hasCachedArray) {
      scheduleYearVersions[yr] = masterVer;
      await safeStorageSet({ scheduleYearVersions });
      return { success: true, notModified: true, year: yr };
    }

    if (result && Array.isArray(result.items)) {
      schedulesByYear[yr] = result.items;
      scheduleYearVersions[yr] = masterVer;
      if (result._newEtag) {
        scheduleYearEtags[String(yr)] = result._newEtag;
      }
      const merged = mergeYearSchedules(schedulesByYear, local.activeSchedules || []);
      await safeStorageSet({
        schedulesByYear,
        scheduleYearVersions,
        scheduleYearEtags,
        blipSchedules: merged
      });
      return { success: true, year: yr, count: result.items.length };
    }

    if (fallbackFullIfMissing) {
      const legacy = await fetchMasterSchedules(force);
      if (legacy && !legacy.notModified && Array.isArray(legacy.items) && legacy.items.length > 0) {
        const updatePayload = {
          blipSchedules: legacy.items,
          schedulesMasterUpdatedAt: masterVer
        };
        if (legacy._newEtag) updatePayload.centralSchedulesEtag = legacy._newEtag;
        await safeStorageSet(updatePayload);
        return { success: true, fallback: 'full', count: legacy.items.length };
      }
    }

    return { success: false, year: yr };
  })();

  inFlightYearFetches.set(flightKey, task);
  try {
    return await task;
  } finally {
    inFlightYearFetches.delete(flightKey);
  }
}

// 2계층 폴백: 전체 마스터 스케줄 아카이브 다운로드 (연도 파일 미지원 시 전환기 폴백)
async function fetchMasterSchedules(force = false) {
  let savedEtag = null;
  if (!force) {
    const local = await safeStorageGet(['centralSchedulesEtag']);
    savedEtag = local && local.centralSchedulesEtag;
  }

  for (const baseUrl of CENTRAL_SCHEDULES_URLS) {
    try {
      const url = `${baseUrl}?_t=${Date.now()}`;
      const headers = {};
      if (savedEtag) {
        headers['If-None-Match'] = savedEtag;
      }
      const res = await fetch(url, { headers, cache: 'no-cache' });

      if (res.status === 304) {
        return { notModified: true };
      }

      if (!res.ok) continue;

      const newEtag = res.headers.get('etag');
      const data = await res.json();
      if (data && Array.isArray(data.items) && data.items.length > 0) {
        if (newEtag) {
          data._newEtag = newEtag;
        }
        return data;
      }
    } catch (e) { }
  }
  return null;
}

async function applyCentralDataToStorage(data, force = false) {
  if (!data || data.notModified) return false;

  const isLive = Boolean(data.youtube?.isLive);
  const liveInfo = data.youtube?.liveInfo || null;

  let latestVideos = [...(data.youtube?.officialVideos || [])];
  if (isLive && liveInfo) {
    const existingIdx = latestVideos.findIndex(v => v.id === liveInfo.id);
    if (existingIdx >= 0) {
      latestVideos[existingIdx] = { ...latestVideos[existingIdx], ...liveInfo };
    } else {
      latestVideos.unshift(liveInfo);
    }
  }

  const activeSchedules = data.schedules?.activeItems || data.schedules?.items || [];
  const availableYears = Array.isArray(data.schedules?.availableYears) ? data.schedules.availableYears : [];
  const masterUpdatedAt = data.schedules?.masterUpdatedAt || data.updatedAt || null;

  const storagePayload = {
    latestVideos: latestVideos,
    officialPlaylistVideos: data.youtube?.playlistVideos || [],
    woniVideos: data.youtube?.woniVideos || [],
    isLive: isLive,
    isLiveStreaming: isLive,
    liveVideoInfo: liveInfo,
    activeSchedules: activeSchedules,
    availableScheduleYears: availableYears,
    xFeeds: data.sns?.x || [],
    instaFeeds: data.sns?.instagram || [],
    tiktokFeeds: data.sns?.tiktok || [],
    serverMetadata: data.metadata || null,
    lastCentralSyncTime: Date.now(),
    lastCentralSyncUpdatedAt: data.updatedAt || null
  };

  if (data._newEtag) {
    storagePayload.centralCoreEtag = data._newEtag;
  }

  const COMPARE_KEYS = [
    'latestVideos', 'officialPlaylistVideos', 'woniVideos',
    'isLive', 'isLiveStreaming', 'liveVideoInfo', 'activeSchedules',
    'xFeeds', 'instaFeeds', 'tiktokFeeds', 'serverMetadata'
  ];

  const local = (await safeStorageGet([
    ...COMPARE_KEYS,
    'blipSchedules',
    'schedulesMasterUpdatedAt'
  ])) || {};

  let needMasterSync = false;
  if (!local.blipSchedules || local.blipSchedules.length === 0) {
    needMasterSync = true;
  } else if (masterUpdatedAt && local.schedulesMasterUpdatedAt !== masterUpdatedAt) {
    needMasterSync = true;
  }

  // ── 데이터 변경 감지: 핵심 키 값이 실제로 달라진 경우에만 전체 스토리지 기록 ──
  const hasDataChange = COMPARE_KEYS.some(key =>
    JSON.stringify(storagePayload[key]) !== JSON.stringify(local[key])
  );

  if (!force && !hasDataChange && !needMasterSync) {
    // 실질적 데이터 변경 없음: ETag와 동기화 시간만 갱신하고 전체 UI 재렌더링 방지
    if (data._newEtag) {
      await safeStorageSet({
        centralCoreEtag: data._newEtag,
        lastCentralSyncTime: Date.now()
      });
    }
    const currentList = local.blipSchedules || activeSchedules;
    if (currentList.length > 0) {
      checkUpcomingScheduleAlerts(currentList);
      checkDailyScheduleNotification(currentList);
    }
    console.log("⚡ [Central Hub] 데이터 변경 없음 - 불필요한 스토리지/UI 갱신 생략");
    return true;
  }

  if (needMasterSync) {
    const currentYear = new Date().getFullYear();
    const targetYear = availableYears.length > 0
      ? (availableYears.includes(currentYear) ? currentYear : availableYears[availableYears.length - 1])
      : currentYear;

    // 마스터 갱신 시 타 연도 캐시 버전 및 ETag 무효화 후 현재 연도만 즉시 로드
    storagePayload.schedulesMasterUpdatedAt = masterUpdatedAt;
    storagePayload.schedulesByYear = {};
    storagePayload.scheduleYearVersions = {};
    storagePayload.scheduleYearEtags = {};
    if (!local.blipSchedules || local.blipSchedules.length === 0) {
      storagePayload.blipSchedules = activeSchedules;
    }
    await safeStorageSet(storagePayload);

    ensureScheduleYearLoaded(targetYear, true, true).then(async () => {
      const updated = (await safeStorageGet(['blipSchedules'])) || {};
      const list = updated.blipSchedules || activeSchedules;
      if (list.length > 0) {
        checkUpcomingScheduleAlerts(list);
        checkDailyScheduleNotification(list);
      }
    });
  } else {
    const currentList = local.blipSchedules || activeSchedules;
    checkUpcomingScheduleAlerts(currentList);
    checkDailyScheduleNotification(currentList);

    if (!local.blipSchedules || local.blipSchedules.length === 0) {
      storagePayload.blipSchedules = activeSchedules;
    }
    await safeStorageSet(storagePayload);
  }

  // 신규 VOD 업로드 알림 검사
  if (latestVideos.length > 0) {
    checkNewVideosAndNotify(latestVideos);
  }

  // 실시간 라이브 시작 알림 검사
  if (isLive && liveInfo) {
    checkLiveAndNotify(liveInfo);
  }

  return true;
}

async function executeAllBackgroundRefreshes(force = false) {
  if (backgroundRefreshPromise) {
    return backgroundRefreshPromise;
  }
  backgroundRefreshPromise = (async () => {
    try {
      // 1. 공식 유튜브 RSS & 라이브 초고속 직접 감지 (알림 딜레이 0초 복원)
      const directYtPromise = checkDirectYouTubeUpdates().catch(err => {
        console.warn("⚠️ [Direct YouTube] 직접 감지 일시 실패 (Central Hub 백업 동작):", err);
      });

      // 2. 중앙 데이터 허브 동기화 (전체 아카이브 및 SNS, 스케줄)
      const centralPromise = (async () => {
        const centralData = await fetchFromCentralDataHub(force);
        if (centralData && centralData.notModified) {
          lastBackgroundRefreshTime = Date.now();
          console.log("⚡ [Central Hub] 304 Not Modified - 원격 변경 없음 (전송량 0B 유지)");

          // 데이터 변경이 없어도 시간이 경과함에 따른 스케줄 알림은 로컬 데이터로 점검
          const local = (await safeStorageGet(['blipSchedules', 'activeSchedules'])) || {};
          const currentList = local.blipSchedules || local.activeSchedules || [];
          if (currentList.length > 0) {
            checkUpcomingScheduleAlerts(currentList);
            checkDailyScheduleNotification(currentList);
          }
          return;
        }

        if (centralData) {
          const applied = await applyCentralDataToStorage(centralData, force);
          if (applied) {
            lastBackgroundRefreshTime = Date.now();
            console.log("⚡ [Central Hub] 중앙 데이터 허브에서 최신 데이터 즉시 동기화 완료!", {
              updatedAt: centralData.updatedAt,
              schedules: centralData.schedules?.activeCount ?? centralData.schedules?.totalMasterCount
            });
            return;
          }
        }
        console.warn("⚠️ [Central Hub] 중앙 데이터 허브 동기화 실패 또는 데이터 없음");
      })();

      await Promise.allSettled([directYtPromise, centralPromise]);
    } finally {
      backgroundRefreshPromise = null;
    }
  })();
  return backgroundRefreshPromise;
}

// =========================================================================
// 런타임 메시지 핸들러
// =========================================================================
chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "REFRESH_ALL_DATA" || request.action === "FORCE_REFRESH") {
    const force = request.action === "FORCE_REFRESH" || request.force === true;
    const now = Date.now();

    if (!force && !backgroundRefreshPromise && (now - lastBackgroundRefreshTime < 30000)) {
      sendResponse({ success: true, skipped: true });
      return true;
    }

    executeAllBackgroundRefreshes(force).then(() => {
      sendResponse({ success: true });
    }).catch(err => {
      sendResponse({ success: false, error: String(err) });
    });
    return true;
  }

  if (request.action === "SEND_NOTIFICATION" || request.action === "sendNotification") {
    sendNotification(
      request.title,
      request.message,
      request.category || 'all',
      request.iconUrl || null,
      request.notificationId || null,
      (success, notiIdOrReason) => {
        sendResponse({ success: success, id: notiIdOrReason });
      }
    );
    return true;
  }

  if (request.action === "TRIGGER_DAILY_SCHEDULE_CHECK") {
    chrome.storage.local.get(['blipSchedules', 'activeSchedules'], (res) => {
      const schedules = (res && (res.blipSchedules || res.activeSchedules)) || [];
      if (schedules.length > 0) {
        checkDailyScheduleNotification(schedules);
        sendResponse({ success: true, count: schedules.length });
      } else {
        sendResponse({ success: false, reason: "No schedules found" });
      }
    });
    return true;
  }

  if (request.action === "UPDATE_REFRESH_INTERVAL") {
    const minutes = parseInt(request.intervalMinutes, 10) || 15;
    setupRefreshAlarms(minutes);
    executeAllBackgroundRefreshes();
    sendResponse({ success: true, intervalMinutes: minutes });
    return true;
  }

  if (request.action === "UPDATE_DAILY_SCHEDULE_TIME") {
    const dailyTime = request.dailyScheduleTime || "09:00";
    setupDailyScheduleAlarm(dailyTime);
    sendResponse({ success: true, dailyScheduleTime: dailyTime });
    return true;
  }

  if (request.action === "ENSURE_SCHEDULE_YEAR") {
    ensureScheduleYearLoaded(Number(request.year), Boolean(request.force), true).then((res) => {
      sendResponse(res);
    }).catch(err => {
      sendResponse({ success: false, error: String(err) });
    });
    return true;
  }
});

export {
  safeStorageGet,
  safeStorageSet,
  sendNotification,
  checkUpcomingScheduleAlerts,
  checkDailyScheduleNotification,
  executeAllBackgroundRefreshes,
  ensureScheduleYearLoaded,
  applyCentralDataToStorage,
  isVideoScheduleItem
};