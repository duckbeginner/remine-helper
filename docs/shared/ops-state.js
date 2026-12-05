// docs/shared/ops-state.js
// Ops 포털 v2.0 단일 상태 모델({ masterItems, baseOverrides, draftOverrides }) 순수 ESM 엔진.
// 어떠한 Node 내장 모듈(fs, path 등)이나 브라우저 DOM 전역(window, document 등)에도 의존하지 않는다.

import {
  CANONICAL_ID_PREFIX_REGEX,
  normalizeCanonicalId,
  normalizeLinkedScheduleIds,
  computePureDiff,
  preserveDeletedLinkedScheduleIds
} from './schedule-core.js';

export const SAFE_OVERRIDE_FIELDS = [
  'title', 'startTime', 'endTime', 'isAllday', 'typeId', 'typeText',
  'channel', 'location', 'url', 'thumbnail', 'isOfficialYoutube', 'message',
  'starAttendees', 'isPrimary'
];

const DEFAULT_PIPELINE_CONFIG = {
  mode: 'auto',
  approvedScheduleIds: []
};

function cloneFilterRules(rules) {
  if (!rules || typeof rules !== 'object') return null;
  return {
    enabled: rules.enabled !== false,
    excludeShorts: rules.excludeShorts !== false,
    excludeTypes: Array.isArray(rules.excludeTypes) ? [...rules.excludeTypes] : [],
    excludeChannels: Array.isArray(rules.excludeChannels) ? [...rules.excludeChannels] : [],
    excludeKeywords: Array.isArray(rules.excludeKeywords) ? [...rules.excludeKeywords] : []
  };
}

function clonePipelineConfig(cfg) {
  if (!cfg || typeof cfg !== 'object') {
    return { mode: 'auto', approvedScheduleIds: [] };
  }
  return {
    mode: cfg.mode === 'review' ? 'review' : 'auto',
    approvedScheduleIds: Array.isArray(cfg.approvedScheduleIds)
      ? Array.from(new Set(cfg.approvedScheduleIds.filter(id => typeof id === 'string' && id.trim())))
      : []
  };
}

/**
 * 빈 v2.0 오버라이드 스냅샷 객체를 생성한다.
 * @param {object|null} [defaultFilterRules]
 * @returns {object}
 */
export function createEmptyOverridesV2(defaultFilterRules = null) {
  return {
    version: '2.0.0',
    sourceOverrides: {},
    customSchedules: {},
    filterRules: cloneFilterRules(defaultFilterRules),
    pipelineConfig: { ...DEFAULT_PIPELINE_CONFIG, approvedScheduleIds: [] }
  };
}

/**
 * v2.0 오버라이드 객체의 깊은 복제본을 생성한다.
 * @param {object|null} ov
 * @returns {object}
 */
export function cloneOverridesV2(ov) {
  if (!ov || typeof ov !== 'object') return createEmptyOverridesV2();
  return {
    version: '2.0.0',
    sourceOverrides: JSON.parse(JSON.stringify(ov.sourceOverrides || {})),
    customSchedules: JSON.parse(JSON.stringify(ov.customSchedules || {})),
    filterRules: cloneFilterRules(ov.filterRules),
    pipelineConfig: clonePipelineConfig(ov.pipelineConfig)
  };
}

/**
 * 스케줄 객체가 필수 스키마(id, title, 유효한 startTime)를 만족하는지 검증한다.
 * @param {object|null} item
 * @returns {boolean}
 */
export function isValidScheduleItem(item) {
  if (!item || typeof item !== 'object') return false;
  if (!item.id || typeof item.id !== 'string' || !item.id.trim()) return false;
  if (!item.title || typeof item.title !== 'string' || !item.title.trim()) return false;
  if (!item.startTime || typeof item.startTime !== 'string') return false;
  return !Number.isNaN(new Date(item.startTime).getTime());
}

/**
 * 원격 또는 로컬 v2.0 오버라이드 JSON을 정규화한다.
 * v1.0 레거시 키(deleted[], modified{}, created[])는 무시하며 비표준 키를 차단한다.
 * @param {object|null} raw
 * @param {object|null} [defaultFilterRules]
 * @returns {object}
 */
