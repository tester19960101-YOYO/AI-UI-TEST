/**
 * 测试执行结果管理核心 API
 *
 * 职责：
 *   - initRun：开始一次执行，写入 meta + 清空 cases
 *   - recordResult：追加一条用例结果（原子写入 + schema 校验）
 *   - finishRun：结束一次执行，写 summary，并把每条结果 append 到 history.json
 *   - getRunState：读取当前 last-run.json（续跑/查询用）
 *   - loadHistory：读取 history.json（build-report 用）
 *
 * 文件契约：
 *   docs/testReport/last-run.json  — 本次执行的完整结果
 *   docs/testReport/history.json   — 按用例 ID 累积的历史执行记录
 *
 * 所有写入均走"写临时文件 → rename"的原子操作，防止中途损坏。
 */

import * as fs from 'fs';
import * as path from 'path';

// ───────────────────── 类型 ─────────────────────

export type CaseStatus = 'pass' | 'fail' | 'block' | 'partial';
export type StepStatus = 'pass' | 'fail' | 'skip' | 'warn';

export interface StepResult {
  status: StepStatus;
  desc: string;
  time: string;
  attach: boolean;
  note?: { type: 'info' | 'warn' | 'fail'; text: string };
}

export interface CaseResult {
  status: CaseStatus;
  actual: string;
  time: string;
  steps: StepResult[];
  retries?: number;
  retryHistory?: StepResult[];
  bug?: { title: string; body: string } | null;
  warning?: { title: string; body: string } | null;
  screenshot?: string | null;
  dataFile?: string | null;
  finishedAt?: string;
  /** 执行该用例的角色中文名（如"管理员"）。用于禅道 Bug 写入标题。 */
  role?: string;
}

export interface RunScope {
  priority: Array<'P0' | 'P1' | 'P2'> | null;
  module: string | null;
  layer: 'ui' | 'api' | 'all' | 'migration';
}

export interface RunMeta {
  startedAt: string;
  finishedAt: string | null;
  executedBy: 'agent' | 'playwright' | 'migration';
  scope: RunScope;
  env: string;
  version: string;
}

export interface RunSummary {
  total: number;
  pass: number;
  fail: number;
  block: number;
  duration: string;
}

export interface LastRun {
  meta: RunMeta;
  summary: RunSummary;
  cases: Record<string, CaseResult>;
}

export interface HistoryEntry {
  run: number;
  date: string;
  status: CaseStatus;
  time: string;
}

export type HistoryFile = Record<string, { history: HistoryEntry[] }>;

// ───────────────────── 常量 ─────────────────────

const ROOT = path.resolve(__dirname, '..');
export const LAST_RUN_PATH = path.resolve(ROOT, 'docs/testReport/last-run.json');
export const HISTORY_PATH = path.resolve(ROOT, 'docs/testReport/history.json');
const REPORT_DIR = path.resolve(ROOT, 'docs/testReport');

// ───────────────────── 原子写入 ─────────────────────

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf-8');
  fs.renameSync(tmp, filePath);
}

// ───────────────────── schema 校验 ─────────────────────

const VALID_STATUS: CaseStatus[] = ['pass', 'fail', 'block', 'partial'];
const VALID_STEP_STATUS: StepStatus[] = ['pass', 'fail', 'skip', 'warn'];
const VALID_LAYER: RunScope['layer'][] = ['ui', 'api', 'all', 'migration'];

export function validateCaseResult(id: string, r: CaseResult): string[] {
  const errs: string[] = [];
  if (!id || !/^TC[_-][A-Z0-9_]+$/.test(id)) errs.push(`非法 tcId: ${id}`);
  if (!VALID_STATUS.includes(r.status)) errs.push(`非法 status: ${r.status}`);
  if (typeof r.actual !== 'string') errs.push('actual 必须是字符串');
  if (typeof r.time !== 'string') errs.push('time 必须是字符串');
  if (!Array.isArray(r.steps)) errs.push('steps 必须是数组');
  else {
    r.steps.forEach((s, i) => {
      if (!VALID_STEP_STATUS.includes(s.status)) errs.push(`steps[${i}].status 非法: ${s.status}`);
      if (typeof s.desc !== 'string') errs.push(`steps[${i}].desc 必须是字符串`);
    });
  }
  if ((r.status === 'fail' || r.status === 'partial' || r.status === 'block') && !r.bug) {
    errs.push(`status=${r.status} 时必须提供 bug { title, body }`);
  }
  return errs;
}

// ───────────────────── 公共 API ─────────────────────

export function initRun(scope: RunScope, opts: {
  executedBy?: RunMeta['executedBy'];
  env?: string;
  version?: string;
} = {}): LastRun {
  const meta: RunMeta = {
    startedAt: humanTs(new Date()),
    finishedAt: null,
    executedBy: opts.executedBy ?? 'agent',
    scope,
    env: opts.env ?? '',
    version: opts.version ?? 'v1.0',
  };
  const run: LastRun = {
    meta,
    summary: { total: 0, pass: 0, fail: 0, block: 0, duration: '—' },
    cases: {},
  };
  atomicWriteJson(LAST_RUN_PATH, run);
  return run;
}

