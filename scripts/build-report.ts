/**
 * 从 last-run.json（执行结果）+ docs/test-cases/*.md（元数据）+ docs/screenshots/（截图）
 * 生成单文件 HTML 测试报告。
 *
 * 数据来源优先级（增量友好）：
 *   1. last-run.json 中有 TC 的条目 → 以它为权威（本轮重跑）
 *   2. last-run.json 无条目 + history.json 有记录 → 沿用上次执行结果（本轮未重跑，保留最近一次状态）
 *   3. last-run.json 无条目 + history.json 无记录 + 有截图 → status = fail（防伪：截图无任何执行证据）
 *   4. 全无 → 不纳入报告
 *
 * 回归对比（基于 history.json 按用例 ID 累积）：
 *   - newFail / newPass / stableFail / flaky 徽章由 diagnoseRegression 计算
 *
 * 用法：
 *   npx tsx scripts/build-report.ts                       # 默认：纳入所有 last-run + history 已记录 + 有截图无记录的用例
 *   npx tsx scripts/build-report.ts --priority=P0
 *   npx tsx scripts/build-report.ts --priority=P0,P1
 *   npx tsx scripts/build-report.ts --module=用户管理
 */

import * as fs from 'fs';
import * as path from 'path';
import { projectConfig } from '../project.config';
import { parseTestCaseFiles, type ParsedCase } from './report-parsers';
import { renderHtml } from './report-template';
import type { CaseData, StepData } from './report-generator';
import {
  getRunState,
  loadHistory,
  diagnoseRegression,
  humanTs,
  type LastRun,
  type CaseResult,
  type HistoryEntry,
} from './test-runner-api';

const rootDir = path.resolve(__dirname, '..');
const testCasesDir = path.resolve(rootDir, 'docs/test-cases');
const screenshotsDir = path.resolve(rootDir, 'docs/screenshots');
const outDir = path.resolve(rootDir, 'docs/testReport');

interface Args {
  priority: Array<'P0' | 'P1' | 'P2'> | null;
  module: string | null;
}

function parseArgs(): Args {
  const out: Args = { priority: null, module: null };
  for (const raw of process.argv.slice(2)) {
    const m = raw.match(/^--([^=]+)=(.*)$/);
    if (!m) continue;
    const [, key, value] = m;
    if (key === 'priority') {
      out.priority = value.split(',').map((s) => s.trim().toUpperCase()) as Args['priority'];
    } else if (key === 'module') {
      out.module = value.trim();
    }
  }
  return out;
}

function findScreenshot(tcId: string): string | null {
  if (!fs.existsSync(screenshotsDir)) return null;
  const exact = path.resolve(screenshotsDir, `${tcId}.png`);
  if (fs.existsSync(exact)) return `../screenshots/${tcId}.png`;
  const match = fs.readdirSync(screenshotsDir).find((f) => f.startsWith(`${tcId}_`) && f.endsWith('.png'));
  return match ? `../screenshots/${match}` : null;
}

function buildMissingRecordCase(tcId: string, md: ParsedCase, shot: string): CaseData {
  const actual = '⚠️ 仅有截图无执行结果记录，建议重新执行并调用 record-result。';
  const steps: StepData[] = md.steps.length > 0
    ? md.steps.map((desc, i) => ({
        status: i === md.steps.length - 1 ? 'fail' : 'skip',
        desc,
        time: '—',
        attach: i === md.steps.length - 1,
      }))
    : [{ status: 'fail', desc: '执行用例', time: '—', attach: true }];

  return {
    id: tcId,
    module: md.module,
    title: md.title,
    status: 'fail',
    type: md.type,
    priority: md.priority,
    time: '—',
    precondition: md.precondition,
    testData: md.testData,
    expected: md.expected,
    actual,
    screenshot: shot,
    dataFile: null,
    steps,
    retries: 0,
    retryHistory: [],
    history: [],
    bug: {
      title: `${tcId} 缺失执行记录`,
      body: '该用例在 last-run.json 中找不到记录。可能 agent 执行时未调用 record-result，或直接使用了旧工作流。请确认用例是否真实通过，重跑并记录结果。',
    },
    warning: null,
    regression: null,
    source: 'screenshot-missing-record',
  };
}

/**
 * 从 history.json 最近一次执行结果回退构造 CaseData：
 * - 本轮未重跑 → 沿用最后一次状态/耗时
 * - 截图取文件系统现存的（若仍存在）
 * - actual 注明"沿用 YYYY-MM-DD 上次执行结果"
 * - steps 用 md 步骤映射成"上次状态"（最后一步标真实状态，其它视为已通过）
 * - bug / warning 信息历史里没有，只能置空（要详情请重跑）
 */
function buildHistoryFallbackCase(
  tcId: string,
  md: ParsedCase,
  last: HistoryEntry,
  shot: string | null,
): CaseData {
  const isFail = last.status === 'fail' || last.status === 'partial';
  const isBlock = last.status === 'block';
  const lastDate = last.date || '—';

  const actual = isFail
    ? `⚠️ 沿用上次执行结果（${lastDate}），本轮未重跑。本次报告未保留 fail 详情，请重跑获取最新现场。`
    : isBlock
      ? `⏸ 沿用上次执行结果（${lastDate}），本轮未重跑。上次状态：阻塞。`
      : `✅ 沿用上次执行结果（${lastDate}），本轮未重跑。上次通过。`;

  const lastStepStatus: StepData['status'] = isFail || isBlock ? 'fail' : 'pass';
  const steps: StepData[] = md.steps.length > 0
    ? md.steps.map((desc, i) => ({
        status: i === md.steps.length - 1 ? lastStepStatus : 'pass',
        desc,
        time: '—',
        attach: i === md.steps.length - 1,
      }))
    : [{ status: lastStepStatus, desc: '执行用例', time: last.time || '—', attach: true }];

  return {
    id: tcId,
    module: md.module,
    title: md.title,
    status: last.status,
    type: md.type,
    priority: md.priority,
    time: last.time || '—',
    precondition: md.precondition,
    testData: md.testData,
    expected: md.expected,
    actual,
    screenshot: shot,
    dataFile: null,
    steps,
    retries: 0,
    retryHistory: [],
    history: [],
    bug: null,
    warning: null,
    regression: null,
    source: 'history-fallback',
  };
}