export function normalizeOverridesV2(raw, defaultFilterRules = null) {
  const out = createEmptyOverridesV2(defaultFilterRules);
  if (!raw || typeof raw !== 'object') return out;

  if (raw.filterRules && typeof raw.filterRules === 'object' && Array.isArray(raw.filterRules.excludeKeywords)) {
    out.filterRules = cloneFilterRules(raw.filterRules);
  }
  if (raw.pipelineConfig && typeof raw.pipelineConfig === 'object') {
    out.pipelineConfig = clonePipelineConfig(raw.pipelineConfig);
  }

  if (raw.customSchedules && typeof raw.customSchedules === 'object' && !Array.isArray(raw.customSchedules)) {
    for (const [cKey, cVal] of Object.entries(raw.customSchedules)) {
      if (!cKey || !cVal || typeof cVal !== 'object') continue;
      const cid = normalizeCanonicalId(cVal.id || cKey);
      if (!cid || !cid.startsWith('custom_')) continue;
      if (!isValidScheduleItem({ ...cVal, id: cid })) continue;

      const entry = { ...cVal, id: cid, _isCustom: true, isDeleted: Boolean(cVal.isDeleted) };
      if (Array.isArray(entry.linkedScheduleIds)) {
        entry.linkedScheduleIds = normalizeLinkedScheduleIds(entry.linkedScheduleIds, cid);
      }
      out.customSchedules[cid] = entry;
    }
  }

  if (raw.sourceOverrides && typeof raw.sourceOverrides === 'object' && !Array.isArray(raw.sourceOverrides)) {
    for (const [sKey, sVal] of Object.entries(raw.sourceOverrides)) {
      if (!sKey || !sVal || typeof sVal !== 'object') continue;
      const sid = normalizeCanonicalId(sKey);
      if (!sid || sid.startsWith('custom_')) continue;

      const entry = { ...sVal };
      if (entry.isDeleted) {
        const cleanedLinks = Array.isArray(entry.linkedScheduleIds)
          ? normalizeLinkedScheduleIds(entry.linkedScheduleIds, sid)
          : [];
        out.sourceOverrides[sid] = cleanedLinks.length > 0
          ? { isDeleted: true, linkedScheduleIds: cleanedLinks }
          : { isDeleted: true };
      } else {
        if (Array.isArray(entry.linkedScheduleIds)) {
          entry.linkedScheduleIds = normalizeLinkedScheduleIds(entry.linkedScheduleIds, sid);
        }
        out.sourceOverrides[sid] = entry;
      }
    }
  }

  return out;
}

/**
 * 읽기 전용 masterItems와 draftOverrides를 순수 결합하여 화면 렌더링용 일정 배열을 파생한다.
 * masterItems 원본을 변이시키지 않으며 linkedScheduleIds는 강제 합집합 대신 오버라이드로 직접 대체한다.
 * @param {Array<object>} [masterItems]
 * @param {object|null} [draftOverrides]
 * @returns {Array<object>}
 */
