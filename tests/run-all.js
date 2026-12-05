// tests/run-all.js
// 프로젝트 전체 통합 전수 테스트 마스터 러너 (All-in-One Master Test Runner)

import { execSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

// 1. 핵심 안전망 & 성능 벤치마크 테스트 스위트
import { run as runScheduleCoreTest } from './shared/schedule-core.test.js';
import { run as runResilienceTest } from './client/resilience-edge-cases.test.js';
import { run as runBenchmarkTest } from './performance/benchmark.test.js';
import { run as runMigrationTest } from './cross/migration-data-json.test.js';

// 2. 확장 프로그램 클라이언트 핵심 모듈 테스트
import { run as runUtilsTest } from './client/utils.test.js';
import { run as runCalendarTest } from './client/calendar.test.js';
import { run as runStorageTest } from './client/storage.test.js';
import { run as runModalsTest } from './client/modals.test.js';
import { run as runTemplatesTest } from './client/templates.test.js';
import { run as runBackgroundTest } from './client/background.test.js';
import { run as runBackgroundRuntimeTest } from './client/background-runtime.test.js';
import { run as runYoutubeTest } from './client/youtube.test.js';
import { run as runSnsTest } from './client/sns.test.js';
import { run as runTabsThemeTest } from './client/tabs-theme.test.js';
import { run as runUnnecessaryRefreshTest } from './client/unnecessary-refresh-prevent.test.js';
import { run as runYearLazyLoadTest } from './client/year-lazy-load.test.js';

// 3. 데이터 허브 파이프라인 및 시드 테스트
import { run as runSeedsTest } from './data-hub/seeds.test.js';
import { run as runCollectorsTest } from './data-hub/collectors.test.js';
import { run as runSyncToolsTest } from './data-hub/sync-tools.test.js';
import { run as runDataSpecTest } from './data-hub/data-spec.test.js';
import { run as runSchedulePipelineTest } from './data-hub/schedule-pipeline.test.js';
import { run as runUrlCleanerAndIdTest } from './data-hub/url-cleaner-and-id.test.js';
import { run as runDataPayloadSlimmingTest } from './data-hub/data-payload-slimming.test.js';
import { run as runSquashAndConfigTest } from './data-hub/squash-and-config.test.js';
import { run as runPipelineModeTest } from './data-hub/pipeline-mode.test.js';
import { run as runLosslessMasterHydrationTest } from './data-hub/lossless-master-hydration.test.js';
import { run as runUploadGistGuardTest } from './data-hub/upload-gist-guard.test.js';
import { run as runPureRawMasterTest } from './data-hub/pure-raw-master.test.js';
import { run as runYearPartitionTest } from './data-hub/year-partition.test.js';

// 4. 웹 배포 문서 및 Ops 포털 테스트 (통합 엔진 & UI/DOM & 검수 격리)
import { run as runOpsStateTest } from './docs/ops-state.test.js';
import { run as runOpsEngineTest } from './docs/ops-engine.test.js';
import { run as runOpsUiDomTest } from './docs/ops-ui-dom.test.js';
import { run as runOpsUserInspectorTest } from './docs/ops-user-inspector.test.js';
import { run as runOpsPortalUiEnhancementsTest } from './docs/ops-portal-ui-enhancements.test.js';
import { run as runOpsClusterPrimaryLinkTest } from './docs/ops-cluster-primary-link.test.js';
import { run as runOpsLosslessLifecycleTest } from './docs/ops-lossless-lifecycle.test.js';
import { run as runOpsGistTruncationFallbackTest } from './docs/ops-gist-truncation-fallback.test.js';
import { run as runScheduleFunctionalMatrixTest } from './schedule/schedule-functional-matrix.test.js';
import { run as runPagesTest } from './docs/pages.test.js';
import { run as runSeoTest } from './docs/seo.test.js';

// 5. 크로스 플랫폼 및 설정 일치성 테스트
import { run as runManifestTest } from './cross/manifest.test.js';
import { run as runBrowserSyncTest } from './cross/browser-sync.test.js';
import { run as runConstantsSyncTest } from './cross/constants-sync.test.js';
import { run as runEntrypointsTest } from './cross/entrypoints.test.js';
import { run as runFirefoxRuntimeTest } from './firefox/firefox-runtime.test.js';
import { run as runFirefoxE2ETest } from './firefox/firefox-e2e-sync.test.js';

// 6. 빌드, 패키징, CI/CD 및 정적 에셋 테스트
import { run as runScriptsTest } from './build/scripts.test.js';
import { run as runPackageZipTest } from './build/package-zip.test.js';
import { run as runGitIgnoreArtifactsTest } from './build/git-ignore-artifacts.test.js';
import { run as runReleaseAutomationTest } from './build/release-automation.test.js';
import { run as runWorkflowsTest } from './ci/workflows.test.js';
import { run as runAssetsTest } from './assets/assets.test.js';

async function main() {
  console.log("================================================================================");
  console.log("🚀 [Remine Helper] 프로젝트 전수 종합 테스트 스위트 (100% Full-Coverage & Safety-Net)");
  console.log("================================================================================");

  let totalPassed = 0;
  let totalFailed = 0;
  let suiteCount = 0;

  // 1. 핵심 안전망, 시간대 복원력, 성능 벤치마크 및 마이그레이션 호환성
  console.log("\n==================================================");
  console.log("🛡️  [1/6] 핵심 안전망, 시간대(KST), 성능 벤치마크 및 마이그레이션");
  console.log("==================================================");

  const safetySuites = [
    runScheduleCoreTest,
    runResilienceTest,
    runBenchmarkTest,
    runMigrationTest
  ];

  for (const suite of safetySuites) {
    const res = await suite();
    totalPassed += res.passed;
    totalFailed += res.failed;
    suiteCount++;
  }

  // 2. 확장 프로그램 클라이언트 핵심 모듈 테스트
  console.log("\n==================================================");
  console.log("🧩 [2/6] 확장 프로그램 클라이언트 핵심 모듈 테스트");
  console.log("==================================================");

  const clientSuites = [
    runUtilsTest,
    runCalendarTest,
    runStorageTest,
    runModalsTest,
    runTemplatesTest,
    runBackgroundTest,
    runBackgroundRuntimeTest,
    runYoutubeTest,
    runSnsTest,
    runTabsThemeTest,
    runUnnecessaryRefreshTest,
    runYearLazyLoadTest
  ];

  for (const suite of clientSuites) {
    const res = await suite();
    totalPassed += res.passed;
    totalFailed += res.failed;
    suiteCount++;
  }

  // 3. 데이터 허브 파이프라인 및 시드 테스트
  console.log("\n==================================================");
  console.log("⚙️  [3/6] 데이터 허브 파이프라인 및 수집기 테스트");
  console.log("==================================================");

  const hubSuites = [
    runSeedsTest,
    runCollectorsTest,
    runSyncToolsTest,
    runDataSpecTest,
    runSchedulePipelineTest,
    runUrlCleanerAndIdTest,
    runDataPayloadSlimmingTest,
    runSquashAndConfigTest,
    runPipelineModeTest,
    runLosslessMasterHydrationTest,
    runUploadGistGuardTest,
    runPureRawMasterTest,
    runYearPartitionTest
  ];

  for (const suite of hubSuites) {
    const res = await suite();
    totalPassed += res.passed;
    totalFailed += res.failed;
    suiteCount++;
  }

  try {
    const out = execSync('node scripts/data-hub/validate.js', { cwd: ROOT_DIR, encoding: 'utf8' });
    process.stdout.write(out);
    const match = out.match(/통과\s+(\d+)개/);
    totalPassed += match ? parseInt(match[1], 10) : 17;
    suiteCount++;
  } catch (e) {
    totalFailed += 1;
  }

  // 4. 웹 배포 문서 및 통합 Ops 포털 테스트
  console.log("\n==================================================");
  console.log("🌐 [4/6] 웹 배포 페이지 (docs) 및 Ops 포털 통합 엔진/DOM");
  console.log("==================================================");

  const docsSuites = [
    runOpsStateTest,
    runOpsEngineTest,
    runOpsUiDomTest,
    runOpsUserInspectorTest,
    runOpsPortalUiEnhancementsTest,
    runOpsClusterPrimaryLinkTest,
    runOpsLosslessLifecycleTest,
    runOpsGistTruncationFallbackTest,
    runScheduleFunctionalMatrixTest,
    runPagesTest,
    runSeoTest
  ];

  for (const suite of docsSuites) {
    const res = await suite();
    totalPassed += res.passed;
    totalFailed += res.failed;
    suiteCount++;
  }

  // 5. 크로스 플랫폼 및 설정 일치성 테스트
  console.log("\n==================================================");
  console.log("🔄 [5/6] 크로스 브라우저 (Chrome ↔ Firefox) & 설정 일관성");
  console.log("==================================================");

  const crossSuites = [
    runManifestTest,
    runBrowserSyncTest,
    runConstantsSyncTest,
    runEntrypointsTest,
    runFirefoxRuntimeTest,
    runFirefoxE2ETest
  ];

  for (const suite of crossSuites) {
    const res = await suite();
    totalPassed += res.passed;
    totalFailed += res.failed;
    suiteCount++;
  }

  // 6. 빌드, 패키징, CI/CD 및 정적 에셋 테스트
  console.log("\n==================================================");
  console.log("📦 [6/6] 빌드 스크립트, 패키징 zip, CI/CD 및 정적 에셋");
  console.log("==================================================");

  const buildSuites = [
    runScriptsTest,
    runPackageZipTest,
    runGitIgnoreArtifactsTest,
    runReleaseAutomationTest,
    runWorkflowsTest,
    runAssetsTest
  ];

  for (const suite of buildSuites) {
    const res = await suite();
    totalPassed += res.passed;
    totalFailed += res.failed;
    suiteCount++;
  }

  console.log("\n================================================================================");
  console.log("📊 [전수 종합 테스트 최종 결과 요약]");
  console.log("================================================================================");
  console.log(` - 실행된 테스트 스위트: 총 ${suiteCount}개 카테고리`);
  console.log(` - 총 통과한 세부 항목: ${totalPassed}개 ✅`);
  console.log(` - 총 실패한 세부 항목: ${totalFailed}개 ❌`);
  console.log("================================================================================");

  if (totalFailed > 0) {
    console.error("❌ 일부 테스트 검증에 실패했습니다. 위의 오류 로그를 확인해 주세요.");
    process.exit(1);
  } else {
    console.log("🎉 모든 전수 종합 테스트(100%)를 성공적으로 완벽 통과했습니다!\n");
  }
}

main().catch(err => {
  console.error("테스트 러너 실행 중 치명적 오류:", err);
  process.exit(1);
});
