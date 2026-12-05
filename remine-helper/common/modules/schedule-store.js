// remine-helper/common/modules/schedule-store.js
// 연도별 스케줄 아카이브 URL 생성, 병합 및 온디맨드 인접 연도 산출 순수 모듈 (Service Worker & UI 공용)
import { parseSafeDate } from './utils.js';

const GIST_RAW_BASE = 'https://gist.githubusercontent.com/duckbeginner/44b49b328233ef6157499debe03f165c/raw';
const PAGES_API_BASE = 'https://duckbeginner.github.io/remine-helper/api/v1';

export function buildYearScheduleUrls(year) {
  const yr = Number(year);
  if (!Number.isInteger(yr) || yr < 2000 || yr > 2100) return [];
  return [
    `${GIST_RAW_BASE}/schedules-${yr}.json`,
    `${PAGES_API_BASE}/schedules-${yr}.json`
  ];
}

export function mergeYearSchedules(schedulesByYear = {}, activeItems = []) {
  const byKey = new Map();

  const addItem = (item) => {
    if (!item || typeof item !== 'object' || !item.title) return;
    const d = parseSafeDate(item.startTime || item.date);
    if (!d) return;
    const key = item.id || `${String(item.startTime || item.date)}_${item.title}`;
    byKey.set(key, item);
  };

  if (Array.isArray(activeItems)) {
    for (const item of activeItems) {
      addItem(item);
    }
  }

  if (schedulesByYear && typeof schedulesByYear === 'object') {
    const years = Object.keys(schedulesByYear)
      .map(Number)
      .filter(Number.isFinite)
      .sort((a, b) => a - b);

    for (const yr of years) {
      const list = schedulesByYear[yr] || schedulesByYear[String(yr)];
      if (!Array.isArray(list)) continue;
      for (const item of list) {
        addItem(item);
      }
    }
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const tA = parseSafeDate(a.startTime || a.date)?.getTime() || 0;
    const tB = parseSafeDate(b.startTime || b.date)?.getTime() || 0;
    return tA - tB;
  });
}

export function getAdjacentUnloadedYear(direction, loadedYears = [], availableYears = [], edgeYear = null) {
  if (!Array.isArray(availableYears) || availableYears.length === 0) return null;
  const sortedAvailable = Array.from(new Set(availableYears.map(Number).filter(Number.isInteger))).sort((a, b) => a - b);
  if (sortedAvailable.length === 0) return null;

  const loadedSet = new Set((loadedYears || []).map(Number).filter(Number.isInteger));
  const fallbackEdge = loadedSet.size > 0
    ? (direction === 'past' ? Math.min(...loadedSet) : Math.max(...loadedSet))
    : new Date().getFullYear();
  const anchor = Number.isInteger(Number(edgeYear)) ? Number(edgeYear) : fallbackEdge;

  if (direction === 'past') {
    const candidates = sortedAvailable.filter(y => y < anchor && !loadedSet.has(y));
    return candidates.length > 0 ? candidates[candidates.length - 1] : null;
  }
  if (direction === 'future') {
    const candidates = sortedAvailable.filter(y => y > anchor && !loadedSet.has(y));
    return candidates.length > 0 ? candidates[0] : null;
  }
  return null;
}