export function deriveSchedules(masterItems = [], draftOverrides = null) {
  const ov = draftOverrides || createEmptyOverridesV2();
  const srcOv = ov.sourceOverrides || {};
  const customMap = ov.customSchedules || {};
  const seenIds = new Set();

  const derived = (Array.isArray(masterItems) ? masterItems : []).map(rawItem => {
    if (!rawItem || !isValidScheduleItem(rawItem)) return null;
    const origId = rawItem.id;
    const origSource = rawItem.source;
    seenIds.add(origId);

    const itemCopy = {
      ...rawItem,
      starAttendees: Array.isArray(rawItem.starAttendees) ? rawItem.starAttendees.map(a => ({ ...a })) : rawItem.starAttendees,
      linkedScheduleIds: Array.isArray(rawItem.linkedScheduleIds) ? normalizeLinkedScheduleIds(rawItem.linkedScheduleIds, origId) : undefined
    };

    const mod = srcOv[origId];
    if (mod && typeof mod === 'object') {
      if (mod.isDeleted) {
        itemCopy._isDeleted = true;
        itemCopy.isDeleted = true;
        if (Array.isArray(mod.linkedScheduleIds)) {
          itemCopy.linkedScheduleIds = normalizeLinkedScheduleIds(mod.linkedScheduleIds, origId);
        }
      } else {
        for (const f of SAFE_OVERRIDE_FIELDS) {
          if (mod[f] !== undefined) {
            if (f === 'starAttendees') itemCopy[f] = Array.isArray(mod[f]) ? [...mod[f]] : [];
            else if (f === 'isPrimary') itemCopy[f] = Boolean(mod[f]);
            else itemCopy[f] = mod[f];
          }
        }
        if (mod.linkedScheduleIds !== undefined) {
          itemCopy.linkedScheduleIds = normalizeLinkedScheduleIds(mod.linkedScheduleIds, origId);
        }
        itemCopy._isModified = true;
      }
    }

    if (origId) itemCopy.id = origId;
    if (origSource) itemCopy.source = origSource;
    itemCopy._originKey = origId;
    return itemCopy;
  }).filter(Boolean);

  for (const [cId, cObj] of Object.entries(customMap)) {
    if (!cObj || !isValidScheduleItem(cObj)) continue;
    const id = cObj.id || cId;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    const isDel = Boolean(cObj.isDeleted);
    derived.push({
      ...cObj,
      id,
      _originKey: id,
      _isCustom: true,
      _isDeleted: isDel,
      isDeleted: isDel,
      linkedScheduleIds: Array.isArray(cObj.linkedScheduleIds) ? normalizeLinkedScheduleIds(cObj.linkedScheduleIds, id) : undefined
    });
  }

  for (const [sId, sVal] of Object.entries(srcOv)) {
    if (!sVal || seenIds.has(sId)) continue;
    if (!CANONICAL_ID_PREFIX_REGEX.test(sId)) continue;
    if (!isValidScheduleItem({ ...sVal, id: sId })) continue;
    seenIds.add(sId);
    const isDel = Boolean(sVal.isDeleted);
    derived.push({
      ...sVal,
      id: sId,
      _originKey: sId,
      _isModified: !isDel,
      _isDeleted: isDel,
      isDeleted: isDel,
      linkedScheduleIds: Array.isArray(sVal.linkedScheduleIds) ? normalizeLinkedScheduleIds(sVal.linkedScheduleIds, sId) : undefined
    });
  }

  return derived;
}

/**
 * baseOverrides 대비 draftOverrides의 변경(스테이징) 내역을 산출한다.
 * @param {object} baseOverrides
 * @param {object} draftOverrides
 * @returns {object}
 */
export function computeStagingSummary(baseOverrides, draftOverrides) {
  const base = baseOverrides || createEmptyOverridesV2();
  const draft = draftOverrides || createEmptyOverridesV2();
  const baseSrc = base.sourceOverrides || {};
  const draftSrc = draft.sourceOverrides || {};
  const baseCustom = base.customSchedules || {};
  const draftCustom = draft.customSchedules || {};

  const modifiedIds = [];
  const deletedIds = [];
  const restoredIds = [];
  const createdIds = [];

  const allSrcKeys = new Set([...Object.keys(baseSrc), ...Object.keys(draftSrc)]);
  for (const id of allSrcKeys) {
    const bVal = baseSrc[id];
    const dVal = draftSrc[id];
    if (JSON.stringify(bVal || null) === JSON.stringify(dVal || null)) continue;

    if (!dVal) {
      restoredIds.push(id);
    } else if (dVal.isDeleted) {
      deletedIds.push(id);
    } else {
      modifiedIds.push(id);
    }
  }

  const allCustomKeys = new Set([...Object.keys(baseCustom), ...Object.keys(draftCustom)]);
  for (const id of allCustomKeys) {
    const bVal = baseCustom[id];
    const dVal = draftCustom[id];
    if (JSON.stringify(bVal || null) === JSON.stringify(dVal || null)) continue;

    if (!bVal && dVal) {
      createdIds.push(id);
    } else if (dVal && dVal.isDeleted && !(bVal && bVal.isDeleted)) {
      deletedIds.push(id);
    } else if (bVal && bVal.isDeleted && dVal && !dVal.isDeleted) {
      restoredIds.push(id);
    } else {
      modifiedIds.push(id);
    }
  }

  const filterChanged = JSON.stringify(base.filterRules || null) !== JSON.stringify(draft.filterRules || null);
  const basePipe = clonePipelineConfig(base.pipelineConfig);
  const draftPipe = clonePipelineConfig(draft.pipelineConfig);
  const modeChanged = basePipe.mode !== draftPipe.mode;
  const newlyApprovedIds = draftPipe.approvedScheduleIds.filter(id => !basePipe.approvedScheduleIds.includes(id));

  const totalCount =
    modifiedIds.length +
    deletedIds.length +
    restoredIds.length +
    createdIds.length +
    (filterChanged ? 1 : 0) +
    (modeChanged ? 1 : 0) +
    newlyApprovedIds.length;

  return {
    modifiedIds,
    deletedIds,
    restoredIds,
    createdIds,
    filterChanged,
    modeChanged,
    newlyApprovedIds,
    totalCount
  };
}

