// tests/docs/embed-schedule.test.js
// 웹 임베드 목록형 페이지 및 자동 갱신 PNG 보드 단일 렌더러(SSOT) 단위 테스트

import { TestRunner, assert } from '../test-helper.js';
import {
  selectUpcomingSchedules,
  computeScheduleBoardFingerprint,
  renderScheduleRowHTML,
  renderGroupedScheduleRowsHTML,
  renderScheduleBoardCardHTML,
  collectScheduleLinks,
  buildMediaEmbedsHTML
} from '../../docs/embed/schedule-renderer.js';

export async function run() {
  const runner = new TestRunner('Docs - Embed Schedule Renderer (SSOT)');
  runner.run();

  runner.test('selectUpcomingSchedules: 과거 7일 포함, 8일+ 제외, 오늘 진행 중 다일 포함, 최대 limit건 정렬', () => {
    const now = new Date('2026-12-08T13:00:00Z'); // KST 2026-12-08 22:00
    const items = [
      { id: 'too_old', title: '10일 전 일정', startTime: '2026-11-28T18:00:00+09:00' },
      { id: 'past_7d', title: '최근 3일 전 일정', startTime: '2026-12-05T18:00:00+09:00' },
      { id: 'ongoing_1', title: '진행 중 팝업', startTime: '2026-12-06T10:00:00+09:00', endTime: '2026-12-10T20:00:00+09:00', isAllday: true },
      { id: 'future_2', title: '크리스마스 방송', startTime: '2026-12-25T19:00:00+09:00' },
      { id: 'future_1', title: '내일 방송', startTime: '2026-12-09T18:00:00+09:00' },
      { id: 'future_3', title: '내년 콘서트', startTime: '2027-02-19T00:00:00+09:00', isAllday: true }
    ];

    const selected = selectUpcomingSchedules(items, { now, limit: 3, pastDays: 7 });
    assert.strictEqual(selected.length, 4, '과거 7일(1건) + 예정(3건) = 4건');
    assert.strictEqual(selected[0].id, 'past_7d');
    assert.strictEqual(selected[1].id, 'ongoing_1');
    assert.strictEqual(selected[2].id, 'future_1');
    assert.strictEqual(selected[3].id, 'future_2');
    assert.deepStrictEqual(selectUpcomingSchedules([], { now, limit: 12, pastDays: 7 }), []);
  });

  runner.test('computeScheduleBoardFingerprint: 동일 입력은 동일 지문, 내용/날짜 변경 시 즉시 변경', () => {
    const items = [
      { id: 'a1', title: '<UP코노2>', startTime: '2026-12-10T19:00:00+09:00', typeText: '방송' }
    ];
    const fp1 = computeScheduleBoardFingerprint(items, '2026-12-08');
    const fp2 = computeScheduleBoardFingerprint(items, '2026-12-08');
    const fpChangedTitle = computeScheduleBoardFingerprint(
      [{ ...items[0], title: '<UP코노2> (수정)' }],
      '2026-12-08'
    );
    const fpChangedDate = computeScheduleBoardFingerprint(items, '2026-12-09');

    assert.strictEqual(fp1, fp2);
    assert.notStrictEqual(fp1, fpChangedTitle);
    assert.notStrictEqual(fp1, fpChangedDate);
  });

  runner.test('renderScheduleRowHTML & renderGroupedScheduleRowsHTML: 일자 그룹핑, 과거 톤 다운, 멤버 아이콘 제거, XSS 이스케이프', () => {
    const pastItem = {
      id: 'p1',
      title: '지난 시상식',
      startTime: '2026-12-05T18:00:00+09:00',
      typeText: '공연',
      starAttendees: [{ name: '원이' }]
    };
    const sameDay1 = {
      id: 'd1',
      title: '크리스마스 특집 <script>alert(1)</script>',
      startTime: '2026-12-24T16:30:00+09:00',
      typeText: '방송',
      location: 'KINTEX',
      starAttendees: [{ name: '원이' }, { name: '제나' }]
    };
    const sameDay2 = {
      id: 'd2',
      title: '<UP코노2>',
      startTime: '2026-12-24T19:00:00+09:00',
      typeText: '방송'
    };

    const rowHtml = renderScheduleRowHTML(sameDay1, { isActive: true, index: 1 });
    assert(rowHtml.includes('schedule-time-col') && rowHtml.includes('오후 4:30'), '시간 컬럼이 포함되어야 합니다.');
    assert(rowHtml.includes('schedule-primary') && rowHtml.includes('schedule-ext-info'), '제목/배지 영역과 장소 영역이 분리되어야 합니다.');
    assert(!rowHtml.includes('attendee-mini-avatar'), '목록 행에는 참석 멤버 아바타가 없어야 합니다.');
    assert(!rowHtml.includes('<script>alert(1)</script>'), 'XSS 스크립트가 이스케이프되어야 합니다.');

    const groupedHtml = renderGroupedScheduleRowsHTML([pastItem, sameDay1, sameDay2], { todayKst: '2026-12-08' });
    assert(groupedHtml.includes('2026년 12월'), '월 구분 헤더가 포함되어야 합니다.');
    assert(groupedHtml.includes('schedule-date-divider') && !groupedHtml.includes('schedule-date-line'), '상단 날짜 헤더가 포함되고 우측 가로선은 제거되어야 합니다.');
    assert(groupedHtml.includes('schedule-day-group is-past'), '과거 일정 그룹에 is-past 톤 다운 클래스가 붙어야 합니다.');
    const dayGroupMatches = groupedHtml.match(/class="schedule-day-group/g) || [];
    assert.strictEqual(dayGroupMatches.length, 2, '12/05(1그룹) + 12/24 2건(1그룹) = 총 2개 일자 그룹이어야 합니다.');
  });

  runner.test('renderScheduleBoardCardHTML & collectScheduleLinks: 카드 마크업 및 mediaIds URL 복원', () => {
    const links = collectScheduleLinks({
      url: 'https://x.com/CoupangPlay/status/2120311020577239430',
      mediaIds: ['yt:dQw4w9WgXcQ', 'x:2120311020577239430']
    });
    assert.strictEqual(links.length, 2);
    assert(links.includes('https://x.com/CoupangPlay/status/2120311020577239430'));
    assert(links.includes('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));

    const cardHtml = renderScheduleBoardCardHTML([], {
      updatedLabel: '12/08 22:00 갱신',
      todayKst: '2026-12-08',
      currentYear: 2026,
      iconBasePath: '../icons'
    });
    assert(cardHtml.includes('id="scheduleBoardCard"'), '카드 루트 ID가 존재해야 합니다.');
    assert(cardHtml.includes('예정된 스케줄이 없습니다.'), '빈 상태 안내 문구가 포함되어야 합니다.');
  });

  runner.test('buildMediaEmbedsHTML: X/Instagram/TikTok/YouTube/본문 URL 원본 임베드 생성 및 중복 제거', () => {
    const xAndIgHtml = buildMediaEmbedsHTML({
      url: 'https://x.com/CoupangPlay/status/2120311020577239430',
      mediaIds: ['x:2120311020577239430', 'ig:Df_fBw-hazL'],
      message: '본문 내 틱톡 링크 https://www.tiktok.com/@rescene_official/video/7400000000000000001 및 단축 https://vt.tiktok.com/ZSabc123/'
    }, { isDark: true });

    assert(xAndIgHtml.includes('https://platform.twitter.com/embed/Tweet.html?id=2120311020577239430&theme=dark'), 'X 다크 임베드 iframe이 생성되어야 합니다.');
    assert.strictEqual((xAndIgHtml.match(/2120311020577239430/g) || []).length, 1, '동일 트윗 ID는 1회만 임베드되어야 합니다.');
    assert(xAndIgHtml.includes('https://www.instagram.com/p/Df_fBw-hazL/embed/captioned/?theme=dark'), 'Instagram 다크 임베드 iframe이 생성되어야 합니다.');
    assert(xAndIgHtml.includes('https://www.tiktok.com/embed/v2/7400000000000000001'), 'TikTok 임베드 iframe이 생성되어야 합니다.');
    assert(xAndIgHtml.includes('https://vt.tiktok.com/ZSabc123/'), 'TikTok 단축 링크 카드가 생성되어야 합니다.');
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('embed-schedule.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
