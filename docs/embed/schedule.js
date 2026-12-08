// docs/embed/schedule.js
// 웹 목록 전용 페이지(docs/embed/schedule.html) 및 PNG 카드 뷰(?mode=card) 제어 모듈

import {
  buildMediaEmbedsHTML,
  cleanDisplayTitle,
  collectScheduleLinks,
  escapeHtml,
  formatScheduleModalPeriod,
  getKstDateString,
  getKstParts,
  getMemberAvatarHtml,
  getScheduleTypeInfo,
  parseSafeDate,
  renderGroupedScheduleRowsHTML,
  renderScheduleBoardCardHTML,
  selectUpcomingSchedules
} from './schedule-renderer.js';

const GIST_RAW_BASE = 'https://gist.githubusercontent.com/duckbeginner/44b49b328233ef6157499debe03f165c/raw';
const LOCAL_API_BASE = '../api/v1';

const params = new URLSearchParams(window.location.search);
const mode = params.get('mode') || 'list';
const themeParam = params.get('theme') || 'auto';
const headerParam = params.get('header');
const bgParam = params.get('bg');
const limitParam = Math.max(1, Number(params.get('limit')) || 12);

const state = {
  schedulesByYear: {},
  activeItems: [],
  availableYears: [],
  loadedYears: new Set(),
  loadingYears: new Set(),
  mergedItems: []
};

function applyDisplayOptions() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  const isDark = themeParam === 'dark' || (themeParam === 'auto' && prefersDark);
  document.body.classList.toggle('dark-mode', isDark);
  if (bgParam === 'transparent') document.body.classList.add('bg-transparent');
  if (mode === 'card') document.body.classList.add('mode-card');
  const headerEl = document.getElementById('embedHeader');
  if (headerEl && headerParam === '0') headerEl.style.display = 'none';
}

async function fetchJsonWithFallback(urls) {
  for (const url of urls) {
    try {
      const res = await fetch(url, { cache: 'no-store' });
      if (res.ok) return await res.json();
    } catch (_e) {}
  }
  return null;
}

function mergeAllSchedules() {
  const byKey = new Map();
  const add = (it) => {
    if (!it || !it.title) return;
    if (!parseSafeDate(it.startTime || it.date)) return;
    const key = it.id || `${it.startTime || it.date}_${it.title}`;
    byKey.set(key, it);
  };
  for (const it of state.activeItems) add(it);
  const years = Object.keys(state.schedulesByYear).map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  for (const yr of years) {
    for (const it of (state.schedulesByYear[yr] || [])) add(it);
  }
  state.mergedItems = Array.from(byKey.values()).sort((a, b) => {
    const tA = parseSafeDate(a.startTime || a.date)?.getTime() || 0;
    const tB = parseSafeDate(b.startTime || b.date)?.getTime() || 0;
    return tA - tB;
  });
}

function findNextIndex(items, todayYmd) {
  const nowMs = Date.now();
  const todayIdx = items.findIndex((it) => {
    const startYmd = getKstDateString(it.startTime || it.date);
    const endYmd = it.endTime ? getKstDateString(it.endTime) : startYmd;
    return startYmd && startYmd <= todayYmd && (endYmd >= startYmd ? endYmd : startYmd) >= todayYmd;
  });
  if (todayIdx !== -1) return todayIdx;
  const futureIdx = items.findIndex((it) => (parseSafeDate(it.startTime || it.date)?.getTime() || 0) >= nowMs);
  return futureIdx !== -1 ? futureIdx : Math.max(0, items.length - 1);
}

function renderListView({ scrollToNearest = false } = {}) {
  const listEl = document.getElementById('embedScheduleList');
  const countEl = document.getElementById('embedCountBadge');
  if (!listEl) return;

  const items = state.mergedItems;
  if (countEl) countEl.textContent = `${items.length}건`;
  if (items.length === 0) {
    listEl.innerHTML = '<div class="board-empty">표시할 스케줄이 없습니다.</div>';
    return;
  }

  const todayParts = getKstParts(new Date());
  const todayYmd = todayParts ? todayParts.ymd : '';
  const nextIdx = findNextIndex(items, todayYmd);

  listEl.innerHTML = renderGroupedScheduleRowsHTML(items, {
    todayKst: todayYmd,
    isActiveFn: (_item, idx) => idx === nextIdx
  });

  if (scrollToNearest) {
    const activeEl = listEl.querySelector('.schedule-item.active');
    if (activeEl && typeof activeEl.scrollIntoView === 'function') {
      activeEl.scrollIntoView({ block: 'center' });
    }
  }
}