/**
 * 편집 모달/신규 등록 결과를 draftOverrides에 반영한 새 상태 객체를 반환한다.
 * @param {Array<object>} masterItems
 * @param {object} draftOverrides
 * @param {object} editedItem
 * @param {object} [options]
 * @param {Array<object>} [options.linkedUpdates] 연관 일정의 변경된 linkedScheduleIds 목록 (`{ id, linkedScheduleIds }`)
 * @returns {object}
 */
export function applyEditToDraft(masterItems, draftOverrides, editedItem, options = {}) {
  if (!editedItem || !editedItem.id) {
    throw new Error('editedItem.id가 필요합니다.');
  }
  if (editedItem.startTime && editedItem.endTime) {
    const startMs = Date.parse(editedItem.startTime);
    const endMs = Date.parse(editedItem.endTime);
    if (!Number.isNaN(startMs) && !Number.isNaN(endMs) && endMs < startMs) {
      throw new Error('종료 일시는 시작 일시보다 빠를 수 없습니다.');
    }
  }

  const next = cloneOverridesV2(draftOverrides);
  const masterMap = new Map((masterItems || []).filter(Boolean).map(m => [m.id, m]));

  const applySingle = (entity) => {
    const id = entity.id;
    const isCustom = Boolean(entity._isCustom || String(id).startsWith('custom_'));
    if (isCustom) {
      const cleaned = {
        ...entity,
        id,
        _isCustom: true,
        isDeleted: Boolean(entity.isDeleted)
      };
      delete cleaned._originKey;
      delete cleaned._isModified;
      delete cleaned._isDeleted;
      if (Array.isArray(cleaned.linkedScheduleIds)) {
        cleaned.linkedScheduleIds = normalizeLinkedScheduleIds(cleaned.linkedScheduleIds, id);
      }
      next.customSchedules[id] = cleaned;
      delete next.sourceOverrides[id];
      return;
    }

    const baseMaster = masterMap.get(id) || null;
    const diff = computePureDiff(baseMaster, entity);
    if (diff) {
      next.sourceOverrides[id] = diff;
    } else {
      delete next.sourceOverrides[id];
    }
  };

  applySingle(editedItem);

  const derivedNow = deriveSchedules(masterItems, next);
  const derivedMap = new Map(derivedNow.map(it => [it.id, it]));
  for (const upd of options.linkedUpdates || []) {
    if (!upd || !upd.id || upd.id === editedItem.id) continue;
    const partner = derivedMap.get(upd.id);
    if (!partner) continue;
    applySingle({
      ...partner,
      linkedScheduleIds: normalizeLinkedScheduleIds(upd.linkedScheduleIds, upd.id)
    });
  }

  return next;
}

/**
 * 대상 일정 또는 연관 클러스터 전체의 숨김/복구를 draftOverrides에 반영한다.
 * 단일 다일 일정과 묶음 일정 모두 Canonical ID만 사용해 가상키(title) 오염을 차단한다.
 * @param {Array<object>} masterItems
 * @param {object} draftOverrides
 * @param {string} targetId
 * @param {Array<object>} [clusterItems]
 * @returns {object}
 */
