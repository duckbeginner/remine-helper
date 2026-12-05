// tests/data-hub/schedule-pipeline.test.js
// 스케줄 데이터 파이프라인 종합 테스트 (v2.0 ID 불변성, starAttendees 보존, extField 하위 호환, 1:1 무손실 수집, YouTube 자동 합성)

import { TestRunner, assert } from '../test-helper.js';
import {
  mergeSchedulesV2,
  slimScheduleItem,
  getMonthsToFetch,
  extractYouTubeVideoId,
  generateScheduleId,
  areSchedulesDuplicate
} from '../../scripts/data-hub/collectors/schedule.js';

export async function run() {
  const runner = new TestRunner('Data Hub - Schedule Pipeline & starAttendees Integrity');
  runner.run();

  // ─────────────────────────────────────────────────────────────
  // 1. 소스별 결정론적 고유 ID 생성 및 불변성 (실제 모듈 계약 검증)
  // ─────────────────────────────────────────────────────────────
  runner.test('ID Generation: 소스별 고유 ID 결정론적 생성 및 최초 수집 ID 영구 불변성 검증', () => {
    // 1) 기존 Canonical ID가 이미 부여된 경우, 어떤 소스나 속성이 와도 기존 ID가 100% 영구 불변이어야 함 (ADR-0002)
    const existingIds = ['blip_1103438', 'mnet_custom_999', 'yt_vid_abc', 'custom_240803_123456'];
    existingIds.forEach(id => {
      assert.strictEqual(generateScheduleId('blip', { id }), id, '기존 ID는 절대 변조/재발급되지 않아야 함');
      assert.strictEqual(generateScheduleId('mnet', { id }), id, '기존 ID는 절대 변조/재발급되지 않아야 함');
      assert.strictEqual(generateScheduleId('youtube', { id }), id, '기존 ID는 절대 변조/재발급되지 않아야 함');
      assert.strictEqual(generateScheduleId('custom', { id }), id, '기존 ID는 절대 변조/재발급되지 않아야 함');
    });

    // 2) 신규 수집 시 각 소스별 결정론적 ID 생성 규칙
    assert.strictEqual(generateScheduleId('blip', { scheduleId: '1103438' }), 'blip_1103438');
    assert.strictEqual(generateScheduleId('mnet', { eventId: 'event_999' }), 'mnet_event_999');
    assert.strictEqual(generateScheduleId('youtube', { videoId: 'dQw4w9WgXcQ' }), 'yt_dQw4w9WgXcQ');

    // 3) 커스텀/수동 일정의 고유 ID 형식 검증 (custom_YYMMDD_xxxxxx)
    const customId = generateScheduleId('custom', { startTime: '2026-09-15T00:00:00+09:00', title: 'Special Festival' });
    assert(customId.startsWith('custom_260915_'), `커스텀 ID는 날짜 기반 접두사로 시작해야 함: ${customId}`);
  });

  // ─────────────────────────────────────────────────────────────
  // 2. starAttendees 보존 및 복원
  // ─────────────────────────────────────────────────────────────
  runner.test('slimScheduleItem: starAttendees 멤버 목록이 슬림화 후에도 누락 없이 보존되어야 함', () => {
    const raw = {
      id: 'blip-12345',
      title: '뮤직뱅크 본방송',
      startTime: '2026-09-15T08:00:00.000Z',
      endTime: '2026-09-15T09:30:00.000Z',
      isAllday: false,
      channel: 'KBS2',
      location: 'KBS 신관 공개홀',
      starAttendees: [
        { name: '원', profileImage: 'https://img.blip.kr/woni.jpg' },
        { name: '리브', profileImage: 'https://img.blip.kr/liv.jpg' },
        { name: '미나미', profileImage: 'https://img.blip.kr/minami.jpg' }
      ]
    };

    const slimmed = slimScheduleItem(raw);
    assert(Array.isArray(slimmed.starAttendees), 'starAttendees가 배열이어야 함');
    assert.strictEqual(slimmed.starAttendees.length, 3, '참석 멤버 3명이 모두 보존되어야 함');
    assert.strictEqual(slimmed.starAttendees[0].name, '원');
    assert.strictEqual(slimmed.starAttendees[1].name, '리브');
    assert.strictEqual(slimmed.starAttendees[2].name, '미나미');
  });

  // ─────────────────────────────────────────────────────────────
  // 3. extField 합성 배제 (v1.0.6 페이로드 슬림화 원칙: channel/location은 보존하고 extField 보조 생성은 배제)
  // ─────────────────────────────────────────────────────────────
  runner.test('slimScheduleItem: extField 부재 시 channel/location을 최상위 필드로 보존하고 불필요한 extField 합성은 배제', () => {
    const rawWithoutExt = {
      id: 'mnet-999',
      title: '엠카운트다운',
      startTime: '2026-09-17T09:00:00.000Z',
      channel: 'Mnet',
      location: 'CJ ENM 센터'
    };

    const slimmed = slimScheduleItem(rawWithoutExt);
    assert.strictEqual(slimmed.extField, undefined, 'extField는 불필요하게 보조 생성되지 않아야 함');
    assert.strictEqual(slimmed.channel, 'Mnet');
    assert.strictEqual(slimmed.location, 'CJ ENM 센터');
  });

  // ─────────────────────────────────────────────────────────────
  // 4. 동일 YouTube Video ID 자동 클러스터링 및 합성
  // ─────────────────────────────────────────────────────────────
  runner.test('mergeSchedulesV2: 동일 YouTube Video ID를 갖는 Mnet과 Blip 일정이 1건으로 자동 합성되고 starAttendees 병합', () => {
    const rawItems = [
      {
        id: 'mnet_yt_01',
        title: '[RESCENE] 신곡 MV 프리미어 공개',
        startTime: '2026-09-20T09:00:00.000Z',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        channel: 'RESCENE Official',
        source: 'mnet'
      },
      {
        id: 'blip_yt_02',
        title: '신곡 뮤직비디오 온에어',
        startTime: '2026-09-20T09:00:00.000Z',
        url: 'https://youtu.be/dQw4w9WgXcQ',
        source: 'blip',
        starAttendees: [{ name: '원' }, { name: '메이' }]
      }
    ];

    const merged = mergeSchedulesV2(rawItems, {});
    assert.strictEqual(merged.length, 1, '2건이 1건으로 합성되어야 함');
    const item = merged[0];
    assert.strictEqual(item.id, 'mnet_yt_01', '명세 v2.0 (mnet > blip) 기준 mnet_yt_01이 대표가 되어야 함');
    assert(item.url.includes('dQw4w9WgXcQ'));
    assert(item.linkedScheduleIds.includes('blip_yt_02'), '상대방 ID blip_yt_02가 포함되어야 함');
    assert(!item.linkedScheduleIds.includes('mnet_yt_01'), '자기 자신 ID는 linkedScheduleIds에 포함되지 않아야 함 (ADR-0002)');
  });

  // ─────────────────────────────────────────────────────────────
  // 5. 패스트트랙 크롤링 범위 계산 검증
  // ─────────────────────────────────────────────────────────────
  runner.test('getMonthsToFetch: 기본 실행 시 과거 1개월 ~ 미래 3개월(총 5개월) 선정 검증', () => {
    const normalMonths = getMonthsToFetch(new Date('2026-09-15'), false);
    assert.strictEqual(normalMonths.length, 5, '기본 패스트트랙은 5개월');
    assert.strictEqual(normalMonths[0].year, 2026);
    assert.strictEqual(normalMonths[0].month, 8);
    assert.strictEqual(normalMonths[4].year, 2026);
    assert.strictEqual(normalMonths[4].month, 12);

    const fullMonths = getMonthsToFetch(new Date('2026-09-15'), true);
    assert(fullMonths.length >= 36, '--full 옵션 시 최소 3년 이상 수집');
  });

  // ─────────────────────────────────────────────────────────────
  // 6. 유튜브 URL 11자리 Video ID 추출기 무결성
  // ─────────────────────────────────────────────────────────────
  runner.test('extractYouTubeVideoId: 다양한 유튜브 URL 형식에서 11자리 Video ID 추출', () => {
    assert.strictEqual(extractYouTubeVideoId('https://www.youtube.com/watch?v=AbCdEfGhIjK'), 'AbCdEfGhIjK');
    assert.strictEqual(extractYouTubeVideoId('https://youtu.be/AbCdEfGhIjK?si=123'), 'AbCdEfGhIjK');
    assert.strictEqual(extractYouTubeVideoId('https://www.youtube.com/live/AbCdEfGhIjK'), 'AbCdEfGhIjK');
    assert.strictEqual(extractYouTubeVideoId('https://example.com/other'), null);
  });

  // ─────────────────────────────────────────────────────────────
  // 7. 동일 날짜 + 정규화 제목 일치 스케줄 자동 클러스터링 및 메타데이터 합성
  // ─────────────────────────────────────────────────────────────
  runner.test('mergeSchedulesV2: 동일 날짜에 정규화 제목이 중복 판정된 Mnet과 Blip 일정이 1건으로 자동 합성되고 상호 linkedScheduleIds 보유', () => {
    const rawItems = [
      {
        id: 'mnet_festival_01',
        title: '2026 영주 시원나잇 페스타',
        startTime: '2026-08-02T10:00:00.000Z',
        source: 'mnet',
        typeText: '행사',
        location: '서천둔치 특설무대'
      },
      {
        id: 'blip_festival_02',
        title: '<2026영주 시원나잇 페스타>',
        startTime: '2026-08-02T10:00:00.000Z',
        source: 'blip',
        typeText: '행사',
        url: 'https://example.com/festival',
        starAttendees: [{ name: '미나미' }, { name: '원' }]
      }
    ];

    const merged = mergeSchedulesV2(rawItems, {});
    assert.strictEqual(merged.length, 1, '동일 날짜 및 유사 제목의 2건이 1건으로 자동 클러스터링 합성되어야 함');
    const item = merged[0];
    assert.strictEqual(item.location, '서천둔치 특설무대', 'Mnet의 위치 정보가 합성 보존되어야 함');
    assert.strictEqual(item.url, 'https://example.com/festival', 'Blip의 URL 정보가 합성 보존되어야 함');
    assert.strictEqual(item.starAttendees.length, 2, 'Blip의 starAttendees가 합성 보존되어야 함');
    const otherId1 = item.id === 'mnet_festival_01' ? 'blip_festival_02' : 'mnet_festival_01';
    assert(item.linkedScheduleIds.includes(otherId1), '상대방 ID가 linkedScheduleIds에 포함되어야 함');
    assert(!item.linkedScheduleIds.includes(item.id), '자기 자신 ID는 linkedScheduleIds에 포함되지 않아야 함 (ADR-0002)');
  });

  // ─────────────────────────────────────────────────────────────
  // 8. 동일 미디어 URL (Instagram, X/Twitter 등) 공유 스케줄 자동 클러스터링
  // ─────────────────────────────────────────────────────────────
  runner.test('mergeSchedulesV2: 동일 Instagram/SNS 링크를 공유하는 일정 간 자동 인접 엣지 형성 및 합성', () => {
    const rawItems = [
      {
        id: 'mnet_sns_01',
        title: '2026 대학교 축제 무대',
        startTime: '2026-09-18T00:00:00+09:00',
        url: 'https://www.instagram.com/p/DcyH0jMH0c1/?utm_source=ig_web_copy_link',
        source: 'mnet'
      },
      {
        id: 'blip_sns_02',
        title: '대학교 가을 비룡제',
        startTime: '2026-09-17T15:00:00.000Z',
        url: 'https://instagram.com/p/DcyH0jMH0c1',
        source: 'blip',
        channel: '대학축제'
      }
    ];

    const merged = mergeSchedulesV2(rawItems, {});
    assert.strictEqual(merged.length, 1, '동일 Instagram 포스트를 공유하는 2개 일정이 1건으로 자동 합성되어야 함');
    const item = merged[0];
    const otherId2 = item.id === 'mnet_sns_01' ? 'blip_sns_02' : 'mnet_sns_01';
    assert(item.linkedScheduleIds.includes(otherId2), '상대방 ID가 linkedScheduleIds에 포함되어야 함');
    assert(!item.linkedScheduleIds.includes(item.id), '자기 자신 ID는 linkedScheduleIds에 포함되지 않아야 함 (ADR-0002)');
    assert.strictEqual(item.channel, '대학축제');
  });

  runner.test('mergeSchedulesV2: 단독(1건) 클러스터에서도 역전 endTime 및 자기참조 linkedScheduleIds 정제', () => {
    const rawItems = [
      {
        id: 'blip_solo_01',
        title: '단독 일정 정제 테스트',
        startTime: '2026-12-05T09:00:00.000Z',
        endTime: '2026-12-04T15:00:00.000Z',
        source: 'blip',
        linkedScheduleIds: ['blip_solo_01', 'mnet_ext_02']
      }
    ];
    const merged = mergeSchedulesV2(rawItems, {});
    assert.strictEqual(merged.length, 1);
    const solo = merged[0];
    assert.strictEqual(solo.endTime, undefined, '1건 클러스터에서도 역전된 endTime은 제거되어야 함');
    assert.deepStrictEqual(solo.linkedScheduleIds, ['mnet_ext_02'], '자기 자신 ID만 제거되고 외부 유효 링크는 보존되어야 함');
  });

  // ─────────────────────────────────────────────────────────────
  // 9. 교차 날짜 동일 미디어 비병합 & 동일 날짜 동일 출처 SNS 공지 분기 회귀 검증
  // ─────────────────────────────────────────────────────────────
  runner.test('mergeSchedulesV2: 서로 다른 KST 날짜의 일정은 동일 미디어/트윗 링크를 공유해도 분리 유지', () => {
    const rawItems = [
      {
        id: 'blip_1141361',
        title: '〈NOTES : BLOOMING〉 DAY1',
        startTime: '2027-02-19T00:00:00+09:00',
        url: 'https://x.com/CoupangPlay/status/2120311020577239430',
        source: 'blip'
      },
      {
        id: 'blip_1141362',
        title: '〈NOTES : BLOOMING〉 DAY2',
        startTime: '2027-02-20T00:00:00+09:00',
        url: 'https://x.com/CoupangPlay/status/2120311020577239430',
        source: 'blip'
      },
      {
        id: 'blip_1141363',
        title: '〈NOTES : BLOOMING〉 DAY3',
        startTime: '2027-02-21T00:00:00+09:00',
        url: 'https://x.com/CoupangPlay/status/2120311020577239430',
        source: 'blip'
      },
      {
        id: 'mnet_rec_01',
        title: '배성재의 텐 (녹음방송)',
        startTime: '2025-06-27T19:00:00+09:00',
        url: 'https://www.youtube.com/watch?v=sameVid123',
        source: 'mnet'
      },
      {
        id: 'blip_air_02',
        title: '배성재의 텐 (방송일)',
        startTime: '2025-07-06T22:00:00+09:00',
        url: 'https://www.youtube.com/watch?v=sameVid123',
        source: 'blip'
      }
    ];

    const merged = mergeSchedulesV2(rawItems, {});
    assert.strictEqual(merged.length, 5, '서로 다른 날짜의 콘서트 DAY1~3 및 녹음/방송일은 각각 분리되어야 함');
    const day1 = merged.find(x => x.id === 'blip_1141361');
    assert(!day1.linkedScheduleIds || day1.linkedScheduleIds.length === 0, '교차 날짜 자동 linkedScheduleIds가 생성되지 않아야 함');
  });

  runner.test('areSchedulesDuplicate & mergeSchedulesV2: 동일 날짜·동일 출처 SNS 공지 링크(x:/ig:)는 제목 유사 시에만 합성', () => {
    const cover = {
      id: 'blip_838579',
      title: '<Dearest> Digital Cover',
      startTime: '2025-06-13T12:00:00+09:00',
      url: 'https://x.com/RESCENEofficial/status/1933147273451766268',
      source: 'blip'
    };
    const tracklist = {
      id: 'blip_838599',
      title: '<Dearest> Tracklist',
      startTime: '2025-06-13T18:00:00+09:00',
      url: 'https://x.com/RESCENEofficial/status/1933147273451766268',
      source: 'blip'
    };
    assert.strictEqual(areSchedulesDuplicate(cover, tracklist), false, '동일 출처 공지 트윗 공유 + 다른 제목은 중복이 아님');

    const showChamp1 = {
      id: 'blip_1103299',
      title: '<SHOW CHAMPION>',
      startTime: '2026-07-15T17:00:00+09:00',
      url: 'https://x.com/showchampion1/status/2076916026370121803',
      source: 'blip'
    };
    const showChamp2 = {
      id: 'blip_1103295',
      title: '스페셜 MC <SHOW CHAMPION>',
      startTime: '2026-07-15T17:00:00+09:00',
      url: 'https://x.com/showchampion1/status/2076916026370121803',
      source: 'blip'
    };
    assert.strictEqual(areSchedulesDuplicate(showChamp1, showChamp2), true, '동일 출처 + 포함 관계 제목은 중복으로 합성됨');

    const merged = mergeSchedulesV2([cover, tracklist, showChamp1, showChamp2], {});
    assert.strictEqual(merged.length, 3, 'Digital Cover, Tracklist는 분리(2건)되고 SHOW CHAMPION 2건은 합성(1건)되어야 함');
  });

  runner.test('mergeSchedulesV2 (review 모드): 교차 날짜 동일 트윗 링크로 미승인 일정이 연쇄 승인되지 않아야 함', () => {
    const rawItems = [
      {
        id: 'blip_1141361',
        title: '〈NOTES : BLOOMING〉 DAY1',
        startTime: '2027-02-19T00:00:00+09:00',
        url: 'https://x.com/CoupangPlay/status/2120311020577239430',
        source: 'blip'
      },
      {
        id: 'blip_1141362',
        title: '〈NOTES : BLOOMING〉 DAY2',
        startTime: '2027-02-20T00:00:00+09:00',
        url: 'https://x.com/CoupangPlay/status/2120311020577239430',
        source: 'blip'
      },
      {
        id: 'blip_1141363',
        title: '〈NOTES : BLOOMING〉 DAY3',
        startTime: '2027-02-21T00:00:00+09:00',
        url: 'https://x.com/CoupangPlay/status/2120311020577239430',
        source: 'blip'
      }
    ];

    const merged = mergeSchedulesV2(rawItems, {
      version: '2.0.0',
      pipelineConfig: { mode: 'review', approvedScheduleIds: ['blip_1141361'] }
    });
    assert.strictEqual(merged.length, 1, 'review 모드에서 승인된 DAY1만 배포되고 다른 날짜 DAY2/DAY3는 연쇄 승인되지 않아야 함');
    assert.strictEqual(merged[0].id, 'blip_1141361');
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('schedule-pipeline.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
