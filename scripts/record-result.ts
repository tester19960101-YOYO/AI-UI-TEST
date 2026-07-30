/**
 * 记录一条测试用例执行结果。
 *
 * 用法（CLI）：
 *
 *   # 快速通过（steps 从 md 中推导）
 *   npx tsx scripts/record-result.ts --id=TC_XXX --status=pass --time=1.5s
 *
 *   # 失败必须提供 bug
 *   npx tsx scripts/record-result.ts --id=TC_XXX --status=fail --time=3.2s \
 *     --actual="提交后未弹出阻断提示" --bug-title="重复分类未被拦截" --bug-body="..."
 *
 *   # 复杂字段走 JSON 文件
 *   npx tsx scripts/record-result.ts --id=TC_XXX --input-json=/tmp/tc_xxx.json
 *
 * 参数：
 *   --id=TC_XXX                 （必填）用例 ID
 *   --status=pass|fail|block|partial   （必填）
 *   --time=1.5s                 耗时（默认 —）
 *   --actual="..."              实际结果（默认 pass 时为 "与预期一致"）
 *   --steps='[{...}]'           步骤数组 JSON（可选，省略时从 md 生成）
 *   --bug-title / --bug-body    失败必填
 *   --warning-title / --warning-body   可选
 *   --screenshot=<path>         截图相对路径，默认自动扫 docs/screenshots/ 匹配
 *   --data-file=<path>          测试数据文件路径
 *   --retries=N                 重试次数（默认 0）
 *   --input-json=<file>         一次性从 JSON 文件读全部字段
 *   --role="管理员"              执行该用例的角色中文名（用于禅道 Bug 写入的标题拼接，可选）
 */

import * as fs from 'fs';
import * as path from 'path';
import { parseTestCaseFiles } from './report-parsers';
import {
  recordResult,
  type CaseResult,
  type CaseStatus,
  type StepResult,
} from './test-runner-api';

const ROOT = path.resolve(__dirname, '..');
const SCREENSHOTS_DIR = path.resolve(ROOT, 'docs/screenshots');
const TEST_CASES_DIR = path.resolve(ROOT, 'docs/test-cases');

interface CliArgs {
  id: string | null;
  status: CaseStatus | null;
  time: string;
  actual: string | null;
  steps: StepResult[] | null;
  bugTitle: string | null;
  bugBody: string | null;
  warningTitle: string | null;
  warningBody: string | null;
  screenshot: string | null;
  dataFile: string | null;
  retries: number;
  inputJson: string | null;
  role: string | null;
}

function parseArgs(): CliArgs {
  const a: CliArgs = {
    id: null, status: null, time: '—', actual: null, steps: null,
    bugTitle: null, bugBody: null, warningTitle: null, warningBody: null,
    screenshot: null, dataFile: null, retries: 0, inputJson: null,
    role: null,
  };
  for (const raw of process.argv.slice(2)) {
    const m = raw.match(/^--([^=]+)=(.*)$/);
    if (!m) continue;
    const [, key, value] = m;
    switch (key) {
      case 'id': a.id = value.trim(); break;
      case 'status': a.status = value.trim() as CaseStatus; break;
      case 'time': a.time = value.trim(); break;
      case 'actual': a.actual = value; break;
      case 'steps': a.steps = JSON.parse(value) as StepResult[]; break;
      case 'bug-title': a.bugTitle = value; break;
      case 'bug-body': a.bugBody = value; break;
      case 'warning-title': a.warningTitle = value; break;
      case 'warning-body': a.warningBody = value; break;
      case 'screenshot': a.screenshot = value; break;
      case 'data-file': a.dataFile = value; break;
      case 'retries': a.retries = parseInt(value, 10) || 0; break;
      case 'input-json': a.inputJson = value; break;
      case 'role': a.role = value.trim(); break;
    }
  }
  return a;
}

function findScreenshot(tcId: string): string | null {
  if (!fs.existsSync(SCREENSHOTS_DIR)) return null;
  const exact = path.resolve(SCREENSHOTS_DIR, `${tcId}.png`);
  if (fs.existsSync(exact)) return `../screenshots/${tcId}.png`;
  const match = fs.readdirSync(SCREENSHOTS_DIR).find((f) => f.startsWith(`${tcId}_`) && f.endsWith('.png'));
  return match ? `../screenshots/${match}` : null;
}

function buildStepsFromMd(tcId: string, status: CaseStatus): StepResult[] | null {
  const parsed = parseTestCaseFiles(TEST_CASES_DIR);
  const md = parsed.get(tcId);
  if (!md || md.steps.length === 0) return null;
  const lastIdx = md.steps.length - 1;
  return md.steps.map<StepResult>((desc, i) => ({
    status: status === 'pass' ? 'pass' : i === lastIdx ? 'fail' : 'pass',
    desc,
    time: '—',
    attach: status !== 'pass' && i === lastIdx,
  }));
}

function main(): void {
  const args = parseArgs();

  let result: Partial<CaseResult> & { id?: string } = {};
  let id = args.id;

  if (args.inputJson) {
    const json = JSON.parse(fs.readFileSync(args.inputJson, 'utf-8'));
    if (json.id) id = json.id;
    Object.assign(result, json);
  }

  if (!id) throw new Error('缺少 --id=TC_XXX');
  if (args.status) result.status = args.status;
  if (!result.status) throw new Error('缺少 --status=pass|fail|block|partial');

  result.time = result.time ?? args.time;
  result.retries = result.retries ?? args.retries;
  result.retryHistory = result.retryHistory ?? [];

  // actual
  if (args.actual !== null) result.actual = args.actual;
  if (!result.actual) {
    result.actual = result.status === 'pass' ? '与预期一致' : '（未填写实际结果）';
  }

  // steps
  if (args.steps) result.steps = args.steps;
  if (!result.steps || result.steps.length === 0) {
    result.steps = buildStepsFromMd(id, result.status) ?? [
      { status: result.status === 'pass' ? 'pass' : 'fail', desc: '执行用例', time: result.time ?? '—', attach: result.status !== 'pass' },
    ];
  }

  // bug
  if (args.bugTitle || args.bugBody) {
    result.bug = { title: args.bugTitle ?? `${id} 失败`, body: args.bugBody ?? '无详情' };
  }
  if (!result.bug && (result.status === 'fail' || result.status === 'partial' || result.status === 'block')) {
    result.bug = { title: `${id} 未通过`, body: result.actual ?? '未提供详情' };
  }
  if (result.status === 'pass') result.bug = null;

  // warning
  if (args.warningTitle || args.warningBody) {
    result.warning = { title: args.warningTitle ?? '警告', body: args.warningBody ?? '' };
  }
  if (result.warning === undefined) result.warning = null;

  // screenshot
  result.screenshot = args.screenshot ?? result.screenshot ?? findScreenshot(id);
  result.dataFile = args.dataFile ?? result.dataFile ?? null;

  // role（用于禅道 Bug 写入的标题拼接）
  if (args.role) result.role = args.role;

  recordResult(id, result as CaseResult);
  console.log(`[record-result] ✅ ${id} → ${result.status} (screenshot: ${result.screenshot ?? '无'})`);
}

main();
