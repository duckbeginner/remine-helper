// docs/shared/schedule-core.js
// Node Data Hub와 브라우저 Ops 포털이 단일 진실 원천(SSOT)으로 공유하는 순수 ESM 일정 도메인 코어.
// 어떠한 Node 내장 모듈(fs, path 등)이나 브라우저 DOM 전역(window, document 등)에도 의존하지 않는다.

export const CANONICAL_ID_PREFIX_REGEX = /^(blip_|mnet_|yt_|custom_)/;

/**
 * 표준 접두사(blip_, mnet_, yt_, custom_)를 만족하는 정규 일정 ID를 반환하고, 아니면 빈 문자열을 반환한다.
 * @param {*} raw
 * @returns {string}
 */
export function normalizeCanonicalId(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return CANONICAL_ID_PREFIX_REGEX.test(trimmed) ? trimmed : '';
}

/**
 * linkedScheduleIds 배열을 정제·중복 제거하고 자기 자신(selfId) 참조를 배제한다.
 * @param {*} ids
 * @param {string} [selfId]
 * @returns {string[]}
 */
export function normalizeLinkedScheduleIds(ids, selfId = '') {
  if (!Array.isArray(ids)) return [];
  const selfTrimmed = typeof selfId === 'string' ? selfId.trim() : '';
  const result = new Set();
  for (const raw of ids) {
    const cid = normalizeCanonicalId(raw);
    if (cid && cid !== selfTrimmed) {
      result.add(cid);
    }
  }
  return Array.from(result);
}

/**
 * GitHub Gist API 응답 파일 객체에서 JSON 본문을 안전하게 추출한다.
 * truncated 플래그가 true 이거나 인라인 JSON 파싱 실패 시 raw_url 폴백을 수행한다.
 * @param {object|null} fileObj
 * @param {Function|null} [fetchFn]
 * @returns {Promise<object|null>}
 */
export async function extractGistFileContent(fileObj, fetchFn = (typeof fetch !== 'undefined' ? fetch : null)) {
  if (!fileObj || typeof fileObj !== 'object') return null;

  if (!fileObj.truncated && typeof fileObj.content === 'string' && fileObj.content.trim()) {
    try {
      return JSON.parse(fileObj.content);
    } catch (e) {
      console.warn('[Gist Loader] 인라인 content 파싱 실패, raw_url 폴백 시도:', e.message);
    }
  }

  if (fileObj.raw_url && typeof fetchFn === 'function') {
    try {
      const url = `${fileObj.raw_url}${fileObj.raw_url.includes('?') ? '&' : '?'}t=${Date.now()}`;
      const res = await fetchFn(url);
      if (res && res.ok) {
        return await res.json();
      }
    } catch (fetchErr) {
      console.error('[Gist Loader] raw_url fetch 실패:', fetchErr.message);
    }
  }

  if (typeof fileObj.content === 'string' && fileObj.content.trim()) {
    try {
      return JSON.parse(fileObj.content);
    } catch (_) {
      // 파싱 불가 시 null 폴백
    }
  }

  return null;
}

/**
 * 마스터 원본(baseItem)과 편집본(editedItem)을 비교하여 최소 차이(diff) 오버라이드 객체를 계산한다.
 * 변경점이 없으면 null을 반환한다.
 * @param {object|null} baseItem
 * @param {object|null} editedItem
 * @returns {object|null}
 */
