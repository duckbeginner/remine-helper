// scripts/data-hub/validate.js
// 2계층 데이터 허브 무결성 검증 테스트 러너 (core.json, schedules.json, data.json)

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const OUTPUT_DIR = path.resolve(__dirname, '../../docs/api/v1');

const CORE_FILE = path.join(OUTPUT_DIR, 'core.json');
const SCHEDULES_FILE = path.join(OUTPUT_DIR, 'schedules.json');
const MASTER_SCHEDULES_FILE = path.join(OUTPUT_DIR, 'master-schedules.json');

function runValidation() {
  console.log("==================================================");
  console.log("🧪 [Data Hub Test] 2계층 데이터 무결성 검증 시작");
  console.log("==================================================\n");

  if (!fs.existsSync(CORE_FILE) || !fs.existsSync(SCHEDULES_FILE) || !fs.existsSync(MASTER_SCHEDULES_FILE)) {
    console.error("❌ 실패: 필수 데이터 파일(core.json, schedules.json, master-schedules.json)이 존재하지 않습니다.");
    process.exit(1);
  }

  const core = JSON.parse(fs.readFileSync(CORE_FILE, 'utf8'));
  const schedules = JSON.parse(fs.readFileSync(SCHEDULES_FILE, 'utf8'));
  const masterSchedules = JSON.parse(fs.readFileSync(MASTER_SCHEDULES_FILE, 'utf8'));

  let passed = 0;
  let failed = 0;

  function assert(condition, message) {
    if (condition) {
      console.log(`  ✅ 통과: ${message}`);
      passed++;
    } else {
      console.error(`  ❌ 실패: ${message}`);
      failed++;
    }
  }

  console.log("1️⃣ [core.json] 초경량 헤드 검증");
  assert(core.version === "1.0.0", "버전 번호 일치 (1.0.0)");
  assert(typeof core.youtube?.isLive === 'boolean', "isLive 불리언 필드 존재");
  assert(Array.isArray(core.youtube?.officialVideos) && core.youtube.officialVideos.length > 0, `공식 채널 영상 완비 (${core.youtube?.officialVideos?.length}건)`);
  const allShorts = [
    ...(core.youtube?.officialVideos || []),
    ...(core.youtube?.playlistVideos || []),
    ...(core.youtube?.woniVideos || [])
  ].filter(v => v.isShorts || v.url?.includes('/shorts/'));
  assert(allShorts.length > 0, `Shorts 영상 판별 완비 (${allShorts.length}건)`);
  assert(Array.isArray(core.sns?.x) && core.sns.x.length > 0, `X 피드 완비 (${core.sns?.x?.length}건)`);
  assert(Array.isArray(core.schedules?.activeItems), `활성 스케줄 배열 존재 (${core.schedules?.activeItems?.length}건)`);
  assert(typeof core.schedules?.totalMasterCount === 'number' && core.schedules.totalMasterCount >= 500, `마스터 스케줄 총계 표기 (${core.schedules?.totalMasterCount}건 >= 500건)`);
  assert(Boolean(core.schedules?.masterUpdatedAt), "마스터 스케줄 갱신 타임스탬프 유효");
  assert(Array.isArray(core.schedules?.availableYears) && core.schedules.availableYears.length > 0, `연도 인덱스(availableYears) 완비 ([${(core.schedules?.availableYears || []).join(', ')}])`);

  console.log("\n2️⃣ [schedules.json & schedules-{YYYY}.json] 아카이브 및 연도 분할 검증");
  assert(schedules.version === "1.0.0", "버전 번호 일치 (1.0.0)");
  assert(typeof schedules.totalCount === 'number' && schedules.totalCount >= 400, `전체 마스터 아카이브 400건 이상 집계 (${schedules.totalCount}건)`);
  assert(Array.isArray(schedules.items) && schedules.items.length === schedules.totalCount, "아카이브 items 배열 길이 일치");
  
  const sampleSchedule = schedules.items?.[0];
  assert(Boolean(sampleSchedule?.title && sampleSchedule?.startTime), "스케줄 필수 필드(title, startTime) 완비");

  const availableYears = core.schedules?.availableYears || [];
  let yearlyErrorCount = 0;
  availableYears.forEach(yr => {
    const yrPath = path.join(OUTPUT_DIR, `schedules-${yr}.json`);
    if (!fs.existsSync(yrPath)) {
      yearlyErrorCount++;
      return;
    }
    const yrData = JSON.parse(fs.readFileSync(yrPath, 'utf8'));
    const yrKb = Buffer.byteLength(JSON.stringify(yrData)) / 1024;
    if (yrData.year !== yr || !Array.isArray(yrData.items) || yrData.items.length !== yrData.totalCount || yrKb > 250) {
      yearlyErrorCount++;
    }
  });
  assert(yearlyErrorCount === 0, `모든 연도별 파일(schedules-{YYYY}.json) 스키마 및 250KB 상한 준수 (${availableYears.length}개 연도)`);

  console.log("\n2-1️⃣ [master-schedules.json] Ops 전수 검수 아카이브 검증");
  assert(masterSchedules.version === "1.0.0", "버전 번호 일치 (1.0.0)");
  assert(typeof masterSchedules.totalCount === 'number' && masterSchedules.totalCount >= schedules.totalCount, `전수 마스터 아카이브 건수(${masterSchedules.totalCount}건)가 배포본(${schedules.totalCount}건) 이상 집계됨`);
  assert(typeof masterSchedules.totalCount === 'number' && masterSchedules.totalCount >= 500, `전수 마스터 아카이브 최소 건수 보장 (${masterSchedules.totalCount}건 >= 500건)`);
  assert(Array.isArray(masterSchedules.items) && masterSchedules.items.length === masterSchedules.totalCount, "전수 아카이브 items 배열 길이 일치");
  const masterKb = Buffer.byteLength(JSON.stringify(masterSchedules)) / 1024;
  assert(masterKb <= 800, `master-schedules.json 800KB 규격 내 유지 (${masterKb.toFixed(2)} KB)`);

  console.log("\n3️⃣ 파일 크기 2계층 다이어트 규격 검증 (Spec v2.0)");
  const coreKb = Buffer.byteLength(JSON.stringify(core)) / 1024;
  const schedKb = Buffer.byteLength(JSON.stringify(schedules)) / 1024;
  assert(coreKb <= 80, `core.json 80KB 이하 초경량 유지 (${coreKb.toFixed(2)} KB)`);
  assert(schedKb <= 450, `전환기 schedules.json 450KB 이하 유지 (${schedKb.toFixed(2)} KB)`);

  console.log("\n4️⃣ [specs/DATA_SPECIFICATION.md v2.0] 데이터 계약 및 스키마 전수 검증");
  let invalidScheduleCount = 0;
  let invalidDateCount = 0;
  let invertedEndCount = 0;
  let deletedLeakCount = 0;
  let extFieldCount = 0;

  schedules.items.forEach(item => {
    if (!item.id || !item.title || !item.startTime) {
      invalidScheduleCount++;
    }
    if (item.isDeleted) {
      deletedLeakCount++;
    }
    const startMs = Date.parse(item.startTime);
    if (Number.isNaN(startMs)) {
      invalidDateCount++;
    }
    if (item.endTime) {
      const endMs = Date.parse(item.endTime);
      if (Number.isNaN(endMs)) invalidDateCount++;
      else if (!Number.isNaN(startMs) && endMs < startMs) invertedEndCount++;
    }
    if (item.extField !== undefined) {
      extFieldCount++;
    }
    if (Array.isArray(item.starAttendees)) {
      item.starAttendees.forEach(att => {
        if (!att || typeof att.name !== 'string') {
          invalidScheduleCount++;
        }
      });
    }
  });
  (core.schedules?.activeItems || []).forEach(item => {
    if (item && item.extField !== undefined) extFieldCount++;
  });

  assert(invalidScheduleCount === 0, `모든 스케줄 필수 필드 및 스키마 무결성 (위반 0건)`);
  assert(invalidDateCount === 0, `모든 스케줄 일시 ISO-8601 파싱 유효성 (오류 0건)`);
  assert(invertedEndCount === 0, `endTime >= startTime 날짜 순서 불변식 준수 (위반 0건)`);
  assert(deletedLeakCount === 0, `배포본 내 isDeleted: true 유출 0건`);
  assert(extFieldCount === 0, `Spec v2.0 기준 배포본 내 extField 잔존 0건 (발견: ${extFieldCount}건)`);

  console.log("\n==================================================");
  console.log(`📊 검증 결과: 통과 ${passed}개, 실패 ${failed}개`);
  console.log("==================================================");

  if (failed > 0) {
    console.error(`🚨 검증 실패: ${failed}개의 테스트가 실패했습니다.`);
    process.exit(1);
  } else {
    console.log("🎉 모든 2계층 검증 테스트를 완벽하게 통과했습니다!\n");
  }
}

runValidation();
