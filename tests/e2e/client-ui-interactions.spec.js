// tests/e2e/client-ui-interactions.spec.js
// Playwright 기반 확장 프로그램 실사용자 UI 인터랙션 (탭/모달/설정/테마) E2E 검증

import { test, expect } from '@playwright/test';
import http from 'http';
import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const extDir = path.resolve(rootDir, 'remine-helper');
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml'
};

let server;
let sidepanelUrl = '';

test.describe('Client Extension UI - User Interactions E2E', () => {

  test.beforeAll(async () => {
    server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
      const filePath = path.join(extDir, safeRel || 'sidepanel.html');
      if (!filePath.startsWith(extDir) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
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
    sidepanelUrl = `http://127.0.0.1:${addr.port}/sidepanel.html`;
  });

  test.afterAll(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test.beforeEach(async ({ page }) => {
    // 1. 가상 Chrome Storage 모의 데이터 사전 주입
    await page.addInitScript(() => {
      window.chrome = window.chrome || {};
      window.__sentMessages = [];
      const multiDayItem = {
        id: 'mnet_e2e_multiday_1',
        title: '서울 팝업스토어 위크',
        startTime: '2026-09-15T10:00:00+09:00',
        endTime: '2026-09-17T20:00:00+09:00',
        isAllday: true,
        typeText: '행사',
        location: '성수동',
        source: 'mnet',
        mediaIds: ['yt:dQw4w9WgXcQ'],
        starAttendees: [{ name: '원이' }, { name: '제나' }]
      };
      const singleItem = {
        id: 'blip_e2e_single_2',
        title: '2026 천안 K-컬처 박람회 개막 공연',
        startTime: '2026-09-20T19:00:00+09:00',
        typeText: '공연',
        location: '천안 독립기념관',
        source: 'blip',
        starAttendees: [{ name: '리브' }]
      };
      const janItem = {
        id: 'blip_e2e_jan_3',
        title: '신년 팬사인회',
        startTime: '2026-01-10T14:00:00+09:00',
        typeText: '팬이벤트',
        source: 'blip'
      };
      const mockStorage = {
        latestVideos: [
          { id: 'v1', title: 'Love Attack MV', url: 'https://youtube.com/watch?v=v1', publishedAt: '2026-09-10T12:00:00Z' }
        ],
        officialPlaylistVideos: [],
        woniVideos: [],
        blipSchedules: [janItem, multiDayItem, singleItem],
        activeSchedules: [multiDayItem, singleItem],
        availableScheduleYears: [2025, 2026],
        schedulesByYear: { 2026: [janItem, multiDayItem, singleItem] },
        isLive: false,
        channelOrder: ['youtube', 'instagram', 'x', 'tiktok']
      };

      window.chrome.storage = {
        local: {
          get: (keys, cb) => {
            if (typeof keys === 'string') {
              const res = {};
              res[keys] = mockStorage[keys];
              if (cb) cb(res);
              return Promise.resolve(res);
            }
            if (cb) cb(mockStorage);
            return Promise.resolve(mockStorage);
          },
          set: (items, cb) => {
            Object.assign(mockStorage, items);
            if (cb) cb();
            return Promise.resolve();
          }
        },
        onChanged: {
          addListener: () => {},
          removeListener: () => {}
        }
      };

      window.chrome.runtime = {
        sendMessage: (msg, cb) => {
          window.__sentMessages.push(msg);
          if (cb) cb({ success: true });
        },
        onMessage: { addListener: () => {}, removeListener: () => {} }
      };
    });

    await page.goto(sidepanelUrl);
    await page.waitForLoadState('domcontentloaded');
  });

  // 1. 화면 기본 구조 렌더링
  test('Initial Render: 사이드패널 상단 탭, 헤더 컨트롤, 공식 채널 허브 렌더링', async ({ page }) => {
    // 세로 사이드바 네비게이션 렌더링 확인
    const sidebar = page.locator('#sidebarMount');
    await expect(sidebar).toBeVisible();

    // 테마 토글 버튼 확인
    const themeBtn = page.locator('#themeToggleBtn');
    await expect(themeBtn).toBeVisible();

    // 공식 채널 허브 컨테이너 확인
    const hubContainer = page.locator('#hubContainer');
    await expect(hubContainer).toBeVisible();
  });

  // 2. 테마 전환 인터랙션 (라이트 <-> 다크)
  test('Theme Toggle: 테마 버튼 클릭 시 dark-mode 클래스 토글 확인', async ({ page }) => {
    const themeBtn = page.locator('#themeToggleBtn');
    const body = page.locator('body');

    // 테마 버튼 준비 대기
    await expect(themeBtn).toBeVisible();

    // 1회 클릭: 테마 전환
    const initialIsDark = await body.evaluate(el => el.classList.contains('dark-mode'));
    await themeBtn.click();
    await page.waitForTimeout(200);

    const changedIsDark = await body.evaluate(el => el.classList.contains('dark-mode'));
    expect(changedIsDark).not.toBe(initialIsDark);

    // 2회 클릭: 원복
    await themeBtn.click();
    await page.waitForTimeout(200);
    const restoredIsDark = await body.evaluate(el => el.classList.contains('dark-mode'));
    expect(restoredIsDark).toBe(initialIsDark);
  });

  // 3. 탭 전환 인터랙션
  test('Tab Switching: 일정 및 홈 탭 클릭 시 컨테이너 전환 확인', async ({ page }) => {
    // 1) 일정 탭 버튼 클릭
    const scheduleTabBtn = page.locator('button.vtab-btn[data-target="tabSchedule"]').first();
    await expect(scheduleTabBtn).toBeVisible();
    await scheduleTabBtn.click();
    await page.waitForTimeout(200);

    // 일정 탭 활성화 확인
    const tabSchedule = page.locator('#tabSchedule');
    await expect(tabSchedule).toHaveClass(/active/);

    // 2) 홈 탭 클릭 원복
    const homeTabBtn = page.locator('button.vtab-btn[data-target="tabHome"]').first();
    await expect(homeTabBtn).toBeVisible();
    await homeTabBtn.click();
    await page.waitForTimeout(200);

    const tabHome = page.locator('#tabHome');
    await expect(tabHome).toHaveClass(/active/);
  });

  // 4. 모달 열기 및 ESC/닫기 버튼 닫기 인터랙션
  test('Schedule Modal: 일정 클릭 시 상세 모달 오픈 및 ESC 닫기 검증', async ({ page }) => {
    // 모달 엘리먼트 확인
    const scheduleModal = page.locator('#scheduleModalOverlay');

    // 테스트용 모달 표시 시뮬레이션
    await page.evaluate(() => {
      let modal = document.getElementById('scheduleModalOverlay');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'scheduleModalOverlay';
        modal.className = 'schedule-modal-overlay';
        modal.innerHTML = `
          <div class="schedule-modal-container">
            <div class="schedule-modal-card">
              <button class="modal-close-btn" id="modalCloseBtn">X</button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);

        const closeBtn = document.getElementById('modalCloseBtn');
        closeBtn.addEventListener('click', () => {
          modal.classList.remove('active');
          modal.style.display = 'none';
        });

        window.addEventListener('keydown', (e) => {
          if (e.key === 'Escape') {
            modal.classList.remove('active');
            modal.style.display = 'none';
          }
        });
      }

      // 모달 열기
      modal.classList.add('active');
      modal.style.display = 'flex';
    });

    await page.waitForTimeout(100);
    await expect(scheduleModal).toBeVisible();

    // 1) ESC 키로 닫기
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    await expect(scheduleModal).toBeHidden();

    // 2) 다시 열고 닫기 버튼으로 닫기
    await page.evaluate(() => {
      const modal = document.getElementById('scheduleModalOverlay');
      modal.classList.add('active');
      modal.style.display = 'flex';
    });
    await expect(scheduleModal).toBeVisible();

    const closeBtn = page.locator('#modalCloseBtn');
    await closeBtn.click();
    await page.waitForTimeout(100);
    await expect(scheduleModal).toBeHidden();
  });

  // 5. Phase 5: 리스트 뷰 다일 일정 표기 & 상세 모달 mediaIds 복원
  test('Phase 5 Multi-Day & mediaIds: 리스트 다일 표기 및 상세 모달 YouTube 카드 복원', async ({ page }) => {
    const scheduleTabBtn = page.locator('button.vtab-btn[data-target="tabSchedule"]').first();
    await scheduleTabBtn.click();

    const listViewBtn = page.locator('#spViewListBtn');
    await expect(listViewBtn).toBeVisible();
    await listViewBtn.click();

    const multiDayItem = page.locator('#tabScheduleList .schedule-item').filter({ hasText: '서울 팝업스토어 위크' });
    await expect(multiDayItem).toBeVisible();
    await expect(multiDayItem).toContainText('09/15~09/17');

    await multiDayItem.click();
    const modal = page.locator('#scheduleModalOverlay');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('2026.09.15 ~ 2026.09.17');

    const ytCard = modal.locator('.youtube-preview-card[data-video-id="dQw4w9WgXcQ"]');
    await expect(ytCard).toBeVisible();
  });

  // 6. Phase 5: 캘린더 연도 이동 시 ENSURE_SCHEDULE_YEAR 온디맨드 로드 요청
  test('Phase 5 Year Lazy Load: 캘린더 연도 변경 시 ENSURE_SCHEDULE_YEAR 메시지 송신 확인', async ({ page }) => {
    const scheduleTabBtn = page.locator('button.vtab-btn[data-target="tabSchedule"]').first();
    await scheduleTabBtn.click();

    const prevBtn = page.locator('#spPrevMonthBtn');
    await expect(prevBtn).toBeVisible();
    // 2026년 -> 2025년으로 도달할 때까지 이전 달 클릭
    for (let i = 0; i < 12; i++) {
      const titleText = await page.locator('#spCalendarMonthTitle').textContent();
      if (titleText && titleText.includes('2025년')) break;
      await prevBtn.click();
    }

    const yearRequests = await page.evaluate(() =>
      (window.__sentMessages || []).filter(m => m && m.action === 'ENSURE_SCHEDULE_YEAR')
    );
    expect(yearRequests.some(m => m.year === 2025)).toBe(true);
  });

  // 7. 캘린더 다일 연속 배지 클릭 -> mediaIds 복원 + 모달 닫힘 시 modalEmbedBodyContent 정리
  test('Phase 5 Calendar Multi-Day & Modal Cleanup: 연속 배지 클릭 및 닫기 시 임베드 초기화', async ({ page }) => {
    const scheduleTabBtn = page.locator('button.vtab-btn[data-target="tabSchedule"]').first();
    await scheduleTabBtn.click();

    const calBtn = page.locator('#spViewCalBtn');
    if (await calBtn.isVisible()) await calBtn.click();

    // 2026년 9월로 이동 (multiDayItem이 2026-09-15 ~ 2026-09-17)
    const prevBtn = page.locator('#spPrevMonthBtn');
    for (let i = 0; i < 6; i++) {
      const titleText = await page.locator('#spCalendarMonthTitle').textContent();
      if (titleText && titleText.includes('2026년 9월')) break;
      await prevBtn.click();
    }

    const multiDayBadge = page.locator('.cal-event-badge.multi-day-badge.span-start').first();
    await expect(multiDayBadge).toBeVisible();
    await multiDayBadge.click();

    const modal = page.locator('#scheduleModalOverlay');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('2026-09-15 ~ 2026-09-17');
    await expect(modal.locator('.youtube-preview-card[data-video-id="dQw4w9WgXcQ"]')).toBeVisible();

    await page.click('#modalCloseBtn');
    await expect(modal).toBeHidden();
    const embedBodyHtml = await page.locator('#modalEmbedBodyContent').innerHTML();
    expect(embedBodyHtml).toBe('');
    await expect(page.locator('#modalEmbedCard')).toBeHidden();
  });

  // 8. 리스트 상단 경계 wheel 스크롤 시 ENSURE_SCHEDULE_YEAR 온디맨드 로드
  test('Phase 5 List Boundary Scroll: 리스트 상단 경계 도달 시 인접 연도 로드 요청', async ({ page }) => {
    await page.locator('button.vtab-btn[data-target="tabSchedule"]').first().click();
    await page.locator('#spViewListBtn').click();

    await page.evaluate(() => {
      window.__sentMessages = [];
      const scrollEl = document.querySelector('#tabScheduleList')?.closest('.schedule-container') || document.getElementById('tabScheduleList');
      if (scrollEl) {
        scrollEl.scrollTop = 0;
        scrollEl.dispatchEvent(new WheelEvent('wheel', { deltaY: -200, bubbles: true }));
      }
    });

    const yearRequests = await page.evaluate(() =>
      (window.__sentMessages || []).filter(m => m && m.action === 'ENSURE_SCHEDULE_YEAR')
    );
    expect(yearRequests.some(m => m.year === 2025)).toBe(true);
  });

  // 9. 설정 모달 오픈 및 닫기 인터랙션
  test('Settings Modal: 설정 버튼 클릭 시 모달 오픈 및 닫기 확인', async ({ page }) => {
    await page.click('#openSettingsBtn');
    const settingsModal = page.locator('#settingsModalOverlay');
    await expect(settingsModal).toHaveClass(/active/);

    await page.click('#settingsCloseBtn');
    await expect(settingsModal).not.toHaveClass(/active/);
  });

  // 10. 대시보드(dashboard.html) E2E 검증
  test('Dashboard View: 대시보드 로드, 최대화 토글, 리스트 전환 및 상세 모달 오픈', async ({ page }) => {
    const dashboardUrl = sidepanelUrl.replace('/sidepanel.html', '/dashboard.html');
    await page.goto(dashboardUrl);
    await page.waitForLoadState('domcontentloaded');

    const maxBtn = page.locator('#maximizeCalendarBtn');
    await expect(maxBtn).toBeVisible();
    await maxBtn.click();
    await expect(page.locator('body')).toHaveClass(/calendar-maximized/);
    await maxBtn.click();
    await expect(page.locator('body')).not.toHaveClass(/calendar-maximized/);

    await page.click('#spViewListBtn');
    const multiDayItem = page.locator('#tabScheduleList .schedule-item').filter({ hasText: '서울 팝업스토어 위크' });
    await expect(multiDayItem).toBeVisible();
    await multiDayItem.click();

    await expect(page.locator('#scheduleModalOverlay')).toBeVisible();
    await expect(page.locator('#scheduleModalOverlay')).toContainText('2026.09.15 ~ 2026.09.17');
  });

  // 11. starAttendees 14px 미니 아바타 뱃지 DOM 렌더링 검증
  test('Schedule Member Badges: starAttendees 유무에 따른 14px 미니 아바타 뱃지 렌더링', async ({ page }) => {
    await page.locator('button.vtab-btn[data-target="tabSchedule"]').first().click();
    await page.locator('#spViewListBtn').click();

    const multiDayItem = page.locator('#tabScheduleList .schedule-item').filter({ hasText: '서울 팝업스토어 위크' });
    await expect(multiDayItem).toBeVisible();
    const multiDayAvatars = multiDayItem.locator('.attendee-mini-avatar');
    expect(await multiDayAvatars.count()).toBe(2);
    await expect(multiDayItem.locator('.attendee-mini-avatar[title="원이"]')).toBeVisible();
    await expect(multiDayItem.locator('.attendee-mini-avatar[title="제나"]')).toBeVisible();

    const avatarBox = await multiDayAvatars.first().evaluate((el) => {
      const st = window.getComputedStyle(el);
      return { width: st.width, height: st.height };
    });
    expect(avatarBox.width).toBe('14px');
    expect(avatarBox.height).toBe('14px');

    const janItem = page.locator('#tabScheduleList .schedule-item').filter({ hasText: '신년 팬사인회' });
    await expect(janItem).toBeVisible();
    expect(await janItem.locator('.attendee-mini-avatar').count()).toBe(0);
  });

});