export function computePureDiff(baseItem, editedItem) {
  if (!editedItem) return null;
  if (editedItem.isDeleted) return { isDeleted: true };

  const diff = {};
  let hasDiff = false;
  const compareFields = [
    'title', 'startTime', 'endTime', 'isAllday', 'typeId', 'typeText',
    'channel', 'location', 'url', 'thumbnail', 'isOfficialYoutube', 'message',
    'isPrimary'
  ];

  for (const field of compareFields) {
    const editVal = editedItem[field];
    const baseVal = baseItem ? baseItem[field] : undefined;

    if (editVal === undefined || editVal === null) continue;

    if (field === 'isPrimary') {
      const editPrimary = Boolean(editVal);
      const basePrimary = Boolean(baseVal);
      if (editPrimary !== basePrimary) {
        diff.isPrimary = editPrimary;
        hasDiff = true;
      }
      continue;
    }

    const isBaseEmpty = baseVal === undefined || baseVal === null || baseVal === '' || baseVal === false;
    const isEditEmpty = editVal === '' || editVal === false;
    if (isBaseEmpty && isEditEmpty) continue;

    if (field === 'endTime') {
      const effectiveStart = editedItem.startTime || (baseItem && baseItem.startTime);
      if (editVal && effectiveStart) {
        const startMs = Date.parse(effectiveStart);
        const endMs = Date.parse(editVal);
        if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs < startMs) {
          continue;
        }
      }
      const baseSameAsBaseStart =
        baseVal === undefined ||
        baseVal === null ||
        baseVal === '' ||
        (baseItem && baseVal === baseItem.startTime);
      if (editVal === effectiveStart && baseSameAsBaseStart) continue;
    }

    if (JSON.stringify(editVal) !== JSON.stringify(baseVal)) {
      diff[field] = editVal;
      hasDiff = true;
    }
  }

  if (editedItem.starAttendees !== undefined) {
    const editAttendees = Array.isArray(editedItem.starAttendees) ? editedItem.starAttendees : [];
    const baseAttendees = (baseItem && Array.isArray(baseItem.starAttendees)) ? baseItem.starAttendees : [];
    if (JSON.stringify(editAttendees) !== JSON.stringify(baseAttendees)) {
      diff.starAttendees = editAttendees;
      hasDiff = true;
    }
  }

  if (editedItem.linkedScheduleIds !== undefined) {
    const selfId = (editedItem.id || (baseItem && baseItem.id) || '').trim();
    const editLinked = Array.isArray(editedItem.linkedScheduleIds)
      ? editedItem.linkedScheduleIds.filter(id => id && id !== selfId)
      : [];
    const baseLinked = (baseItem && Array.isArray(baseItem.linkedScheduleIds))
      ? baseItem.linkedScheduleIds.filter(id => id && id !== selfId)
      : [];
    const s1 = [...editLinked].sort();
    const s2 = [...baseLinked].sort();
    if (editLinked.length > 0 || JSON.stringify(s1) !== JSON.stringify(s2) || (editLinked.length === 0 && baseLinked.length > 0)) {
      diff.linkedScheduleIds = [...editLinked];
      hasDiff = true;
    }
  }

  return hasDiff ? diff : null;
}

/**
 * 삭제 처리된 일정(isDeleted: true)이 기존·원격·활성 호스트 간 연관 링크를 유실하지 않도록 보존/동기화한다.
 * @param {object} sourceOverrides
 * @param {object} [customSchedules]
 * @param {object|null} [remoteOverrides]
 * @param {Map|object|null} [preDeleteLinksMap]
 * @param {Map|object|null} [liveActiveHostLinks]
 * @returns {object}
 */
export function preserveDeletedLinkedScheduleIds(
  sourceOverrides,
  customSchedules = {},
  remoteOverrides = null,
  preDeleteLinksMap = null,
  liveActiveHostLinks = null
) {
  if (!sourceOverrides || typeof sourceOverrides !== 'object') return sourceOverrides;

  const remoteSrc = (remoteOverrides && remoteOverrides.sourceOverrides && typeof remoteOverrides.sourceOverrides === 'object')
    ? remoteOverrides.sourceOverrides
    : {};

  const deletedHostIds = new Set();
  for (const container of [sourceOverrides, customSchedules]) {
    if (!container || typeof container !== 'object') continue;
    for (const [id, obj] of Object.entries(container)) {
      if (id && obj && typeof obj === 'object' && obj.isDeleted) {
        deletedHostIds.add(id);
      }
    }
  }

  const effectiveActiveHosts = new Map();
  const ingestLiveEntry = (hostId, links) => {
    const cid = normalizeCanonicalId(hostId);
    if (!cid || deletedHostIds.has(cid) || !Array.isArray(links)) return;
    effectiveActiveHosts.set(cid, new Set(normalizeLinkedScheduleIds(links, cid)));
  };
  if (liveActiveHostLinks instanceof Map) {
    for (const [hostId, links] of liveActiveHostLinks.entries()) {
      ingestLiveEntry(hostId, links);
    }
  } else if (liveActiveHostLinks && typeof liveActiveHostLinks === 'object') {
    for (const [hostId, links] of Object.entries(liveActiveHostLinks)) {
      ingestLiveEntry(hostId, links);
    }
  }

  for (const container of [sourceOverrides, customSchedules]) {
    if (!container || typeof container !== 'object') continue;
    for (const [hostId, hostObj] of Object.entries(container)) {
      const cid = normalizeCanonicalId(hostId);
      if (!cid || !hostObj || typeof hostObj !== 'object' || hostObj.isDeleted) continue;
      if (Array.isArray(hostObj.linkedScheduleIds)) {
        effectiveActiveHosts.set(cid, new Set(normalizeLinkedScheduleIds(hostObj.linkedScheduleIds, cid)));
      }
    }
  }

  for (const [dKey, dObj] of Object.entries(sourceOverrides)) {
    if (!dKey || !dObj || typeof dObj !== 'object' || !dObj.isDeleted) continue;

    const linkSet = new Set();
    const addCandidate = (id) => {
      const cid = normalizeCanonicalId(id);
      if (cid && cid !== dKey) linkSet.add(cid);
    };

    const preLinks = preDeleteLinksMap instanceof Map
      ? preDeleteLinksMap.get(dKey)
      : (preDeleteLinksMap && typeof preDeleteLinksMap === 'object' ? preDeleteLinksMap[dKey] : null);
    if (Array.isArray(preLinks)) preLinks.forEach(addCandidate);

    const remoteLinks = remoteSrc[dKey] && remoteSrc[dKey].linkedScheduleIds;
    if (Array.isArray(remoteLinks)) remoteLinks.forEach(addCandidate);

    for (const [hostId, hostLinkSet] of effectiveActiveHosts.entries()) {
      if (hostId === dKey) continue;
      if (hostLinkSet.has(dKey)) {
        linkSet.add(hostId);
      } else {
        linkSet.delete(hostId);
      }
    }

    const finalLinks = Array.from(linkSet).sort();
    if (finalLinks.length > 0) {
      dObj.linkedScheduleIds = finalLinks;
    } else {
      delete dObj.linkedScheduleIds;
    }
  }

  return sourceOverrides;
}