function renderCardView(preloaded) {
  const now = preloaded?.now ? new Date(preloaded.now) : new Date();
  const todayParts = getKstParts(now);
  const currentYear = todayParts ? todayParts.year : now.getFullYear();
  const todayKst = todayParts ? todayParts.ymd : '';
  const updatedLabel = preloaded?.updatedLabel || (todayParts
    ? `${todayParts.month}/${todayParts.day} ${String(todayParts.hours).padStart(2, '0')}:${todayParts.minutes} 갱신`
    : '');
  const sourceItems = preloaded?.boardItems || selectUpcomingSchedules(state.mergedItems, { now, limit: limitParam, pastDays: 7 });
  document.body.innerHTML = renderScheduleBoardCardHTML(sourceItems, {
    updatedLabel,
    todayKst,
    currentYear,
    iconBasePath: '../icons'
  });
}

function openScheduleModal(item) {
  const overlay = document.getElementById('embedModalOverlay');
  if (!overlay || !item) return;

  const { typeText, bg, color } = getScheduleTypeInfo(item);
  const badgeEl = document.getElementById('embedModalBadge');
  badgeEl.textContent = typeText;
  badgeEl.style.background = bg;
  badgeEl.style.color = color;

  document.getElementById('embedModalTitle').textContent = cleanDisplayTitle(item.title || '스케줄');

  const metaLines = [`<div>📅 ${escapeHtml(formatScheduleModalPeriod(item))} (KST)</div>`];
  if (item.location) metaLines.push(`<div>📍 ${escapeHtml(item.location)}</div>`);
  if (item.channel) metaLines.push(`<div>📺 ${escapeHtml(item.channel)}</div>`);
  document.getElementById('embedModalMeta').innerHTML = metaLines.join('');

  const attendees = item.starAttendees || item.members || [];
  const attHtml = attendees.map((a) => {
    const name = typeof a === 'string' ? a : (a?.name || '');
    if (!name) return '';
    const avatar = getMemberAvatarHtml([name], '../icons');
    return `<span class="embed-modal-attendee-chip">${avatar}<span>${escapeHtml(name)}</span></span>`;
  }).filter(Boolean).join('');
  document.getElementById('embedModalAttendees').innerHTML = attHtml;

  const bodyEl = document.getElementById('embedModalBody');
  bodyEl.textContent = item.message ? String(item.message).trim() : '';
  bodyEl.style.display = bodyEl.textContent ? 'block' : 'none';

  const links = collectScheduleLinks(item);
  const mediaEl = document.getElementById('embedModalMedia');
  mediaEl.innerHTML = buildMediaEmbedsHTML(item, {
    isDark: document.body.classList.contains('dark-mode')
  });

  document.getElementById('embedModalLinks').innerHTML = links.map((url, idx) =>
    `<a class="embed-link-btn" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">${idx === 0 ? '원문 링크 열기 ↗' : `관련 링크 ${idx + 1} ↗`}</a>`
  ).join('');

  overlay.hidden = false;
}

function closeScheduleModal() {
  const overlay = document.getElementById('embedModalOverlay');
  if (overlay) overlay.hidden = true;
  const mediaEl = document.getElementById('embedModalMedia');
  if (mediaEl) mediaEl.innerHTML = '';
}

async function loadYear(year) {
  const yr = Number(year);
  if (!Number.isInteger(yr) || state.loadedYears.has(yr) || state.loadingYears.has(yr)) return false;
  state.loadingYears.add(yr);
  try {
    const data = await fetchJsonWithFallback([
      `${GIST_RAW_BASE}/schedules-${yr}.json?t=${Date.now()}`,
      `${LOCAL_API_BASE}/schedules-${yr}.json`
    ]);
    if (data && Array.isArray(data.items)) {
      state.schedulesByYear[yr] = data.items;
      state.loadedYears.add(yr);
      mergeAllSchedules();
      renderListView();
      return true;
    }
    return false;
  } finally {
    state.loadingYears.delete(yr);
  }
}

function getAdjacentUnloadedYear(direction) {
  const sorted = [...new Set(state.availableYears.map(Number).filter(Number.isInteger))].sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const loadedArr = [...state.loadedYears].sort((a, b) => a - b);
  if (loadedArr.length === 0) return null;
  if (direction === 'past') {
    const minLoaded = loadedArr[0];
    const candidates = sorted.filter((y) => y < minLoaded && !state.loadedYears.has(y));
    return candidates.length > 0 ? candidates[candidates.length - 1] : null;
  }
  const maxLoaded = loadedArr[loadedArr.length - 1];
  const candidates = sorted.filter((y) => y > maxLoaded && !state.loadedYears.has(y));
  return candidates.length > 0 ? candidates[0] : null;
}

