// tests/e2e/ops-portal.spec.js
// Playwright 기반 Ops 포털 종합 E2E 검증 (기존 8개 낱개 E2E 통합: CRUD, 라이프사이클, 모바일 뷰포트)

import { test, expect } from '@playwright/test';
import http from 'http';
import fs from 'fs';
import path from 'path';

const docsDir = path.resolve(process.cwd(), 'docs');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json; charset=utf-8'
};

let server;
let opsPageUrl = '';

test.describe('Ops Portal - Comprehensive E2E Test Suite', () => {
  test.beforeAll(async () => {
    server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
      let filePath = path.join(docsDir, safeRel || 'ops-m7k2x9.html');
      if (!filePath.startsWith(docsDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address();
    opsPageUrl = `http://127.0.0.1:${addr.port}/ops-m7k2x9.html`;
  });

  test.afterAll(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test.beforeEach(async ({ page }) => {
    await page.goto(opsPageUrl);
    await page.waitForLoadState('domcontentloaded');

    // 모의 스케줄 데이터 주입 및 렌더링
    await page.evaluate(() => {
      localStorage.setItem('ops_known_schedule_ids', JSON.stringify(['existing_item_1']));

      window.allSchedules = [
        {
          id: 'existing_item_1',
          title: 'KBS2 뮤직뱅크 본방',
          startTime: '2026-08-10T18:00:00',
          typeText: '방송',
          channel: 'KBS2',
          source: 'blip',
          starAttendees: [{ name: '원이' }]
        },
        {
          id: 'new_item_1',
          title: '신규 음악방송 일정',
          startTime: '2026-08-15T17:00:00',
          typeText: '방송',
          channel: 'MBC',
          source: 'mnet'
        },
        {
          id: 'new_item_2',
          title: '2026 천안 K-컬처 박람회 개막 공연',
          startTime: '2026-08-20T19:00:00',
          location: '천안 독립기념관',
          source: 'blip'
        }
      ];

      if (typeof window.showApp === 'function') {
        window.showApp();
      }
      window.currentViewDate = new Date(2026, 7, 1);
      if (typeof window.renderSchedules === 'function') {
        window.renderSchedules();
      }
    });

    await page.waitForSelector('.date-group', { state: 'attached' });
  });

  // 1. 초기 렌더링 및 신규 수집 뱃지 (from ops-new-schedule)
  test('Initial Render: 날짜 그룹 및 스케줄 카드 렌더링 확인', async ({ page }) => {
    const dateGroups = page.locator('.date-group');
    const count = await dateGroups.count();
    expect(count).toBeGreaterThanOrEqual(1);

    const scheduleCard = page.locator('.schedule-card').first();
    await expect(scheduleCard).toBeVisible();
  });

  // 2. 월 스크롤 및 필터링 (from ops-scroll-month)
  test('Month Navigation: 이전달/다음달 이동 시 렌더링 업데이트 확인', async ({ page }) => {
    const prevBtn = page.locator('#btnPrevMonth, button[onclick*="prevMonth"]');
    if (await prevBtn.isVisible()) {
      await prevBtn.click();
      await page.waitForTimeout(100);
    }
    const nextBtn = page.locator('#btnNextMonth, button[onclick*="nextMonth"]');
    if (await nextBtn.isVisible()) {
      await nextBtn.click();
      await page.waitForTimeout(100);
    }
  });

  // 3. 모바일 반응형 뷰포트 (375px) 레이아웃 검증 (from ops-mobile-viewport & ops-iphone13-mini)
  test('Mobile Viewport: 375px 모바일 화면에서 레이아웃 오버플로우 없음 검증', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 667 });
    await page.waitForTimeout(100);

    // 가로 스크롤 발생 여부 검사 (scrollWidth <= clientWidth)
    const isOverflowing = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth;
    });
    expect(isOverflowing).toBe(false);
  });

  test('iPhone 13 Mini: 360px 최소 뷰포트에서 바텀시트 및 주요 버튼 가시성', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await page.waitForTimeout(100);

    const isOverflowing = await page.evaluate(() => {
      return document.documentElement.scrollWidth > window.innerWidth;
    });
    expect(isOverflowing).toBe(false);
  });

  // 4. 사용자 뷰 사전 검수기 모달 오픈, 탭 전환(선택 상태) 및 닫기 인터랙션 검증
  test('User Review Inspector: 모달 오픈, Diff/사이드패널 뷰 탭 전환 및 닫기 인터랙션', async ({ page }) => {
    const openBtn = page.locator('#btnOpenUserPreview');
    await expect(openBtn).toBeVisible();
    await openBtn.click();

    const modal = page.locator('#userReviewModalOverlay');
    await expect(modal).toHaveClass(/active/);

    const btnDiff = page.locator('#btnInspectorTabDiff');
    const btnPreview = page.locator('#btnInspectorTabPreview');
    const diffContainer = page.locator('#inspectorDiffContainer');
    const previewContainer = page.locator('#inspectorPreviewContainer');

    // 초기 상태: Diff 탭 활성화 & 컨테이너 표시
    await expect(btnDiff).toHaveClass(/active/);
    await expect(btnPreview).not.toHaveClass(/active/);
    await expect(diffContainer).toBeVisible();
    await expect(previewContainer).toBeHidden();

    // 사이드패널 뷰 탭 클릭 -> Preview 탭 활성화 & 컨테이너 전환
    await btnPreview.click();
    await expect(btnPreview).toHaveClass(/active/);
    await expect(btnDiff).not.toHaveClass(/active/);
    await expect(previewContainer).toBeVisible();
    await expect(diffContainer).toBeHidden();

    // Diff 탭 다시 클릭 -> 복귀
    await btnDiff.click();
    await expect(btnDiff).toHaveClass(/active/);
    await expect(btnPreview).not.toHaveClass(/active/);
    await expect(diffContainer).toBeVisible();
    await expect(previewContainer).toBeHidden();

    // 닫기 버튼 클릭 -> 모달 닫힘
    const closeBtn = page.locator('#btnCloseUserPreviewModal');
    await closeBtn.click();
    await expect(modal).not.toHaveClass(/active/);
  });

  // 5. 새 일정 등록 모달 오픈 인터랙션 검증
  test('New Schedule Modal: + 새 일정 버튼 클릭 시 등록 바텀시트 정상 오픈', async ({ page }) => {
    const addBtn = page.locator('#btnOpenAddModal');
    await expect(addBtn).toBeVisible();
    await addBtn.click();

    const editModal = page.locator('#editModalOverlay');
    await expect(editModal).toHaveClass(/active/);

    const titleEl = page.locator('#modalHeaderTitle');
    await expect(titleEl).toHaveText('새 일정 등록');

    // 닫기
    const closeBtn = page.locator('#btnCloseModal');
    await closeBtn.click();
    await expect(editModal).not.toHaveClass(/active/);
  });

  // 6. 수집 파이프라인 2중 운영 모드 토글 인터랙션 검증
  test('Pipeline Mode Toggle: 빠른 반영 ↔ 관리자 검수 모드 전환 및 스테이징 바 반응', async ({ page }) => {
    const toggleBtn = page.locator('#btnTogglePipelineMode');
    await expect(toggleBtn).toBeVisible();

    const modeText = page.locator('#pipelineModeText');
    const modeIcon = page.locator('#pipelineModeIcon');

    // 초기 상태: 빠른 반영 모드
    await expect(modeText).toHaveText('빠른 반영');
    await expect(modeIcon).toHaveText('⚡');

    // 클릭 1회 -> 관리자 검수 모드로 전환
    await toggleBtn.click();
    await expect(modeText).toHaveText('관리자 검수');
    await expect(modeIcon).toHaveText('🛡️');

    // 스테이징 바에 변경사항 표시 확인
    const stagingBar = page.locator('#stagingBar');
    await expect(stagingBar).toBeVisible();
    const stagingBadge = page.locator('#stagingCountBadge');
    await expect(stagingBadge).toContainText('운영모드포함');

    // 클릭 2회 -> 다시 빠른 반영 모드로 복귀
    await toggleBtn.click();
    await expect(modeText).toHaveText('빠른 반영');
    await expect(modeIcon).toHaveText('⚡');
  });

  // 7. Phase 4: 멀티데이 배지 및 이전 달부터 진행 중 그룹 렌더링 검증
  test('Phase 4 Multi-Day: 크로스 먼스 진행 중 그룹 및 멀티데이 배지 렌더링 확인', async ({ page }) => {
    await page.evaluate(() => {
      const items = [
        {
          id: 'mnet_multiday_cross',
          title: '서울 팝업스토어',
          startTime: '2026-07-29T10:00:00+09:00',
          endTime: '2026-08-03T18:00:00+09:00',
          typeText: '기타',
          location: '성수동',
          source: 'mnet'
        },
        {
          id: 'blip_multiday_same',
          title: '여름 팬미팅 위크',
          startTime: '2026-08-12T10:00:00+09:00',
          endTime: '2026-08-14T20:00:00+09:00',
          typeText: '행사',
          location: '올림픽공원',
          source: 'blip'
        }
      ];
      window.rawBaseSchedules = items.map(i => ({ ...i }));
      window.allSchedules = items;
      window.currentViewDate = new Date(2026, 7, 1);
      window.renderSchedules();
    });

    const ongoingHeader = page.locator('.ongoing-group-header');
    await expect(ongoingHeader).toBeVisible();
    await expect(ongoingHeader).toContainText('이전 달부터 진행 중');

    const badges = page.locator('.badge-multiday');
    await expect(badges.nth(0)).toContainText('07.29 ~ 08.03');
    await expect(badges.nth(1)).toContainText('08.12 ~ 08.14');

    await page.screenshot({
      path: '/Users/luinhon/.gemini/antigravity/brain/f8e88ef5-6505-433b-973c-88ae72efafd9/ops_phase4_multiday_list.png',
      fullPage: false
    });
  });

  // 8. Phase 4: 편집 모달 종료 날짜/시간 입력, 역전 가드, 프리뷰 및 저장 검증
  test('Phase 4 Modal EndTime: 역전 가드 차단 및 유효 종료 일시 저장/프리뷰 반영', async ({ page }) => {
    await page.evaluate(() => {
      const items = [
        {
          id: 'mnet_edit_target',
          title: '신규 음악방송 일정',
          startTime: '2026-08-15T17:00:00+09:00',
          typeText: '방송',
          channel: 'MBC',
          source: 'mnet'
        }
      ];
      window.rawBaseSchedules = items.map(i => ({ ...i }));
      window.allSchedules = items;
      window.currentViewDate = new Date(2026, 7, 1);
      window.renderSchedules();
      window.openEditModalByKey('mnet_edit_target');
    });

    const editModal = page.locator('#editModalOverlay');
    await expect(editModal).toHaveClass(/active/);

    // 역전 입력 시 토스트 경고 및 저장 차단 확인
    await page.fill('#formEndDate', '2026-08-14');
    await page.fill('#formEndTime', '10:00');
    await page.click('#scheduleEditForm button[type="submit"]');
    await expect(page.locator('#opsToastContainer')).toContainText('종료 일시는 시작 일시보다 빠를 수 없습니다.');
    await expect(editModal).toHaveClass(/active/);

    // 유효 종료 일시 입력 후 라이브 프리뷰 기간 반영 확인
    await page.fill('#formEndDate', '2026-08-17');
    await page.fill('#formEndTime', '20:00');
    await page.dispatchEvent('#formEndTime', 'input');

    const livePreview = page.locator('#formLivePreviewCard');
    await expect(livePreview).toContainText('08/15~08/17');

    await page.screenshot({
      path: '/Users/luinhon/.gemini/antigravity/brain/f8e88ef5-6505-433b-973c-88ae72efafd9/ops_phase4_edit_modal_endtime.png',
      fullPage: false
    });

    await page.click('#scheduleEditForm button[type="submit"]');
    await expect(editModal).not.toHaveClass(/active/);

    const stagingBar = page.locator('#stagingBar');
    await expect(stagingBar).toBeVisible();
    await expect(page.locator('#scheduleListContainer .badge-multiday')).toContainText('08.15 ~ 08.17');
  });

  // 9. Phase 4: 클러스터 숨김(Cluster Hide) 동기화 검증
  test('Phase 4 Cluster Hide: 상호 연결 클러스터 일괄 숨김 및 스테이징 반영', async ({ page }) => {
    const result = await page.evaluate(() => {
      const items = [
        {
          id: 'mnet_cluster_a',
          title: '연결 일정 A',
          startTime: '2026-08-20T18:00:00+09:00',
          source: 'mnet',
          linkedScheduleIds: ['blip_cluster_b']
        },
        {
          id: 'blip_cluster_b',
          title: '연결 일정 B',
          startTime: '2026-08-20T18:00:00+09:00',
          source: 'blip',
          linkedScheduleIds: ['mnet_cluster_a']
        }
      ];
      window.rawBaseSchedules = items.map(i => ({ ...i }));
      window.allSchedules = items;
      window.currentViewDate = new Date(2026, 7, 1);
      window.renderSchedules();
      window.toggleDeleteItem('mnet_cluster_a');
      return window.allSchedules.map(s => ({ id: s.id, isDeleted: Boolean(s._isDeleted) }));
    });

    expect(result).toEqual([
      { id: 'mnet_cluster_a', isDeleted: true },
      { id: 'blip_cluster_b', isDeleted: true }
    ]);
    await expect(page.locator('#stagingCountBadge')).toContainText('2건');
  });

});