function mergeLastRunCase(tcId: string, md: ParsedCase, r: CaseResult): CaseData {
  const steps: StepData[] = (r.steps ?? []).map<StepData>((s) => ({
    status: s.status,
    desc: s.desc,
    time: s.time,
    attach: s.attach,
    note: s.note,
  }));
  const retryHistory: StepData[] = (r.retryHistory ?? []).map<StepData>((s) => ({
    status: s.status,
    desc: s.desc,
    time: s.time,
    attach: s.attach,
    note: s.note,
  }));
  return {
    id: tcId,
    module: md.module,
    title: md.title,
    status: r.status,
    type: md.type,
    priority: md.priority,
    time: r.time,
    precondition: md.precondition,
    testData: md.testData,
    expected: md.expected,
    actual: r.actual,
    screenshot: r.screenshot ?? findScreenshot(tcId),
    dataFile: r.dataFile ?? null,
    steps,
    retries: r.retries ?? 0,
    retryHistory,
    history: [],
    bug: r.bug ?? null,
    warning: r.warning ?? null,
    regression: null,
    source: 'last-run',
  };
}

function formatFileTs(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
}

function main(): void {
  const args = parseArgs();
  console.log(`[build-report] 过滤条件: ${JSON.stringify(args)}`);

  const lastRun: LastRun | null = getRunState();
  const history = loadHistory();
  const parsed = parseTestCaseFiles(testCasesDir);
  if (parsed.size === 0) {
    console.error('[build-report] ❌ 未解析到任何用例（docs/test-cases 为空？）');
    process.exit(1);
  }
  if (!lastRun) {
    console.warn('[build-report] ⚠️ 未找到 last-run.json，将全部按"有截图无记录=fail"处理。');
    console.warn('[build-report]    若是首次使用，请先跑 `npx tsx scripts/migrate-from-screenshots.ts`');
  }

  const cases: CaseData[] = [];
  let stat = { fromLastRun: 0, fromHistory: 0, missingRecord: 0, filtered: 0, noShot: 0 };

  for (const [tcId, md] of parsed) {
    if (args.priority && !args.priority.includes(md.priority)) {
      stat.filtered++;
      continue;
    }
    if (args.module && md.module !== args.module) {
      stat.filtered++;
      continue;
    }

    const lastRunCase = lastRun?.cases[tcId];
    const histRec = history[tcId];
    const shot = findScreenshot(tcId);

    let c: CaseData | null = null;
    if (lastRunCase) {
      c = mergeLastRunCase(tcId, md, lastRunCase);
      stat.fromLastRun++;
    } else if (histRec && histRec.history.length > 0) {
      // 本轮未重跑 → 沿用 history.json 最后一次执行结果
      c = buildHistoryFallbackCase(tcId, md, histRec.history[histRec.history.length - 1], shot);
      stat.fromHistory++;
    } else if (shot) {
      c = buildMissingRecordCase(tcId, md, shot);
      stat.missingRecord++;
    } else {
      stat.noShot++;
      continue;
    }

    if (histRec) {
      c.history = histRec.history.map((h) => ({
        run: `第${h.run}次`,
        date: h.date,
        status: h.status,
        time: h.time,
      }));
      c.regression = diagnoseRegression(histRec.history);
    }

    cases.push(c);
  }

  cases.sort((a, b) => {
    if (a.module !== b.module) return a.module.localeCompare(b.module, 'zh');
    return a.id.localeCompare(b.id);
  });

  const failCount = cases.filter((c) => c.status === 'fail' || c.status === 'partial').length;
  const overallStatus = failCount > 0 ? 'failed' : 'passed';

  const now = new Date();
  const displayTs = humanTs(now);
  const fileTs = formatFileTs(now);
  const fileName = `${projectConfig.project.name}测试报告${fileTs}.html`;
  const outPath = path.resolve(outDir, fileName);

  const html = renderHtml({
    projectName: projectConfig.project.name,
    generatedAt: displayTs,
    executedAt: lastRun?.meta?.finishedAt ?? lastRun?.meta?.startedAt ?? displayTs,
    env: lastRun?.meta?.env || projectConfig.project.url.replace(/^https?:\/\//, ''),
    version: lastRun?.meta?.version || 'v1.0',
    cases,
    overallStatus,
  });

  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(outPath, html, 'utf-8');

  console.log(`[build-report] 纳入 ${cases.length} 条`);
  console.log(`[build-report]   · last-run 本轮记录: ${stat.fromLastRun}`);
  console.log(`[build-report]   · history 沿用上次结果: ${stat.fromHistory}`);
  console.log(`[build-report]   · 仅有截图无记录（标 fail）: ${stat.missingRecord}`);
  console.log(`[build-report]   · 过滤排除: ${stat.filtered}`);
  console.log(`[build-report]   · 无截图无记录跳过: ${stat.noShot}`);
  console.log(`[build-report] ✅ 报告已生成: ${outPath}`);
}

main();