export function toggleClusterDeleteInDraft(masterItems, draftOverrides, targetId, clusterItems = []) {
  const next = cloneOverridesV2(draftOverrides);
  const targetIds = Array.from(new Set(
    (Array.isArray(clusterItems) && clusterItems.length > 0 ? clusterItems.map(c => c && (c.id || c._originKey)) : [targetId])
      .map(id => normalizeCanonicalId(id) || (typeof id === 'string' && id.trim() ? id.trim() : ''))
      .filter(Boolean)
  ));
  if (targetIds.length === 0) return next;

  const isCurrentlyDeleted = (id) => {
    if (id.startsWith('custom_')) {
      return Boolean(next.customSchedules[id] && next.customSchedules[id].isDeleted);
    }
    return Boolean(next.sourceOverrides[id] && next.sourceOverrides[id].isDeleted);
  };

  const shouldRestore = targetIds.some(isCurrentlyDeleted);
  const masterMap = new Map((masterItems || []).filter(Boolean).map(m => [m.id, m]));
  const derivedMap = new Map(deriveSchedules(masterItems, next).map(d => [d.id, d]));

  for (const id of targetIds) {
    if (id.startsWith('custom_')) {
      if (next.customSchedules[id]) {
        next.customSchedules[id].isDeleted = !shouldRestore;
      }
      continue;
    }

    if (shouldRestore) {
      if (next.sourceOverrides[id] && next.sourceOverrides[id].isDeleted) {
        delete next.sourceOverrides[id];
      }
    } else {
      const liveItem = derivedMap.get(id);
      const baseItem = masterMap.get(id);
      const links = normalizeLinkedScheduleIds(
        (liveItem && liveItem.linkedScheduleIds) || (baseItem && baseItem.linkedScheduleIds) || [],
        id
      );
      next.sourceOverrides[id] = links.length > 0
        ? { isDeleted: true, linkedScheduleIds: links }
        : { isDeleted: true };
    }
  }

  return next;
}

/**
 * 특정 공식 일정의 수정/삭제 오버라이드를 제거하여 마스터 원본으로 복원한다.
 * @param {object} draftOverrides
 * @param {string} targetId
 * @returns {object}
 */
export function restoreScheduleToMasterInDraft(draftOverrides, targetId) {
  const next = cloneOverridesV2(draftOverrides);
  if (targetId && next.sourceOverrides[targetId]) {
    delete next.sourceOverrides[targetId];
  }
  return next;
}

/**
 * 두 일정 간의 연관 연결을 상호 해제하여 draftOverrides에 반영한다.
 * @param {Array<object>} masterItems
 * @param {object} draftOverrides
 * @param {string} idA
 * @param {string} idB
 * @param {Array<object>} [derivedSchedules]
 * @returns {object}
 */
export function unlinkPairInDraft(masterItems, draftOverrides, idA, idB, derivedSchedules = null) {
  const list = Array.isArray(derivedSchedules) ? derivedSchedules : deriveSchedules(masterItems, draftOverrides);
  const itemA = list.find(s => s && s.id === idA);
  const itemB = list.find(s => s && s.id === idB);

  let next = cloneOverridesV2(draftOverrides);
  if (itemA) {
    const linksA = normalizeLinkedScheduleIds(itemA.linkedScheduleIds || [], idA).filter(id => id !== idB);
    next = applyEditToDraft(masterItems, next, { ...itemA, linkedScheduleIds: linksA });
  }
  if (itemB) {
    const linksB = normalizeLinkedScheduleIds(itemB.linkedScheduleIds || [], idB).filter(id => id !== idA);
    next = applyEditToDraft(masterItems, next, { ...itemB, linkedScheduleIds: linksB });
  }
  return next;
}

/**
 * 클러스터 내 대표 일정(isPrimary: true/false)을 지정해 draftOverrides에 반영한다.
 * @param {Array<object>} masterItems
 * @param {object} draftOverrides
 * @param {string} targetId
 * @param {Array<object>} clusterItems
 * @returns {object}
 */
export function setClusterPrimaryInDraft(masterItems, draftOverrides, targetId, clusterItems = []) {
  let next = cloneOverridesV2(draftOverrides);
  for (const c of clusterItems || []) {
    if (!c || !c.id) continue;
    const shouldBePrimary = c.id === targetId;
    if (Boolean(c.isPrimary) === shouldBePrimary && !(next.sourceOverrides[c.id] && next.sourceOverrides[c.id].isPrimary !== undefined)) {
      continue;
    }
    next = applyEditToDraft(masterItems, next, { ...c, isPrimary: shouldBePrimary });
  }
  return next;
}

function countLinksInOverrides(srcObj, customObj) {
  let count = 0;
  for (const container of [srcObj, customObj]) {
    if (!container || typeof container !== 'object') continue;
    for (const val of Object.values(container)) {
      if (val && Array.isArray(val.linkedScheduleIds) && val.linkedScheduleIds.length > 0) {
        count++;
      }
    }
  }
  return count;
}