function bindEvents() {
  const listEl = document.getElementById('embedScheduleList');
  const scrollEl = document.getElementById('embedListScroll');
  const todayBtn = document.getElementById('embedTodayBtn');
  const themeBtn = document.getElementById('embedThemeBtn');
  const overlay = document.getElementById('embedModalOverlay');
  const closeBtn = document.getElementById('embedModalClose');

  listEl?.addEventListener('click', (e) => {
    const card = e.target.closest('.schedule-item');
    if (!card) return;
    const idx = Number(card.dataset.index);
    if (Number.isInteger(idx) && state.mergedItems[idx]) {
      openScheduleModal(state.mergedItems[idx]);
    }
  });

  todayBtn?.addEventListener('click', () => {
    renderListView({ scrollToNearest: true });
  });

  themeBtn?.addEventListener('click', () => {
    document.body.classList.toggle('dark-mode');
  });

  closeBtn?.addEventListener('click', closeScheduleModal);
  overlay?.addEventListener('click', (e) => {
    if (e.target === overlay) closeScheduleModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeScheduleModal();
  });

  window.addEventListener('message', (e) => {
    const allowedOrigins = new Set(['https://platform.twitter.com', 'https://www.instagram.com']);
    if (!allowedOrigins.has(e.origin)) return;
    let payload = e.data;
    if (typeof payload === 'string') {
      try { payload = JSON.parse(payload); } catch (_err) { return; }
    }
    const height = Number(
      payload?.['twttr.embed']?.params?.[0]?.height ||
      (payload?.type === 'MEASURE' ? payload?.details?.height : 0)
    );
    if (!Number.isFinite(height) || height < 120) return;
    const iframes = document.querySelectorAll('#embedModalMedia iframe');
    for (const frame of iframes) {
      if (frame.contentWindow === e.source) {
        frame.style.height = `${Math.min(Math.ceil(height), 900)}px`;
        break;
      }
    }
  });

  scrollEl?.addEventListener('scroll', () => {
    if (scrollEl.scrollTop <= 16) {
      const prevYear = getAdjacentUnloadedYear('past');
      if (prevYear !== null) loadYear(prevYear);
    }
    if (scrollEl.scrollTop + scrollEl.clientHeight >= scrollEl.scrollHeight - 16) {
      const nextYear = getAdjacentUnloadedYear('future');
      if (nextYear !== null) loadYear(nextYear);
    }
  }, { passive: true });
}

async function init() {
  applyDisplayOptions();
  const preloaded = window.__EMBED_PRELOADED_DATA__ || null;

  if (preloaded) {
    state.activeItems = Array.isArray(preloaded.activeItems) ? preloaded.activeItems : [];
    state.availableYears = Array.isArray(preloaded.availableYears) ? preloaded.availableYears : [];
    if (preloaded.schedulesByYear && typeof preloaded.schedulesByYear === 'object') {
      for (const [yr, list] of Object.entries(preloaded.schedulesByYear)) {
        state.schedulesByYear[Number(yr)] = list;
        state.loadedYears.add(Number(yr));
      }
    }
    mergeAllSchedules();
    if (mode === 'card') {
      renderCardView(preloaded);
      return;
    }
    bindEvents();
    renderListView({ scrollToNearest: true });
    return;
  }

  const coreData = await fetchJsonWithFallback([
    `${GIST_RAW_BASE}/core.json?t=${Date.now()}`,
    `${LOCAL_API_BASE}/core.json`
  ]);

  const currentYear = (getKstParts(new Date())?.year) || new Date().getFullYear();
  if (coreData?.schedules) {
    state.activeItems = Array.isArray(coreData.schedules.activeItems) ? coreData.schedules.activeItems : [];
    state.availableYears = Array.isArray(coreData.schedules.availableYears) ? coreData.schedules.availableYears : [currentYear];
  } else {
    state.availableYears = [currentYear];
  }

  const targetYears = [currentYear];
  if (mode === 'card' && state.availableYears.includes(currentYear + 1)) {
    targetYears.push(currentYear + 1);
  }
  await Promise.all(targetYears.map((yr) => loadYear(yr)));

  if (state.mergedItems.length === 0) {
    const fullArchive = await fetchJsonWithFallback([
      `${GIST_RAW_BASE}/schedules.json?t=${Date.now()}`,
      `${LOCAL_API_BASE}/schedules.json`
    ]);
    if (fullArchive && Array.isArray(fullArchive.items)) {
      state.activeItems = fullArchive.items;
      mergeAllSchedules();
    }
  }

  if (mode === 'card') {
    renderCardView();
    return;
  }
  bindEvents();
  renderListView({ scrollToNearest: true });
}

init();
