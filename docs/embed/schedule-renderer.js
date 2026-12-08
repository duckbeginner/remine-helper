// docs/embed/schedule-renderer.js
// 웹 목록 전용 페이지(docs/embed/schedule.html) 및 자동 PNG 보드 공용 단일 렌더러(SSOT)

const MEMBER_FILE_MAP = {
  원이: 'member_woni.jpeg',
  리브: 'member_liv.jpeg',
  미나미: 'member_minami.jpeg',
  메이: 'member_may.jpeg',
  제나: 'member_zena.jpeg'
};

export function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseSafeDate(dateInput) {
  if (!dateInput || typeof dateInput !== 'string') return null;
  const trimmed = dateInput.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const [y, m, d] = trimmed.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d, -9, 0, 0));
    return isNaN(dt.getTime()) ? null : dt;
  }
  const dt = new Date(trimmed);
  return isNaN(dt.getTime()) ? null : dt;
}

const WEEKDAYS_KO = ['일', '월', '화', '수', '목', '금', '토'];

export function getKstParts(dateInput) {
  const dt = dateInput instanceof Date ? dateInput : parseSafeDate(dateInput);
  if (!dt || isNaN(dt.getTime())) return null;
  const kst = new Date(dt.getTime() + 9 * 60 * 60 * 1000);
  const year = kst.getUTCFullYear();
  const month = String(kst.getUTCMonth() + 1).padStart(2, '0');
  const day = String(kst.getUTCDate()).padStart(2, '0');
  const hours = kst.getUTCHours();
  const minutes = String(kst.getUTCMinutes()).padStart(2, '0');
  const weekday = WEEKDAYS_KO[kst.getUTCDay()];
  return {
    year,
    month,
    day,
    hours,
    minutes,
    weekday,
    ymd: `${year}-${month}-${day}`
  };
}

export function getKstDateString(dateInput) {
  const parts = getKstParts(dateInput);
  return parts ? parts.ymd : '';
}

export function cleanDisplayTitle(title, maxLength = 0) {
  if (!title) return '';
  const cleaned = String(title).replace(/\s+/g, ' ').trim();
  if (maxLength > 0 && cleaned.length > maxLength) {
    return `${cleaned.slice(0, maxLength - 1)}…`;
  }
  return cleaned;
}

