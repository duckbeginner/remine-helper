// scripts/data-hub/generate-schedule-board.mjs
// 변경 감지 기반 듀얼 테마(Light/Dark) 예정 스케줄 보드 PNG 생성기

import crypto from 'crypto';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  computeScheduleBoardFingerprint,
  getKstParts,
  selectUpcomingSchedules
} from '../../docs/embed/schedule-renderer.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '../..');
const DOCS_DIR = path.join(ROOT_DIR, 'docs');
const API_DIR = path.join(DOCS_DIR, 'api/v1');
const SCHEDULES_PATH = path.join(API_DIR, 'schedules.json');
const LIGHT_PNG_PATH = path.join(API_DIR, 'schedule-board.png');
const DARK_PNG_PATH = path.join(API_DIR, 'schedule-board-dark.png');
const META_PATH = path.join(API_DIR, 'schedule-board.meta.json');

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

function computeSha256(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function writeGithubOutput(changed) {
  const outPath = process.env.GITHUB_OUTPUT;
  if (outPath) {
    fs.appendFileSync(outPath, `changed=${changed ? 'true' : 'false'}\n`, 'utf8');
  }
}

function loadBoardState(limit = 12, pastDays = 7) {
  if (!fs.existsSync(SCHEDULES_PATH)) {
    throw new Error(`Missing ${SCHEDULES_PATH}`);
  }
  const data = JSON.parse(fs.readFileSync(SCHEDULES_PATH, 'utf8'));
  const allItems = Array.isArray(data.items) ? data.items : [];
  const now = new Date();
  const kst = getKstParts(now);
  const upcoming = selectUpcomingSchedules(allItems, { now, limit, pastDays });
  const fingerprint = computeScheduleBoardFingerprint(upcoming, kst.ymd);
  const hash = computeSha256(fingerprint);

  let prevHash = '';
  if (fs.existsSync(META_PATH)) {
    try {
      const meta = JSON.parse(fs.readFileSync(META_PATH, 'utf8'));
      prevHash = meta.hash || '';
    } catch (_e) {}
  }

  const filesExist = fs.existsSync(LIGHT_PNG_PATH) && fs.existsSync(DARK_PNG_PATH);
  const changed = !filesExist || hash !== prevHash;
  return { now, kst, upcoming, hash, changed };
}

function startStaticDocsServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const reqPath = (req.url || '/').split('?')[0];
      const safeRel = path.normalize(reqPath).replace(/^(\.\.[/\\])+/, '').replace(/^[/\\]+/, '');
      const filePath = path.join(DOCS_DIR, safeRel || 'index.html');
      if (!filePath.startsWith(DOCS_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

async function captureThemeBoard(browser, baseUrl, theme, { boardItems, updatedLabel, nowIso, outPath }) {
  const context = await browser.newContext({
    viewport: { width: 680, height: 1600 },
    deviceScaleFactor: 2
  });
  try {
    const page = await context.newPage();
    await page.addInitScript((payload) => {
      window.__EMBED_PRELOADED_DATA__ = payload;
    }, { boardItems, updatedLabel, now: nowIso });

    await page.goto(`${baseUrl}/embed/schedule.html?mode=card&theme=${theme}&limit=12`, {
      waitUntil: 'domcontentloaded'
    });
    await page.evaluate(() => document.fonts && document.fonts.ready);
    const card = page.locator('#scheduleBoardCard');
    await card.waitFor({ state: 'visible' });
    await card.screenshot({ path: outPath });
  } finally {
    await context.close();
  }
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const checkOnly = args.has('--check');
  const force = args.has('--force');
  const state = loadBoardState(12);

  if (checkOnly) {
    console.log(`SCHEDULE_BOARD_CHANGED=${state.changed ? 'true' : 'false'}`);
    console.log(`SCHEDULE_BOARD_HASH=${state.hash}`);
    console.log(`SCHEDULE_BOARD_ITEMS=${state.upcoming.length}`);
    writeGithubOutput(state.changed);
    return;
  }

  if (!force && !state.changed) {
    console.log(`⚡ [Embed Board] 예정 스케줄 변경 없음 (${state.hash.slice(0, 12)}) - PNG 재생성 스킵`);
    writeGithubOutput(false);
    return;
  }

  const updatedLabel = `${state.kst.month}/${state.kst.day} ${String(state.kst.hours).padStart(2, '0')}:${state.kst.minutes} KST`;
  const nowIso = state.now.toISOString();
  const { chromium } = await import('@playwright/test');
  const { server, baseUrl } = await startStaticDocsServer();
  const browser = await chromium.launch({ headless: true });

  try {
    await captureThemeBoard(browser, baseUrl, 'light', {
      boardItems: state.upcoming,
      updatedLabel,
      nowIso,
      outPath: LIGHT_PNG_PATH
    });
    await captureThemeBoard(browser, baseUrl, 'dark', {
      boardItems: state.upcoming,
      updatedLabel,
      nowIso,
      outPath: DARK_PNG_PATH
    });

    const metaPayload = {
      version: '1.0.0',
      hash: state.hash,
      kstDate: state.kst.ymd,
      updatedAt: nowIso,
      itemCount: state.upcoming.length,
      files: ['schedule-board.png', 'schedule-board-dark.png']
    };
    fs.writeFileSync(META_PATH, `${JSON.stringify(metaPayload, null, 2)}\n`, 'utf8');
    console.log(`✅ [Embed Board] PNG 2종 생성 완료 (${state.upcoming.length}건, hash=${state.hash.slice(0, 12)})`);
    writeGithubOutput(true);
  } finally {
    await browser.close();
    server.closeAllConnections?.();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => {
  console.error('❌ [Embed Board] 생성 실패:', err);
  process.exit(1);
});