export function recordResult(id: string, result: CaseResult): void {
  const errs = validateCaseResult(id, result);
  if (errs.length) throw new Error(`[record-result] 校验失败:\n  - ${errs.join('\n  - ')}`);

  const run = getRunState();
  if (!run) throw new Error('[record-result] 未找到 last-run.json，请先 init-run');

  run.cases[id] = {
    ...result,
    finishedAt: result.finishedAt ?? humanTs(new Date()),
  };
  atomicWriteJson(LAST_RUN_PATH, run);
}

export function finishRun(): { run: LastRun; historyPath: string } {
  const run = getRunState();
  if (!run) throw new Error('[finish-run] 未找到 last-run.json，请先 init-run');

  const caseList = Object.values(run.cases);
  run.summary = {
    total: caseList.length,
    pass: caseList.filter((c) => c.status === 'pass').length,
    fail: caseList.filter((c) => c.status === 'fail' || c.status === 'partial').length,
    block: caseList.filter((c) => c.status === 'block').length,
    duration: computeDuration(run.meta.startedAt, humanTs(new Date())),
  };
  run.meta.finishedAt = humanTs(new Date());
  atomicWriteJson(LAST_RUN_PATH, run);

  appendToHistory(run);
  return { run, historyPath: HISTORY_PATH };
}

export function getRunState(): LastRun | null {
  if (!fs.existsSync(LAST_RUN_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(LAST_RUN_PATH, 'utf-8')) as LastRun;
  } catch {
    return null;
  }
}

export function loadHistory(): HistoryFile {
  if (!fs.existsSync(HISTORY_PATH)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf-8'));
    return normalizeHistory(raw);
  } catch {
    return {};
  }
}

function normalizeHistory(raw: unknown): HistoryFile {
  if (!raw || typeof raw !== 'object') return {};
  const out: HistoryFile = {};
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (Array.isArray(v)) {
      // 旧格式：{ TC_XXX: [{ run, date, status, time }] }
      out[id] = { history: (v as Array<Record<string, unknown>>).map(normalizeHistoryEntry) };
    } else if (v && typeof v === 'object' && Array.isArray((v as { history?: unknown }).history)) {
      // 新格式：{ TC_XXX: { history: [...] } }
      out[id] = {
        history: ((v as { history: Array<Record<string, unknown>> }).history).map(normalizeHistoryEntry),
      };
    }
  }
  return out;
}

function normalizeHistoryEntry(e: Record<string, unknown>): HistoryEntry {
  const runRaw = e.run;
  const run =
    typeof runRaw === 'number'
      ? runRaw
      : typeof runRaw === 'string'
        ? parseInt(String(runRaw).replace(/[^\d]/g, ''), 10) || 1
        : 1;
  return {
    run,
    date: String(e.date ?? ''),
    status: (VALID_STATUS.includes(e.status as CaseStatus) ? e.status : 'pass') as CaseStatus,
    time: String(e.time ?? ''),
  };
}

function appendToHistory(run: LastRun): void {
  const history = loadHistory();
  for (const [id, c] of Object.entries(run.cases)) {
    const entry: HistoryEntry = {
      run: (history[id]?.history.length ?? 0) + 1,
      date: c.finishedAt ?? run.meta.finishedAt ?? humanTs(new Date()),
      status: c.status,
      time: c.time,
    };
    if (!history[id]) history[id] = { history: [] };
    history[id].history.push(entry);
    if (history[id].history.length > 20) {
      history[id].history = history[id].history.slice(-20);
    }
  }
  atomicWriteJson(HISTORY_PATH, history);
}

// ───────────────────── 工具 ─────────────────────

export function humanTs(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

function computeDuration(startIso: string, endIso: string): string {
  const parse = (s: string) => {
    const m = s.match(/(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})/);
    if (!m) return NaN;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]).getTime();
  };
  const start = parse(startIso);
  const end = parse(endIso);
  if (!isFinite(start) || !isFinite(end) || end < start) return '—';
  const sec = Math.round((end - start) / 1000);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  if (m < 60) return `${m}m ${s}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function parseLayer(raw: string): RunScope['layer'] {
  const v = raw.toLowerCase();
  if (VALID_LAYER.includes(v as RunScope['layer'])) return v as RunScope['layer'];
  throw new Error(`非法 layer: ${raw}（可选 ui/api/all/migration）`);
}

export function ensureReportDir(): void {
  fs.mkdirSync(REPORT_DIR, { recursive: true });
}

/**
 * 诊断回归对比：对同一用例的 history，判定回归标签
 *   - newFail：本次 fail/partial & 上次 pass
 *   - newPass：本次 pass & 上次 fail/partial
 *   - stableFail：本次 fail/partial & 上次也 fail/partial
 *   - flaky：近 3 次中出现过跳变
 *   - null：首次执行，或无法判定
 */
export type RegressionTag = 'newFail' | 'newPass' | 'stableFail' | 'flaky' | null;

export function diagnoseRegression(history: HistoryEntry[]): RegressionTag {
  if (history.length < 2) return null;
  const last = history[history.length - 1].status;
  const prev = history[history.length - 2].status;
  const isFail = (s: CaseStatus) => s === 'fail' || s === 'partial';

  if (isFail(last) && !isFail(prev)) return 'newFail';
  if (!isFail(last) && isFail(prev)) return 'newPass';
  if (isFail(last) && isFail(prev)) return 'stableFail';

  const recent = history.slice(-3).map((h) => h.status);
  if (recent.length >= 3) {
    const failed = recent.filter(isFail).length;
    if (failed > 0 && failed < recent.length) return 'flaky';
  }
  return null;
}