/**
 * 시작 일정으로부터 양방향/N-hop으로 연결된 모든 연관 일정을 BFS 전이적 폐포로 수집한다.
 * @param {object|null} startItem
 * @param {Array<object>} [allList]
 * @param {Function|null} [getItemKeys] Optional key extractor `(item) => string[]`
 * @returns {Array<object>}
 */
export function buildScheduleClusterTransitive(startItem, allList = [], getItemKeys = null) {
  if (!startItem) return [];
  const list = Array.isArray(allList) ? allList : [];
  const cluster = [];
  const visitedKeys = new Set();
  const queue = [startItem];

  const extractKeys = (item) => {
    if (!item || typeof item !== 'object') return [];
    if (typeof getItemKeys === 'function') {
      return Array.from(new Set((getItemKeys(item) || []).filter(Boolean)));
    }
    const keys = [];
    if (item.id) keys.push(item.id);
    if (item._originKey) keys.push(item._originKey);
    return Array.from(new Set(keys));
  };

  extractKeys(startItem).forEach(k => visitedKeys.add(k));

  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    if (!cluster.includes(cur)) {
      cluster.push(cur);
    }

    const curKeys = extractKeys(cur);
    curKeys.forEach(k => visitedKeys.add(k));

    // 1. 순방향 탐색
    const linkedIds = Array.isArray(cur.linkedScheduleIds) ? cur.linkedScheduleIds : [];
    for (const tId of linkedIds) {
      if (!tId) continue;
      const matched = list.find(cand => extractKeys(cand).includes(tId));
      if (matched && !cluster.includes(matched)) {
        const mKeys = extractKeys(matched);
        if (!mKeys.some(k => visitedKeys.has(k))) {
          mKeys.forEach(k => visitedKeys.add(k));
          queue.push(matched);
        }
      }
    }

    // 2. 역방향 탐색
    for (const cand of list) {
      if (!cand || cand === cur || cluster.includes(cand)) continue;
      const candKeys = extractKeys(cand);
      if (candKeys.some(k => visitedKeys.has(k))) continue;

      const cLinked = Array.isArray(cand.linkedScheduleIds) ? cand.linkedScheduleIds : [];
      if (curKeys.some(k => cLinked.includes(k))) {
        candKeys.forEach(k => visitedKeys.add(k));
        queue.push(cand);
      }
    }
  }

  return cluster;
}

function getSourceRank(item) {
  if (!item || typeof item !== 'object') return 0;
  const src = String(item.source || '').toLowerCase();
  const id = String(item.id || '');
  if (item._isCustom || src === 'custom' || id.startsWith('custom_')) return 4;
  if (src === 'mnet' || id.startsWith('mnet_')) return 3;
  if (src === 'youtube' || id.startsWith('yt_')) return 2;
  if (src === 'blip' || id.startsWith('blip_')) return 1;
  return 0;
}