/**
 * Fail-Closed 서킷 브레이커: 원격 기준선(실패 시 로컬 baseOverrides) 대비 급감 시 저장을 차단한다.
 * @param {object|null} remoteOverrides
 * @param {object|null} baseOverrides
 * @param {object} nextSourceOverrides
 * @param {object} nextCustomSchedules
 * @returns {boolean}
 */
export function evaluateCircuitBreaker(remoteOverrides, baseOverrides, nextSourceOverrides, nextCustomSchedules) {
  const remoteSrc = remoteOverrides && remoteOverrides.sourceOverrides && typeof remoteOverrides.sourceOverrides === 'object'
    ? remoteOverrides.sourceOverrides
    : null;
  const remoteCustom = remoteOverrides && remoteOverrides.customSchedules && typeof remoteOverrides.customSchedules === 'object'
    ? remoteOverrides.customSchedules
    : null;

  const baseSrc = baseOverrides && baseOverrides.sourceOverrides ? baseOverrides.sourceOverrides : {};
  const baseCustom = baseOverrides && baseOverrides.customSchedules ? baseOverrides.customSchedules : {};

  const baselineSourceCount = remoteSrc ? Object.keys(remoteSrc).length : Object.keys(baseSrc).length;
  const baselineCustomCount = remoteCustom ? Object.keys(remoteCustom).length : Object.keys(baseCustom).length;
  const baselineLinkCount = remoteOverrides
    ? countLinksInOverrides(remoteSrc, remoteCustom)
    : countLinksInOverrides(baseSrc, baseCustom);

  const newSourceCount = Object.keys(nextSourceOverrides || {}).length;
  const newCustomCount = Object.keys(nextCustomSchedules || {}).length;
  const newLinkCount = countLinksInOverrides(nextSourceOverrides, nextCustomSchedules);

  if (baselineSourceCount >= 100 && newSourceCount < baselineSourceCount * 0.7) {
    throw new Error(`[안전 차단기] 기존 데이터(${baselineSourceCount}건) 대비 수정/삭제 내역이 ${newSourceCount}건으로 30% 이상 급감하여 저장이 중단되었습니다.`);
  }
  if (baselineSourceCount >= 10 && baselineSourceCount < 100 && newSourceCount < baselineSourceCount * 0.5) {
    throw new Error(`[안전 차단기] 기존 데이터(${baselineSourceCount}건) 대비 수정/삭제 내역이 ${newSourceCount}건으로 50% 이상 급감하여 저장이 중단되었습니다.`);
  }
  if (baselineCustomCount >= 10 && newCustomCount < baselineCustomCount * 0.5) {
    throw new Error(`[안전 차단기] 기존 커스텀 일정(${baselineCustomCount}건)이 ${newCustomCount}건으로 50% 이상 급감하여 저장이 중단되었습니다.`);
  }
  if (baselineLinkCount >= 30 && newLinkCount < baselineLinkCount * 0.7) {
    throw new Error(`[안전 차단기] 기존 연결 일정(${baselineLinkCount}건)이 ${newLinkCount}건으로 30% 이상 급감하여 저장이 중단되었습니다.`);
  }
  if (baselineLinkCount >= 10 && baselineLinkCount < 30 && newLinkCount < baselineLinkCount * 0.5) {
    throw new Error(`[안전 차단기] 기존 연결 일정(${baselineLinkCount}건)이 ${newLinkCount}건으로 50% 이상 급감하여 저장이 중단되었습니다.`);
  }

  return true;
}

/**
 * 엔티티 스코프 3-Way 병합(baseOverrides vs draftOverrides vs remoteOverrides)을 수행하고,
 * 삭제 링크 대칭 보존 및 Fail-Closed 서킷 브레이커를 실행한다.
 * @param {object} baseOverrides
 * @param {object} draftOverrides
 * @param {object|null} remoteOverrides
 * @param {Array<object>} [liveDerivedSchedules]
 * @returns {{ mergedOverrides: object, conflicts: string[] }}
 */
