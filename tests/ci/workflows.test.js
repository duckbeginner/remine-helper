// tests/ci/workflows.test.js
// CI/CD 워크플로우 파일 및 파이프라인 유효성 검증

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { TestRunner, assert } from '../test-helper.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKFLOWS_DIR = path.resolve(__dirname, '../../.github/workflows');

export async function run() {
  const runner = new TestRunner('CI/CD - GitHub Actions Workflows');
  runner.run();

  const releaseWorkflow = path.join(WORKFLOWS_DIR, 'release.yml');
  const syncWorkflow = path.join(WORKFLOWS_DIR, 'data-hub-sync.yml');
  const ciWorkflow = path.join(WORKFLOWS_DIR, 'ci.yml');

  runner.test('ci.yml: PR 및 main 푸시 시 문법/린트/테스트 자동 검증 워크플로우 검증', () => {
    assert(fs.existsSync(ciWorkflow), '.github/workflows/ci.yml 파일이 존재해야 합니다.');
    const content = fs.readFileSync(ciWorkflow, 'utf8');
    assert(content.includes('npm run check'), '문법 검사(npm run check)가 포함되어야 합니다.');
    assert(content.includes('npm run lint'), '린트 검사(npm run lint)가 포함되어야 합니다.');
    assert(content.includes('npm test'), '전체 테스트(npm test)가 포함되어야 합니다.');
  });

  runner.test('release.yml: 태그 릴리스, 사전 검증 및 웹스토어 배포 워크플로우 검증', () => {
    assert(fs.existsSync(releaseWorkflow), '.github/workflows/release.yml 파일이 존재해야 합니다.');
    const content = fs.readFileSync(releaseWorkflow, 'utf8');

    assert(content.includes('name:'), '워크플로우 이름이 정의되어야 합니다.');
    assert(content.includes('tags:'), '태그 트리거가 선언되어야 합니다.');
    assert(content.includes('actions/checkout@v4'), '최신 checkout 액션(v4)이 사용되어야 합니다.');
    assert(content.includes('npm run check'), '패키징 전 문법 검증이 포함되어야 합니다.');
    assert(content.includes('npm test'), '패키징 전 테스트 검증이 포함되어야 합니다.');
    assert(content.includes('scripts/package.sh'), '패키징 스크립트 실행 단계가 포함되어야 합니다.');
  });

  runner.test('data-hub-sync.yml: 데이터 허브 정기 동기화 및 cron 표현식 검증', () => {
    assert(fs.existsSync(syncWorkflow), '.github/workflows/data-hub-sync.yml 파일이 존재해야 합니다.');
    const content = fs.readFileSync(syncWorkflow, 'utf8');

    assert(content.includes('schedule:'), '정기 스케줄 트리거가 선언되어야 합니다.');
    assert(content.includes('cron:'), 'cron 스케줄이 선언되어야 합니다.');
    assert(content.includes('concurrency:'), '동시성 락 concurrency가 선언되어야 합니다.');
    assert(content.includes('docs/shared/schedule-core.js'), '공유 코어 엔진 경로 감시가 포함되어야 합니다.');
    assert(content.includes('docs/embed/**'), '임베드 보드 경로 감시가 포함되어야 합니다.');
    assert(content.includes('generate-schedule-board.mjs'), '변경 감지 기반 스케줄 보드 PNG 생성 단계가 포함되어야 합니다.');
    assert(content.includes('fetch-depth: 0'), '리베이스 충돌 방지를 위해 fetch-depth: 0이 선언되어야 합니다.');
    assert(
      content.includes('git checkout -- .') && content.indexOf('git checkout -- .') < content.indexOf('git pull --rebase origin main'),
      'git pull --rebase 전에 미스테이지 JSON 변경사항을 폐기(git checkout -- .)해야 합니다.'
    );
    const boardScript = fs.readFileSync(path.resolve(WORKFLOWS_DIR, '../../scripts/data-hub/generate-schedule-board.mjs'), 'utf8');
    assert(!/^\s*import\s+.*['"]@playwright\/test['"]/m.test(boardScript), '--check 모드가 npm ci 전에 실행되므로 @playwright/test는 동적 import여야 합니다.');
    assert(content.includes('fetch-all.js') || content.includes('fetch-data'), '데이터 수집 스크립트가 호출되어야 합니다.');
  });

  runner.test('data-hub-daily-snapshot.yml: 데일리 전체 수집 및 Git 스냅샷 워크플로우 검증', () => {
    const dailyWorkflow = path.join(WORKFLOWS_DIR, 'data-hub-daily-snapshot.yml');
    assert(fs.existsSync(dailyWorkflow), 'data-hub-daily-snapshot.yml 파일이 존재해야 합니다.');
    const content = fs.readFileSync(dailyWorkflow, 'utf8');

    assert(content.includes("cron: '10 19 * * *'"), '매일 UTC 19:10 (충돌 방지 오프셋) cron이 선언되어야 합니다.');
    assert(content.includes('concurrency:'), '동시성 락 concurrency가 선언되어야 합니다.');
    assert(content.includes('--full'), '--full 옵션으로 전체 수집이 실행되어야 합니다.');
    assert(content.includes('git pull --rebase'), '동시성 충돌 방지를 위한 rebase가 포함되어야 합니다.');
    assert(content.includes('PUSH_SUCCESS'), '푸시 실패 시 명시적 실패 처리를 위한 PUSH_SUCCESS 플래그가 포함되어야 합니다.');
  });

  return runner.summary();
}

if (process.argv[1] && process.argv[1].endsWith('workflows.test.js')) {
  run().then(res => {
    if (res.failed > 0) process.exit(1);
  });
}