/**
 * 클러스터 대표 일정 선출 알고리즘 (DATA_SPECIFICATION v2.0 & Architecture Spec v2.0 통일 규칙):
 * 1) isPrimary: true > 2) custom > mnet > youtube > blip > 3) 시간 구체성(!isAllday > isAllday) > 4) ID localeCompare
 * @param {Array<object>} cluster
 * @returns {object|null}
 */
export function determineClusterPrimary(cluster) {
  if (!Array.isArray(cluster) || cluster.length === 0) return null;
  const candidates = cluster.filter(c => c && typeof c === 'object');
  if (candidates.length === 0) return null;
  if (candidates.length === 1) return candidates[0];

  const sorted = [...candidates].sort((a, b) => {
    const priA = a.isPrimary ? 1 : 0;
    const priB = b.isPrimary ? 1 : 0;
    if (priB !== priA) return priB - priA;

    const rankA = getSourceRank(a);
    const rankB = getSourceRank(b);
    if (rankB !== rankA) return rankB - rankA;

    const timedA = a.isAllday ? 0 : 1;
    const timedB = b.isAllday ? 0 : 1;
    if (timedB !== timedA) return timedB - timedA;

    return String(a.id || a._originKey || '').localeCompare(String(b.id || b._originKey || ''));
  });

  return sorted[0];
}

/**
 * 클러스터 내 일정들을 대표 일정 기준으로 단일 합성 레코드로 병합한다.
 * 대표 일정의 title을 우선 보존하고 빈 보조 필드만 서브 일정에서 보충한다.
 * @param {Array<object>} cluster
 * @param {object} [options]
 * @param {boolean} [options.preserveLegacyExtField=false]
 * @returns {object|null}
 */
export function synthesizeCluster(cluster, options = {}) {
  const primary = determineClusterPrimary(cluster);
  if (!primary) return null;

  const { preserveLegacyExtField = false } = options;
  const secondaries = cluster.filter(c => c && typeof c === 'object' && c !== primary && (!primary.id || c.id !== primary.id));
  const synthetic = { ...primary };

  const fillFields = ['title', 'url', 'location', 'channel', 'message', 'typeText', 'thumbnail'];
  for (const sec of secondaries) {
    for (const field of fillFields) {
      if (!synthetic[field] && sec[field]) {
        synthetic[field] = sec[field];
      }
    }

    if (Array.isArray(sec.starAttendees) && sec.starAttendees.length > 0) {
      if (!Array.isArray(synthetic.starAttendees) || synthetic.starAttendees.length === 0) {
        synthetic.starAttendees = [...sec.starAttendees];
      } else {
        const existNames = new Set(synthetic.starAttendees.map(a => (a && (a.name || a.nickname || '')).trim()).filter(Boolean));
        const newOnes = sec.starAttendees.filter(a => {
          const n = a && (a.name || a.nickname || '').trim();
          return n && !existNames.has(n);
        });
        if (newOnes.length > 0) {
          synthetic.starAttendees = [...synthetic.starAttendees, ...newOnes];
        }
      }
    }

    if (Array.isArray(sec.mediaIds) && sec.mediaIds.length > 0) {
      const mergedMedia = new Set(Array.isArray(synthetic.mediaIds) ? synthetic.mediaIds : []);
      for (const mId of sec.mediaIds) {
        if (mId) mergedMedia.add(mId);
      }
      if (mergedMedia.size > 0) {
        synthetic.mediaIds = Array.from(mergedMedia);
      }
    }

    if (preserveLegacyExtField && !synthetic.extField && sec.extField) {
      synthetic.extField = sec.extField;
    }
  }

  if (synthetic.endTime && synthetic.startTime) {
    const startMs = Date.parse(synthetic.startTime);
    const endMs = Date.parse(synthetic.endTime);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs < startMs) {
      delete synthetic.endTime;
    }
  }

  const selfKeys = new Set([synthetic.id, synthetic._originKey].filter(Boolean));
  const linkedIds = Array.from(new Set(
    cluster.flatMap(c => (c && typeof c === 'object') ? [c.id, ...(Array.isArray(c.linkedScheduleIds) ? c.linkedScheduleIds : [])] : [])
  )).filter(id => id && !selfKeys.has(id));

  if (linkedIds.length > 0) {
    synthetic.linkedScheduleIds = linkedIds;
  } else {
    delete synthetic.linkedScheduleIds;
  }

  return synthetic;
}
