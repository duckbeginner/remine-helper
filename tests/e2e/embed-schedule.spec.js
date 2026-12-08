// tests/e2e/embed-schedule.spec.js
// 웹 목록 전용 페이지(docs/embed/schedule.html) UI, 모달, 쿼리 옵션 및 반응형 E2E 검증

import { test, expect } from '@playwright/test';
import http from 'http';
import fs from 'fs';
import path from 'path';

const rootDir = process.cwd();
const docsDir = path.resolve(rootDir, 'docs');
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
let baseUrl = '';

test.describe('Embed Schedule Page - Web List & Card Mode E2E', () => {
  test.beforeAll(async () => {
    server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
      const filePath = path.join(docsDir, safeRel || 'index.html');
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
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  test.afterAll(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  async function injectMockPreload(page, extra = {}) {
    await page.addInitScript((payload) => {
      window.__EMBED_PRELOADED_DATA__ = payload;
    }, {
      availableYears: [2025, 2026],
      activeItems: [
        {
          id: 'mnet_embed_1',
          title: '서울 팝업스토어 위크',
          startTime: '2026-12-07T10:00:00+09:00',
          endTime: '2026-12-10T20:00:00+09:00',
          isAllday: true,
          typeText: '행사',
          location: '성수동',
          mediaIds: ['yt:dQw4w9WgXcQ'],
          starAttendees: [{ name: '원이' }, { name: '제나' }]
        },
        {
          id: 'blip_embed_2',
          title: '〈NOTES : BLOOMING〉 DAY1',
          startTime: '2027-02-19T00:00:00+09:00',
          isAllday: true,
          typeText: '공연',
          location: '올림픽홀',
          url: 'https://x.com/CoupangPlay/status/2120311020577239430'
        }
      ],
      schedulesByYear: {
        2026: [
          {
            id: 'mnet_embed_1',
            title: '서울 팝업스토어 위크',
            startTime: '2026-12-07T10:00:00+09:00',
            endTime: '2026-12-10T20:00:00+09:00',
            isAllday: true,
            typeText: '행사',
            location: '성수동',
            mediaIds: ['yt:dQw4w9WgXcQ'],
            starAttendees: [{ name: '원이' }, { name: '제나' }]
          },
          {
            id: 'blip_embed_2',
            title: '〈NOTES : BLOOMING〉 DAY1',
            startTime: '2027-02-19T00:00:00+09:00',
            isAllday: true,
            typeText: '공연',
            location: '올림픽홀',
            url: 'https://x.com/CoupangPlay/status/2120311020577239430'
          }
        ]
      },
      ...extra
    });
  }

  test('List Mode: 일자 그룹핑, 다일 표기, 상세 모달(YouTube + 링크) 및 ESC 닫기', async ({ page }) => {
    await injectMockPreload(page);
    await page.goto(`${baseUrl}/embed/schedule.html?theme=light`);

    const items = page.locator('#embedScheduleList .schedule-item');
    await expect(items).toHaveCount(2);
    await expect(page.locator('#embedScheduleList .month-divider')).toHaveCount(2);
    await expect(page.locator('#embedScheduleList .schedule-day-group').nth(0).locator('.schedule-date-divider')).toContainText('12/07~12/10');
    await expect(page.locator('#embedScheduleList .attendee-mini-avatar')).toHaveCount(0);

    await items.nth(0).click();
    const modal = page.locator('#embedModalOverlay');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText('2026.12.07 ~ 2026.12.10');
    await expect(modal.locator('.embed-youtube-card')).toBeVisible();
    await expect(modal.locator('.embed-link-btn').first()).toHaveAttribute('target', '_blank');

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
  });

  test('Query Options: ?theme=dark, ?header=0, ?bg=transparent 적용 확인', async ({ page }) => {
    await injectMockPreload(page);
    await page.goto(`${baseUrl}/embed/schedule.html?theme=dark&header=0&bg=transparent`);

    await expect(page.locator('body')).toHaveClass(/dark-mode/);
    await expect(page.locator('body')).toHaveClass(/bg-transparent/);
    await expect(page.locator('#embedHeader')).toBeHidden();
  });

  test('Card Mode & Mobile 375px: 카드 뷰 렌더링 및 가로 오버플로우 0px 확인', async ({ page }) => {
    await injectMockPreload(page, {
      updatedLabel: '12/08 22:00 KST',
      now: '2026-12-08T13:00:00Z'
    });
    await page.goto(`${baseUrl}/embed/schedule.html?mode=card&theme=dark&limit=12`);
    await expect(page.locator('#scheduleBoardCard')).toBeVisible();
    await expect(page.locator('#scheduleBoardCard')).toContainText('12/08 22:00 KST');

    await page.setViewportSize({ width: 375, height: 700 });
    await injectMockPreload(page);
    await page.goto(`${baseUrl}/embed/schedule.html?theme=light`);
    const hasOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(hasOverflow).toBe(false);
  });

  test('Boundary Scroll: 상단 스크롤 시 이전 연도 schedules-2025.json 지연 로드 요청', async ({ page }) => {
    await injectMockPreload(page);
    const requestedUrls = [];
    await page.route('**/schedules-2025.json*', async (route) => {
      requestedUrls.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          items: [
            { id: 'blip_2025_1', title: '2025 연말 무대', startTime: '2025-12-20T18:00:00+09:00', typeText: '방송' }
          ]
        })
      });
    });

    await page.goto(`${baseUrl}/embed/schedule.html?theme=light`);
    await page.evaluate(() => {
      const sc = document.getElementById('embedListScroll');
      if (sc) {
        sc.scrollTop = 50;
        sc.scrollTop = 0;
        sc.dispatchEvent(new Event('scroll'));
      }
    });

    await expect(page.locator('#embedScheduleList')).toContainText('2025 연말 무대');
    expect(requestedUrls.some((u) => u.includes('schedules-2025.json'))).toBe(true);
  });

  test('SNS Embeds in Detail Modal: X(Twitter) 및 Instagram 원본 iframe 렌더링 및 닫기 시 정리', async ({ page }) => {
    await page.route('https://platform.twitter.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Mock Tweet</body></html>' })
    );
    await page.route('https://www.instagram.com/**', (route) =>
      route.fulfill({ status: 200, contentType: 'text/html', body: '<html><body>Mock Instagram</body></html>' })
    );

    await injectMockPreload(page, {
      schedulesByYear: {
        2026: [
          {
            id: 'x_item_1',
            title: '〈NOTES : BLOOMING〉 DAY1',
            startTime: '2026-12-20T18:00:00+09:00',
            typeText: '공연',
            url: 'https://x.com/CoupangPlay/status/2120311020577239430'
          },
          {
            id: 'ig_item_2',
            title: '뮤직뱅크 글로벌 페스티벌',
            startTime: '2026-12-21T18:00:00+09:00',
            typeText: '공연',
            url: 'https://www.instagram.com/p/DgXI9ThAj19/'
          }
        ]
      },
      activeItems: []
    });

    await page.goto(`${baseUrl}/embed/schedule.html?theme=dark`);
    const items = page.locator('#embedScheduleList .schedule-item');
    await expect(items).toHaveCount(2);

    await items.nth(0).click();
    const modal = page.locator('#embedModalOverlay');
    await expect(modal).toBeVisible();
    await expect(modal.locator('#embedModalMedia iframe[src*="platform.twitter.com/embed/Tweet.html?id=2120311020577239430&theme=dark"]')).toHaveCount(1);

    await page.keyboard.press('Escape');
    await expect(modal).toBeHidden();
    await expect(modal.locator('#embedModalMedia iframe')).toHaveCount(0);

    await items.nth(1).click();
    await expect(modal).toBeVisible();
    await expect(modal.locator('#embedModalMedia iframe[src*="instagram.com/p/DgXI9ThAj19/embed/captioned/?theme=dark"]')).toHaveCount(1);
  });
});