export function resolveMediaIdToUrl(mediaId) {
  if (!mediaId || typeof mediaId !== 'string') return '';
  if (/^https?:\/\//i.test(mediaId)) return mediaId;
  if (mediaId.startsWith('yt:')) {
    const raw = mediaId.slice(3);
    const [id, query] = raw.split('?');
    return query ? `https://www.youtube.com/watch?v=${id}&${query}` : `https://www.youtube.com/watch?v=${id}`;
  }
  if (mediaId.startsWith('x:')) {
    return `https://x.com/i/status/${mediaId.slice(2)}`;
  }
  if (mediaId.startsWith('ig:')) {
    return `https://www.instagram.com/p/${mediaId.slice(3)}/`;
  }
  if (mediaId.startsWith('tt:')) {
    return `https://www.tiktok.com/@rescene_official/video/${mediaId.slice(3)}`;
  }
  return '';
}

export function extractYouTubeIdFromUrl(url) {
  if (!url || typeof url !== 'string') return '';
  const m = url.match(/(?:youtube\.com\/(?:watch\?v=|shorts\/|embed\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : '';
}

export function collectScheduleLinks(item) {
  if (!item || typeof item !== 'object') return [];
  const seenUrls = new Set();
  const seenKeys = new Set();
  const links = [];
  const getDedupKey = (u) => {
    const yt = extractYouTubeIdFromUrl(u);
    if (yt) return `yt:${yt}`;
    const xMatch = u.match(/(?:x\.com|twitter\.com)\/[^/]+\/status\/(\d+)/i);
    if (xMatch) return `x:${xMatch[1]}`;
    const igMatch = u.match(/instagram\.com\/(?:[a-zA-Z0-9_.]+\/)?(?:p|reel|tv)\/([a-zA-Z0-9_-]+)/i);
    if (igMatch) return `ig:${igMatch[1]}`;
    return u;
  };
  const addUrl = (u) => {
    if (!u || typeof u !== 'string' || !/^https?:\/\//i.test(u)) return;
    const clean = u.replace(/[),.;]+$/, '');
    const key = getDedupKey(clean);
    if (seenUrls.has(clean) || seenKeys.has(key)) return;
    seenUrls.add(clean);
    seenKeys.add(key);
    links.push(clean);
  };
  addUrl(item.url);
  addUrl(item.link);
  if (Array.isArray(item.mediaIds)) {
    for (const token of item.mediaIds) {
      addUrl(resolveMediaIdToUrl(token));
    }
  }
  const textSources = [item.detail, item.description, item.message];
  for (const txt of textSources) {
    if (!txt || typeof txt !== 'string') continue;
    const matches = txt.match(/https?:\/\/[^\s<>"']+/g) || [];
    for (const m of matches) {
      addUrl(m);
    }
  }
  return links;
}

export function buildMediaEmbedsHTML(item, { isDark = false } = {}) {
  const links = collectScheduleLinks(item);
  if (links.length === 0) return '';

  const themeStr = isDark ? 'dark' : 'light';
  const htmls = [];
  const seenEmbedKeys = new Set();

  for (const url of links) {
    const ytId = extractYouTubeIdFromUrl(url);
    if (ytId) {
      if (!seenEmbedKeys.has(`yt:${ytId}`)) {
        seenEmbedKeys.add(`yt:${ytId}`);
        htmls.push(`
          <a class="embed-youtube-card" href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer">
            <img src="https://i.ytimg.com/vi/${escapeHtml(ytId)}/hqdefault.jpg" alt="YouTube" loading="lazy">
            <div class="embed-youtube-caption">▶ YouTube에서 보기 ↗</div>
          </a>
        `);
      }
      continue;
    }

    const igMatch = url.match(/https?:\/\/(?:www\.)?instagram\.com\/(?:[a-zA-Z0-9_.]+\/)?(?:p|reel|tv)\/([a-zA-Z0-9_-]+)/i);
    if (igMatch) {
      const postId = igMatch[1];
      if (!seenEmbedKeys.has(`ig:${postId}`)) {
        seenEmbedKeys.add(`ig:${postId}`);
        htmls.push(`
          <div class="embed-sns-frame embed-sns-instagram">
            <iframe loading="lazy" src="https://www.instagram.com/p/${escapeHtml(postId)}/embed/captioned/?theme=${themeStr}" scrolling="no" frameborder="0" allowtransparency="true" allowfullscreen></iframe>
          </div>
        `);
      }
      continue;
    }

    const xMatch = url.match(/https?:\/\/(?:www\.)?(?:twitter\.com|x\.com)\/[a-zA-Z0-9_]+\/status\/([0-9]+)/i);
    if (xMatch) {
      const tweetId = xMatch[1];
      if (!seenEmbedKeys.has(`x:${tweetId}`)) {
        seenEmbedKeys.add(`x:${tweetId}`);
        htmls.push(`
          <div class="embed-sns-frame embed-sns-twitter">
            <iframe loading="lazy" src="https://platform.twitter.com/embed/Tweet.html?id=${escapeHtml(tweetId)}&theme=${themeStr}" scrolling="no" frameborder="0"></iframe>
          </div>
        `);
      }
      continue;
    }

    const ttMatch = url.match(/https?:\/\/(?:www\.)?tiktok\.com\/@[a-zA-Z0-9_.]+\/video\/([0-9]+)/i);
    if (ttMatch) {
      const videoId = ttMatch[1];
      if (!seenEmbedKeys.has(`tt:${videoId}`)) {
        seenEmbedKeys.add(`tt:${videoId}`);
        htmls.push(`
          <div class="embed-sns-frame embed-sns-tiktok">
            <iframe loading="lazy" src="https://www.tiktok.com/embed/v2/${escapeHtml(videoId)}" scrolling="no" frameborder="0" allowfullscreen></iframe>
          </div>
        `);
      }
      continue;
    }

    const vtMatch = url.match(/https?:\/\/vt\.tiktok\.com\/([a-zA-Z0-9_-]+)/i);
    if (vtMatch) {
      const fullVtUrl = `https://vt.tiktok.com/${vtMatch[1]}/`;
      if (!seenEmbedKeys.has(`vt:${vtMatch[1]}`)) {
        seenEmbedKeys.add(`vt:${vtMatch[1]}`);
        htmls.push(`
          <a class="embed-tiktok-short-card" href="${escapeHtml(fullVtUrl)}" target="_blank" rel="noopener noreferrer">
            <span>🎵 TikTok 숏폼 영상 보러가기</span>
            <span class="embed-tiktok-short-cta">열기 ↗</span>
          </a>
        `);
      }
    }
  }

  return htmls.join('');
}

export function getScheduleTypeInfo(item) {
  if (!item) return { typeText: '일정', bg: '#e3f2fd', color: '#1976d2' };
  let typeText = '';
  if (item.typeText && typeof item.typeText === 'string' && item.typeText.trim()) {
    typeText = item.typeText.trim();
  } else if (item.source === 'youtube') {
    typeText = '영상';
  } else if (item.typeId) {
    const typeMap = {
      1: '방송', 2: '릴리즈', 3: '영상', 4: '기념일', 5: '행사', 6: '팬이벤트', 7: '일정'
    };
    typeText = typeMap[item.typeId] || '일정';
  } else if (item.channel) {
    typeText = '방송';
  } else if (item.location) {
    typeText = '행사';
  } else {
    typeText = '일정';
  }

  let bg = '#e3f2fd';
  let color = '#1976d2';
  if (typeText.includes('영상') || typeText.includes('콘텐츠') || typeText.includes('미디어')) {
    bg = '#e0f7fa'; color = '#00838f';
  } else if (typeText.includes('방송') || typeText.includes('라디오')) {
    bg = '#ffe4ec'; color = '#d63384';
  } else if (typeText.includes('행사') || typeText.includes('공연') || typeText.includes('쇼케이스')) {
    bg = '#e2f0d9'; color = '#2e7d32';
  } else if (typeText.includes('팬사인') || typeText.includes('팬싸') || typeText.includes('팬이벤트') || typeText.includes('팬미팅')) {
    bg = '#f3e5f5'; color = '#7b1fa2';
  } else if (typeText.includes('기념일') || typeText.includes('생일')) {
    bg = '#fff9c4'; color = '#e65100';
  } else if (typeText.includes('릴리즈') || typeText.includes('발매')) {
    bg = '#ffe0b2'; color = '#bf360c';
  }
  return { typeText, bg, color };
}

export function getMemberAvatarHtml(attendees, iconBasePath = '../icons') {
  if (!Array.isArray(attendees) || attendees.length === 0) return '';
  const seen = new Set();
  const badges = [];
  for (const att of attendees) {
    const name = typeof att === 'string' ? att.trim() : String(att?.name || att?.nickname || '').trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    const file = MEMBER_FILE_MAP[name];
    if (file) {
      badges.push(
        `<img class="attendee-mini-avatar" src="${escapeHtml(iconBasePath)}/${file}" alt="${escapeHtml(name)}" title="${escapeHtml(name)}">`
      );
    }
  }
  return badges.length > 0 ? `<span class="attendee-badges">${badges.join('')}</span>` : '';
}

export function formatScheduleDateParts(item) {
  const rawDate = item.startTime || item.date;
  const start = getKstParts(rawDate);
  if (!start) return null;

  let dateText = `${start.month}/${start.day} (${start.weekday})`;
  let dayGroupKey = start.ymd;
  let effectiveEndYmd = start.ymd;
  const end = item.endTime ? getKstParts(item.endTime) : null;
  const startDt = parseSafeDate(rawDate);
  const endDt = item.endTime ? parseSafeDate(item.endTime) : null;
  if (end && startDt && endDt && endDt.getTime() > startDt.getTime() && end.ymd !== start.ymd) {
    dateText = `${start.month}/${start.day}~${end.month}/${end.day}`;
    dayGroupKey = `${start.ymd}~${end.ymd}`;
    effectiveEndYmd = end.ymd;
  }

  const isAllDay = Boolean(item.isAllday || (start.hours === 0 && start.minutes === '00' && String(rawDate).includes('T15:00:00')));
  let timeText = '종일';
  if (!isAllDay) {
    const ap = start.hours >= 12 ? '오후' : '오전';
    const displayH = start.hours % 12 || 12;
    timeText = `${ap} ${displayH}:${start.minutes}`;
  }

  return {
    dateText,
    timeText,
    dayGroupKey,
    effectiveEndYmd,
    monthKey: `${start.year}-${start.month}`,
    monthLabel: `${start.year}년 ${Number(start.month)}월`
  };
}

export function formatScheduleDateLabel(item, currentYear) {
  const rawDate = item.startTime || item.date;
  const start = getKstParts(rawDate);
  if (!start) return '';

  let dateLabel = start.year !== currentYear
    ? `'${String(start.year).slice(2)}.${start.month}/${start.day}`
    : `${start.month}/${start.day}`;

  const end = item.endTime ? getKstParts(item.endTime) : null;
  const startDt = parseSafeDate(rawDate);
  const endDt = item.endTime ? parseSafeDate(item.endTime) : null;
  if (end && startDt && endDt && endDt.getTime() > startDt.getTime() && end.ymd !== start.ymd) {
    const endPart = (end.year !== currentYear && end.year !== start.year)
      ? `'${String(end.year).slice(2)}.${end.month}/${end.day}`
      : `${end.month}/${end.day}`;
    dateLabel = `${dateLabel}~${endPart}`;
  }

  const isAllDay = Boolean(item.isAllday || (start.hours === 0 && start.minutes === '00' && String(rawDate).includes('T15:00:00')));
  let timeStr = ' 종일';
  if (!isAllDay) {
    const ap = start.hours >= 12 ? '오후' : '오전';
    const displayH = start.hours % 12 || 12;
    timeStr = ` ${ap} ${displayH}:${start.minutes}`;
  }
  return `${dateLabel}${timeStr}`;
}

export function formatScheduleModalPeriod(item) {
  const rawDate = item.startTime || item.date;
  const start = getKstParts(rawDate);
  if (!start) return '';
  const startDate = `${start.year}.${start.month}.${start.day}`;
  const isAllDay = Boolean(item.isAllday || (start.hours === 0 && start.minutes === '00' && String(rawDate).includes('T15:00:00')));
  const startTime = isAllDay ? '종일' : `${String(start.hours).padStart(2, '0')}:${start.minutes}`;

  const end = item.endTime ? getKstParts(item.endTime) : null;
  const startDt = parseSafeDate(rawDate);
  const endDt = item.endTime ? parseSafeDate(item.endTime) : null;
  if (end && startDt && endDt && endDt.getTime() > startDt.getTime() && end.ymd !== start.ymd) {
    return `${startDate} ~ ${end.year}.${end.month}.${end.day}`;
  }
  return `${startDate} (${startTime})`;
}

export function selectUpcomingSchedules(items = [], { now = new Date(), limit = 12, pastDays = 0 } = {}) {
  if (!Array.isArray(items) || items.length === 0) return [];
  const todayParts = getKstParts(now);
  if (!todayParts) return [];
  const todayYmd = todayParts.ymd;
  const minPastYmd = pastDays > 0
    ? getKstDateString(new Date(now.getTime() - pastDays * 24 * 60 * 60 * 1000))
    : '';

  const sortByStart = (a, b) => {
    const tA = parseSafeDate(a.startTime || a.date)?.getTime() || 0;
    const tB = parseSafeDate(b.startTime || b.date)?.getTime() || 0;
    return tA - tB;
  };

  const recentPast = [];
  const upcoming = [];

  for (const item of items) {
    if (!item || !item.title) continue;
    const start = getKstParts(item.startTime || item.date);
    if (!start) continue;
    const end = item.endTime ? getKstParts(item.endTime) : null;
    const effectiveEndYmd = (end && end.ymd >= start.ymd) ? end.ymd : start.ymd;
    if (effectiveEndYmd >= todayYmd) {
      upcoming.push(item);
    } else if (pastDays > 0 && minPastYmd && effectiveEndYmd >= minPastYmd) {
      recentPast.push(item);
    }
  }

  recentPast.sort(sortByStart);
  upcoming.sort(sortByStart);
  const slicedUpcoming = limit > 0 ? upcoming.slice(0, limit) : upcoming;
  return [...recentPast, ...slicedUpcoming];
}

export function computeScheduleBoardFingerprint(items = [], kstDateStr = '') {
  const payload = {
    date: String(kstDateStr || ''),
    items: (items || []).map((item) => ({
      id: item.id || '',
      title: cleanDisplayTitle(item.title || ''),
      startTime: item.startTime || item.date || '',
      endTime: item.endTime || '',
      isAllday: Boolean(item.isAllday),
      typeText: item.typeText || '',
      location: item.location || '',
      channel: item.channel || ''
    }))
  };
  return JSON.stringify(payload);
}

export function renderScheduleRowHTML(item, {
  isActive = false,
  isPast = false,
  index = 0
} = {}) {
  if (!item || !item.title) return '';
  const dateParts = formatScheduleDateParts(item);
  if (!dateParts) return '';

  const { typeText, bg, color } = getScheduleTypeInfo(item);
  const fullTitle = cleanDisplayTitle(item.title || item.message || '스케줄');
  const shortTitle = cleanDisplayTitle(fullTitle, 44);
  const extra = (item.location && String(item.location).trim())
    ? `📍 ${String(item.location).trim()}`
    : ((item.channel && String(item.channel).trim()) ? `📺 ${String(item.channel).trim()}` : '');

  return `
    <div class="schedule-item${isActive ? ' active' : ''}${isPast ? ' is-past' : ''}" data-index="${index}" data-id="${escapeHtml(item.id || '')}" title="${escapeHtml(fullTitle)}">
      <span class="schedule-time-col">${escapeHtml(dateParts.timeText)}</span>
      <div class="schedule-content">
        <span class="schedule-primary">
          <span class="schedule-type-badge" style="background:${bg}; color:${color};">${escapeHtml(typeText)}</span>
          <span class="schedule-title">${escapeHtml(shortTitle)}</span>
        </span>
        ${extra ? `<span class="schedule-ext-info">${escapeHtml(extra)}</span>` : ''}
      </div>
    </div>
  `;
}

export function renderGroupedScheduleRowsHTML(items = [], {
  todayKst = '',
  isActiveFn = null
} = {}) {
  if (!Array.isArray(items) || items.length === 0) return '';

  const monthBuckets = [];
  const monthMap = new Map();

  items.forEach((item, idx) => {
    const dateParts = formatScheduleDateParts(item);
    if (!dateParts) return;

    let monthBucket = monthMap.get(dateParts.monthKey);
    if (!monthBucket) {
      monthBucket = {
        monthKey: dateParts.monthKey,
        monthLabel: dateParts.monthLabel,
        dayGroups: [],
        dayMap: new Map()
      };
      monthMap.set(dateParts.monthKey, monthBucket);
      monthBuckets.push(monthBucket);
    }

    let dayGroup = monthBucket.dayMap.get(dateParts.dayGroupKey);
    if (!dayGroup) {
      dayGroup = {
        dayGroupKey: dateParts.dayGroupKey,
        dateText: dateParts.dateText,
        entries: []
      };
      monthBucket.dayMap.set(dateParts.dayGroupKey, dayGroup);
      monthBucket.dayGroups.push(dayGroup);
    }

    const isPast = Boolean(todayKst && dateParts.effectiveEndYmd < todayKst);
    const isActive = typeof isActiveFn === 'function' ? Boolean(isActiveFn(item, idx)) : false;
    dayGroup.entries.push({ item, idx, isPast, isActive });
  });

  return monthBuckets.map((mb) => {
    const dividerHtml = `
      <div class="month-divider" data-month="${escapeHtml(mb.monthKey)}">
        <span class="month-divider-label">${escapeHtml(mb.monthLabel)}</span>
        <span class="month-divider-line"></span>
      </div>
    `;
    const groupsHtml = mb.dayGroups.map((dg) => {
      const allPast = dg.entries.every((e) => e.isPast);
      const hasActive = dg.entries.some((e) => e.isActive);
      const rowsHtml = dg.entries
        .map((e) => renderScheduleRowHTML(e.item, { isActive: e.isActive, isPast: e.isPast, index: e.idx }))
        .join('');
      return `
        <div class="schedule-day-group${allPast ? ' is-past' : ''}${hasActive ? ' is-today' : ''}" data-day="${escapeHtml(dg.dayGroupKey)}">
          <div class="schedule-date-divider">
            <span class="schedule-date-main">${escapeHtml(dg.dateText)}</span>
          </div>
          <div class="schedule-day-entries">${rowsHtml}</div>
        </div>
      `;
    }).join('');
    return dividerHtml + groupsHtml;
  }).join('');
}

export function renderScheduleBoardCardHTML(items = [], {
  updatedLabel = '',
  todayKst = '',
  iconBasePath = '../icons',
  footerHint = '클릭 시 전체 일정 · 상세 내용 · 원문 링크 보기 ↗'
} = {}) {
  const rowsHtml = (items && items.length > 0)
    ? renderGroupedScheduleRowsHTML(items, {
      todayKst,
      isActiveFn: (item) => {
        const itemStartKst = getKstDateString(item.startTime || item.date);
        const itemEndKst = item.endTime ? getKstDateString(item.endTime) : itemStartKst;
        return Boolean(todayKst && itemStartKst && itemStartKst <= todayKst && (itemEndKst >= itemStartKst ? itemEndKst : itemStartKst) >= todayKst);
      }
    })
    : '<div class="board-empty">예정된 스케줄이 없습니다.</div>';

  return `
    <section id="scheduleBoardCard" class="board-card">
      <header class="board-header">
        <div class="board-title-group">
          <img class="board-logo" src="${escapeHtml(iconBasePath)}/logo32.png" alt="RESCENE">
          <span class="board-title">RESCENE 스케줄</span>
        </div>
        <span class="board-updated">${escapeHtml(updatedLabel)}</span>
      </header>
      <div class="board-list">${rowsHtml}</div>
      <footer class="board-footer">${escapeHtml(footerHint)}</footer>
    </section>
  `;
}