export function mergeOverrides3Way(baseOverrides, draftOverrides, remoteOverrides, liveDerivedSchedules = []) {
  const base = normalizeOverridesV2(baseOverrides);
  const draft = normalizeOverridesV2(draftOverrides);
  const remote = remoteOverrides ? normalizeOverridesV2(remoteOverrides) : null;
  const conflicts = [];

  const mergeEntityMap = (baseMap, draftMap, remoteMap) => {
    if (!remoteMap) return JSON.parse(JSON.stringify(draftMap));
    const merged = {};
    const allIds = new Set([
      ...Object.keys(baseMap || {}),
      ...Object.keys(draftMap || {}),
      ...Object.keys(remoteMap || {})
    ]);

    for (const id of allIds) {
      const bStr = JSON.stringify(baseMap[id] ?? null);
      const dStr = JSON.stringify(draftMap[id] ?? null);
      const rStr = JSON.stringify(remoteMap[id] ?? null);

      const localChanged = bStr !== dStr;
      const remoteChanged = bStr !== rStr;

      if (localChanged && remoteChanged && dStr !== rStr) {
        conflicts.push(id);
        merged[id] = draftMap[id];
      } else if (localChanged) {
        if (draftMap[id] !== undefined) merged[id] = draftMap[id];
      } else if (remoteChanged) {
        if (remoteMap[id] !== undefined) merged[id] = remoteMap[id];
      } else if (draftMap[id] !== undefined) {
        merged[id] = draftMap[id];
      }
    }
    return JSON.parse(JSON.stringify(merged));
  };

  const mergedSource = mergeEntityMap(
    base.sourceOverrides,
    draft.sourceOverrides,
    remote ? remote.sourceOverrides : null
  );
  const mergedCustom = mergeEntityMap(
    base.customSchedules,
    draft.customSchedules,
    remote ? remote.customSchedules : null
  );

  // 삭제 일정의 기존/활성 링크 보존
  const preDeleteLinksMap = new Map();
  for (const srcMap of [base.sourceOverrides, remote ? remote.sourceOverrides : null]) {
    if (!srcMap) continue;
    for (const [id, val] of Object.entries(srcMap)) {
      if (val && val.isDeleted && Array.isArray(val.linkedScheduleIds) && val.linkedScheduleIds.length > 0) {
        const cur = preDeleteLinksMap.get(id) || [];
        preDeleteLinksMap.set(id, Array.from(new Set([...cur, ...val.linkedScheduleIds])));
      }
    }
  }
  const liveActiveHostLinks = new Map();
  for (const item of liveDerivedSchedules || []) {
    if (!item || item._isDeleted || !item.id) continue;
    liveActiveHostLinks.set(item.id, normalizeLinkedScheduleIds(item.linkedScheduleIds || [], item.id));
  }
  preserveDeletedLinkedScheduleIds(mergedSource, mergedCustom, remote, preDeleteLinksMap, liveActiveHostLinks);

  evaluateCircuitBreaker(remote, base, mergedSource, mergedCustom);

  const filterChanged = JSON.stringify(base.filterRules) !== JSON.stringify(draft.filterRules);
  const mergedFilterRules = filterChanged
    ? cloneFilterRules(draft.filterRules)
    : cloneFilterRules((remote && remote.filterRules) || draft.filterRules);

  const modeChanged = (base.pipelineConfig && base.pipelineConfig.mode) !== (draft.pipelineConfig && draft.pipelineConfig.mode);
  const mergedMode = modeChanged
    ? draft.pipelineConfig.mode
    : ((remote && remote.pipelineConfig && remote.pipelineConfig.mode) || draft.pipelineConfig.mode);
  const baseApprovedSet = new Set((base.pipelineConfig && base.pipelineConfig.approvedScheduleIds) || []);
  const draftApprovedSet = new Set((draft.pipelineConfig && draft.pipelineConfig.approvedScheduleIds) || []);
  const remoteApprovedArr = (remote && remote.pipelineConfig && Array.isArray(remote.pipelineConfig.approvedScheduleIds))
    ? remote.pipelineConfig.approvedScheduleIds
    : [];
  const mergedApprovedSet = new Set(remoteApprovedArr.filter(id => draftApprovedSet.has(id) || !baseApprovedSet.has(id)));
  for (const id of draftApprovedSet) mergedApprovedSet.add(id);
  const mergedPipelineConfig = clonePipelineConfig({
    mode: mergedMode,
    approvedScheduleIds: Array.from(mergedApprovedSet)
  });

  const mergedOverrides = {
    version: '2.0.0',
    updatedAt: new Date().toISOString(),
    sourceOverrides: mergedSource,
    customSchedules: mergedCustom,
    ...(mergedFilterRules ? { filterRules: mergedFilterRules } : {}),
    pipelineConfig: mergedPipelineConfig
  };

  return { mergedOverrides, conflicts };
}
