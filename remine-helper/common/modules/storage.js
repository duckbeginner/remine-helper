// common/modules/storage.js - 크롬 스토리지 연동, 닉네임/아바타 매핑 및 백그라운드 갱신 요청
import { MEMBER_ID_MAP, MEMBER_NICKNAME_MAP, MEMBER_AVATAR_MAP } from '../../constants.js';
import { renderOfficialYoutubeList, renderWoniYoutubeList, extractAllShortsVideos, renderShortsList } from './youtube.js';
import { setupHorizontalScroller, setupHubIconReordering } from './tabs.js';
import { renderScheduleList } from './calendar.js';
import { buildYearScheduleUrls, mergeYearSchedules, getAdjacentUnloadedYear } from './schedule-store.js';
import { parseSafeDate } from './utils.js';

export { buildYearScheduleUrls, mergeYearSchedules, getAdjacentUnloadedYear };

const MICRO_CACHE_KEY = '__remine_micro_cache__';

export function getMicroCache() {
  try {
    const raw = localStorage.getItem(MICRO_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_e) {
    return null;
  }
}

export function getRelevantSchedulesForCache(schedules) {
  if (!Array.isArray(schedules) || schedules.length === 0) return [];
  const clean = schedules.filter(Boolean);
  const now = Date.now();
  const sorted = [...clean].sort((a, b) => {
    const dA = parseSafeDate(a.startTime || a.date);
    const dB = parseSafeDate(b.startTime || b.date);
    return (dA ? dA.getTime() : 0) - (dB ? dB.getTime() : 0);
  });
  let nextIdx = sorted.findIndex(item => {
    const d = parseSafeDate(item.startTime || item.date);
    return d ? d.getTime() >= now : false;
  });
  if (nextIdx === -1) nextIdx = Math.max(0, sorted.length - 15);
  const start = Math.max(0, nextIdx - 5);
  const end = Math.min(sorted.length, start + 30);
  return sorted.slice(start, end);
}

export function setMicroCache(data) {
  try {
    if (!data) return;
    const micro = {
      userSettings: data.userSettings,
      latestVideos: (data.latestVideos || []).slice(0, 6),
      officialPlaylistVideos: (data.officialPlaylistVideos || []).slice(0, 6),
      woniVideos: (data.woniVideos || []).slice(0, 6),
      blipSchedules: getRelevantSchedulesForCache(data.blipSchedules),
      isLive: data.isLive,
      channelOrder: data.channelOrder
    };
    localStorage.setItem(MICRO_CACHE_KEY, JSON.stringify(micro));
  } catch (_e) { }
}

// 동적 서버 주도형 메타데이터 캐시 (오프라인/미수신 시 constants 기본값 사용)
let dynamicMemberIdMap = { ...MEMBER_ID_MAP };
let dynamicMemberNicknameMap = { ...MEMBER_NICKNAME_MAP };

export function updateDynamicMetadata(serverMetadata) {
  if (!serverMetadata) return;
  if (serverMetadata.members?.idMap) {
    dynamicMemberIdMap = { ...MEMBER_ID_MAP, ...serverMetadata.members.idMap };
  }
  if (serverMetadata.members?.nicknameMap) {
    dynamicMemberNicknameMap = { ...MEMBER_NICKNAME_MAP, ...serverMetadata.members.nicknameMap };
  }
}

export function getMemberDisplayName(attendeeOrNickname) {
  if (!attendeeOrNickname) return '멤버';

  // 1순위: 불변 고유 ID (ObjectId) 기반 1차 매핑
  if (typeof attendeeOrNickname === 'object' && attendeeOrNickname !== null) {
    if (attendeeOrNickname.id && dynamicMemberIdMap && dynamicMemberIdMap[attendeeOrNickname.id]) {
      return dynamicMemberIdMap[attendeeOrNickname.id];
    }
  } else if (typeof attendeeOrNickname === 'string') {
    const trimmedId = attendeeOrNickname.trim();
    if (dynamicMemberIdMap && dynamicMemberIdMap[trimmedId]) {
      return dynamicMemberIdMap[trimmedId];
    }
  }

  // 2순위: 가변 닉네임 기반 2차 폴백 매핑
  const raw = typeof attendeeOrNickname === 'object' && attendeeOrNickname !== null
    ? (attendeeOrNickname.nickname || attendeeOrNickname.name || '')
    : String(attendeeOrNickname);
  const trimmed = raw.trim();
  if (!trimmed) return '멤버';

  if (dynamicMemberNicknameMap && dynamicMemberNicknameMap[trimmed]) return dynamicMemberNicknameMap[trimmed];
  if (dynamicMemberNicknameMap) {
    for (const [nick, realName] of Object.entries(dynamicMemberNicknameMap)) {
      if (trimmed.includes(nick) || nick.includes(trimmed)) return realName;
    }
  }
  return trimmed;
}

export function getMemberAvatarUrl(realName, fallbackImg) {
  if (!realName) return fallbackImg || '';
  const trimmed = String(realName).trim();
  if (MEMBER_AVATAR_MAP && MEMBER_AVATAR_MAP[trimmed]) return MEMBER_AVATAR_MAP[trimmed];
  if (MEMBER_AVATAR_MAP) {
    for (const [name, url] of Object.entries(MEMBER_AVATAR_MAP)) {
      if (trimmed.includes(name) || name.includes(trimmed)) return url;
    }
  }
  return fallbackImg || '';
}


export function requestScheduleYearLoad(year) {
  const yr = Number(year);
  if (!Number.isInteger(yr)) return Promise.resolve({ success: false });
  if (typeof chrome === 'undefined' || !chrome.runtime || !chrome.runtime.sendMessage) {
    return Promise.resolve({ success: false });
  }
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage({ action: 'ENSURE_SCHEDULE_YEAR', year: yr }, (response) => {
        if (chrome.runtime.lastError) {
          resolve({ success: false, error: chrome.runtime.lastError.message });
          return;
        }
        resolve(response || { success: true });
      });
    } catch (err) {
      resolve({ success: false, error: String(err) });
    }
  });
}

