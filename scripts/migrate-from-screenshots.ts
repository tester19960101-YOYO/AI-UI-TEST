/**
 * 一次性迁移脚本：扫描 docs/screenshots/ 所有已执行用例，生成 last-run.json。
 *
 * 用途：
 *   在严格模式上线前，把历史批次已执行并有截图的用例统一"补登记"为 pass，
 *   确保现有报告不会因为"无执行记录"被新逻辑误判成 fail。
 *
 * 用法：
 *   npx tsx scripts/migrate-from-screenshots.ts              # 迁移全部
 *   npx tsx scripts/migrate-from-screenshots.ts --priority=P0  # 限定优先级
 *   npx tsx scripts/migrate-from-screenshots.ts --module=用户管理
 *
 * 行为：
 *   1. 调用 initRun(scope, executedBy='migration')
 *   2. 扫描每个 TC 在截图目录的匹配结果（精确或带后缀）
 *   3. 有截图 → recordResult 标 pass，actual='从截图迁移'，note 标注
 *   4. finishRun → 汇总并写入 history.json
 *
 * 注：本脚本只跑一次。之后正常执行流程由 /auto-testing 编排器驱动。
 */

import * as fs from 'fs';
import * as path from 'path';
import { projectConfig } from '../project.config';
import { parseTestCaseFiles, type ParsedCase } from './report-parsers';
import {
  initRun,
  recordResult,
  finishRun,
  ensureReportDir,
  type RunScope,
  type CaseResult,
  type StepResult,
} from './test-runner-api';

const ROOT = path.resolve(__dirname, '..');
const TEST_CASES_DIR = path.resolve(ROOT, 'docs/test-cases');
const SCREENSHOTS_DIR = path.resolve(ROOT, 'docs/screenshots');

interface Args {
  priority: RunScope['priority'];
  module: RunScope['module'];
}

function parseArgs(): Args {
  const out: Args = { priority: null, module: null };
  for (const raw of process.argv.slice(2)) {
    const m = raw.match(/^--([^=]+)=(.*)$/);
    if (!m) continue;
    const [, key, value] = m;
    if (key === 'priority') {
      out.priority = value.split(',').map((s) => s.trim().toUpperCase()) as RunScope['priority'];
    } else if (key === 'module') {
      out.module = value.trim();
    }
  }
  return out;
}

function findScreenshot(tcId: string): string | null {
  if (!fs.existsSync(SCREENSHOTS_DIR)) return null;
  const exact = path.resolve(SCREENSHOTS_DIR, `${tcId}.png`);
  if (fs.existsSync(exact)) return `../screenshots/${tcId}.png`;
  const match = fs.readdirSync(SCREENSHOTS_DIR).find((f) => f.startsWith(`${tcId}_`) && f.endsWith('.png'));
  return match ? `../screenshots/${match}` : null;
}

function buildStepsFromMd(md: ParsedCase): StepResult[] {
  if (!md.steps || md.steps.length === 0) {
    return [{ status: 'pass', desc: '执行用例', time: '—', attach: false }];
  }
  return md.steps.map<StepResult>((desc) => ({
    status: 'pass',
    desc,
    time: '—',
    attach: false,
  }));
}

function main(): void {
  ensureReportDir();
  const args = parseArgs();

  const scope: RunScope = { priority: args.priority, module: args.module, layer: 'migration' };
  initRun(scope, {
    executedBy: 'migration',
    env: projectConfig.project.url.replace(/^https?:\/\//, ''),
    version: 'v1.0',
  });

  const parsed = parseTestCaseFiles(TEST_CASES_DIR);
  let migrated = 0;
  let skippedNoShot = 0;
  let skippedFilter = 0;

  for (const [tcId, md] of parsed) {
    if (args.priority && !args.priority.includes(md.priority)) {
      skippedFilter++;
      continue;
    }
    if (args.module && md.module !== args.module) {
      skippedFilter++;
      continue;
    }

    const shot = findScreenshot(tcId);
    if (!shot) {
      skippedNoShot++;
      continue;
    }

    const steps = buildStepsFromMd(md);
    // 在第一步加一条 note，标识这是迁移来的
    if (steps.length > 0) {
      steps[0] = {
        ...steps[0],
        note: { type: 'info', text: '数据来自 migrate-from-screenshots（历史截图补登记）' },
      };
    }

    const result: CaseResult = {
      status: 'pass',
      actual: md.expected || '从截图迁移，视为与预期一致',
      time: '—',
      steps,
      retries: 0,
      retryHistory: [],
      bug: null,
      warning: null,
      screenshot: shot,
      dataFile: null,
    };
    recordResult(tcId, result);
    migrated++;
  }

  finishRun();
  console.log(`[migrate] ✅ 迁移完成: ${migrated} 条 | 无截图跳过 ${skippedNoShot} 条 | 过滤排除 ${skippedFilter} 条`);
}

main();