export function initAppStorageData({
  hubContainerId = 'hubContainer',
  liveBannerId = 'liveBanner',
  youtubeListId = 'youtubeList',
  playlistId = 'playlistYoutubeList',
  woniListId = 'woniYoutubeList',
  shortsListId = 'shortsGridList',
  scheduleListId = 'scheduleList',
  onSchedulesLoaded,
  onDataLoaded,
  cachedData = null
} = {}) {
  const processResult = (result) => {
    if (!result) return;
    if (result.serverMetadata) {
      updateDynamicMetadata(result.serverMetadata);
    }

    // 1. 유튜브 비디오 렌더링 및 수평 스크롤러 적용
    const ytEl = typeof youtubeListId === 'string' ? document.getElementById(youtubeListId) : youtubeListId;
    const plyEl = typeof playlistId === 'string' ? document.getElementById(playlistId) : playlistId;
    const woniEl = typeof woniListId === 'string' ? document.getElementById(woniListId) : woniListId;
    const shortsEl = typeof shortsListId === 'string' ? document.getElementById(shortsListId) : shortsListId;

    if (ytEl && result.latestVideos) {
      renderOfficialYoutubeList(ytEl, result.latestVideos);
      setupHorizontalScroller(ytEl);
    }
    if (plyEl && result.officialPlaylistVideos) {
      renderOfficialYoutubeList(plyEl, result.officialPlaylistVideos);
      setupHorizontalScroller(plyEl);
    }
    if (woniEl && result.woniVideos) {
      renderWoniYoutubeList(woniEl, result.woniVideos);
      setupHorizontalScroller(woniEl);
    }
    if (document.getElementById('shortsTabFrame')) {
      const targetShortsEl = shortsEl || document.getElementById('tabShorts');
      const shorts = extractAllShortsVideos(result);
      renderShortsList(targetShortsEl, shorts);
    }

    // 2. 실시간 라이브 배너 연동
    const liveBanner = typeof liveBannerId === 'string' ? document.getElementById(liveBannerId) : liveBannerId;
    if (liveBanner) {
      if ((result.isLive || result.isLiveStreaming) && (result.liveVideoInfo || (result.latestVideos && result.latestVideos.length > 0))) {
        liveBanner.style.display = 'block';
        const liveUrl = (result.liveVideoInfo && result.liveVideoInfo.url) || 'https://www.youtube.com/@RESCENE_official/live';
        liveBanner.href = liveUrl;
        liveBanner.onclick = (e) => {
          e.preventDefault();
          window.open(liveUrl, '_blank');
        };
      } else {
        liveBanner.style.display = 'none';
        liveBanner.onclick = null;
      }
    }

    // 3. 채널 아이콘 순서 복원 및 드래그 정렬 엔진 바인딩
    const hubEl = typeof hubContainerId === 'string' ? document.getElementById(hubContainerId) : hubContainerId;
    if (hubEl) {
      if (result.channelOrder && Array.isArray(result.channelOrder)) {
        const currentBtns = Array.from(hubEl.querySelectorAll('.hub-icon-btn'));
        const btnMap = {};
        currentBtns.forEach(b => { btnMap[b.getAttribute('data-key')] = b; });
        result.channelOrder.forEach(key => {
          if (btnMap[key]) {
            hubEl.appendChild(btnMap[key]);
            delete btnMap[key];
          }
        });
        // channelOrder에 없는 신규 채널(예: x_twt)도 누락 없이 표시
        Object.values(btnMap).forEach(btn => {
          hubEl.appendChild(btn);
        });
      }
      setupHubIconReordering(hubEl, (newOrder) => {
        chrome.storage.local.set({ channelOrder: newOrder });
      });
    }

    // 4. 스케줄 리스트 렌더링 (대상이 존재하거나 콜백이 요청되었을 때만 처리하여 불필요한 초기 지연 제거)
    const schedEl = typeof scheduleListId === 'string' ? document.getElementById(scheduleListId) : scheduleListId;
    const tabSchedEl = document.getElementById('tabScheduleList');
    const rawSchedules = (Array.isArray(result.blipSchedules) && result.blipSchedules.length > 0)
      ? result.blipSchedules
      : (Array.isArray(result.activeSchedules) ? result.activeSchedules : null);

    if ((schedEl || tabSchedEl || typeof onSchedulesLoaded === 'function') && rawSchedules) {
      const cleanSchedules = rawSchedules.filter(Boolean);
      const availableYears = Array.isArray(result.availableScheduleYears) ? result.availableScheduleYears : [];
      const loadedYears = result.schedulesByYear && typeof result.schedulesByYear === 'object'
        ? Object.keys(result.schedulesByYear).map(Number).filter(Number.isInteger)
        : [];

      if (schedEl) {
        renderScheduleList(schedEl, cleanSchedules);
      }
      if (tabSchedEl) {
        renderScheduleList(tabSchedEl, cleanSchedules);
      }

      // 5. 스케줄 데이터 콜백 (캘린더 매니저 등)
      if (typeof onSchedulesLoaded === 'function') {
        onSchedulesLoaded(cleanSchedules, { availableYears, loadedYears });
      }
    }

    // 6. 전체 데이터 로드 완료 콜백
    if (typeof onDataLoaded === 'function') {
      onDataLoaded(result);
    }
  };

  // 1. 이미 메모리에 로드된 캐시 데이터가 있으면 즉시 0ms 렌더링
  if (cachedData) {
    processResult(cachedData);
  }

  // 2. 비동기 백그라운드 스토리지 재검증 (SWR Revalidate)
  if (typeof chrome !== 'undefined' && chrome.storage && chrome.storage.local) {
    const storageKeys = [
      'latestVideos',
      'officialPlaylistVideos',
      'woniVideos',
      'blipSchedules',
      'activeSchedules',
      'availableScheduleYears',
      'schedulesByYear',
      'isLive',
      'isLiveStreaming',
      'liveVideoInfo',
      'themeMode',
      'channelOrder',
      'serverMetadata'
    ];

    // 캐시가 있었더라도 최신 스토리지 데이터로 재검증
    chrome.storage.local.get(storageKeys, (res) => {
      if (res) processResult(res);
    });

    // 3. 실시간 스토리지 변경 감지 (라이브 시작/종료, 새 영상 등록 즉시 화면 반영)
    if (!window.__remine_storage_listener_attached__) {
      window.__remine_storage_listener_attached__ = true;
      chrome.storage.onChanged.addListener((changes, areaName) => {
        if (areaName !== 'local') return;

        // 실질적 데이터 변경이 있는 키만 필터링 (JSON 깊은 비교)
        const realChanges = {};
        for (const [key, change] of Object.entries(changes)) {
          if (!storageKeys.includes(key) && key !== 'isLive' && key !== 'liveVideoInfo' && key !== 'isLiveStreaming') {
            continue;
          }
          if (JSON.stringify(change.newValue) !== JSON.stringify(change.oldValue)) {
            realChanges[key] = change;
          }
        }
        if (Object.keys(realChanges).length === 0) return;

        // 라이브 상태 변경 시 배너 즉시 반영
        if (realChanges.isLive || realChanges.liveVideoInfo || realChanges.isLiveStreaming) {
          const liveBanner = typeof liveBannerId === 'string' ? document.getElementById(liveBannerId) : liveBannerId;
          if (liveBanner) {
            chrome.storage.local.get(['isLive', 'isLiveStreaming', 'latestVideos', 'liveVideoInfo'], (res) => {
              if (res && (res.isLive || res.isLiveStreaming)) {
                liveBanner.style.display = 'block';
                const liveUrl = (res.liveVideoInfo && res.liveVideoInfo.url) || 'https://www.youtube.com/@RESCENE_official/live';
                liveBanner.href = liveUrl;
                liveBanner.onclick = (e) => {
                  e.preventDefault();
                  window.open(liveUrl, '_blank');
                };
              } else {
                liveBanner.style.display = 'none';
                liveBanner.onclick = null;
              }
            });
          }
        }

        // 관련 데이터 변경 시 전체 재검증
        const hasRelevantChanges = Object.keys(realChanges).some(k => storageKeys.includes(k));
        if (hasRelevantChanges) {
          chrome.storage.local.get(storageKeys, (res) => {
            if (res) processResult(res);
          });
        }
      });
    }
  }
}

/* =========================================================================
   11. 통합 사용자 설정 엔진 (User Settings Management Engine)
   ========================================================================= */

// 동기식 사용자 설정 파서 (기본값 및 원본 메타데이터 안전 병합)

export function requestBackgroundRefresh(force = false) {
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
    try {
      chrome.runtime.sendMessage({ action: "REFRESH_ALL_DATA", force }, (_response) => {
        if (chrome.runtime.lastError) {
          // 백그라운드 서비스 워커 준비 중이거나 응답 채널 종료 시 에러 무시
          console.debug('[RemineHelper] Background refresh message skipped:', chrome.runtime.lastError.message);
        }
      });
    } catch (_e) {
      console.debug('[RemineHelper] Failed to send refresh message:', _e);
    }
  }
}
