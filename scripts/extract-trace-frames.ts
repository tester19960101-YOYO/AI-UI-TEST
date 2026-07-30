/**
 * Trace 抽帧 — 把 Playwright 失败用例的 trace.zip 转成步骤截图序列
 *
 * 触发方式:
 *   - 自动:report-generator 在 onEnd 阶段调用 extractAllFailedTraces()
 *   - 手动:npx tsx scripts/extract-trace-frames.ts
 *
 * 工作原理:
 *   1. 扫 test-results/<*TC_ID*>/trace.zip(playwright.config.ts 配 trace: 'retain-on-failure')
 *   2. 解 zip 取 0-trace.trace(NDJSON 事件流)与 resources/*.jpeg(全程录屏帧)
 *   3. 配对 before/after,过滤白名单 method(click/fill/goto/expect 等),拿到关键 action 列表
 *   4. 对每个 action,按 timestamp 找最近的 screencast jpeg
 *   5. 输出到 docs/screenshots/.steps/<TC_ID>/NN-<method>-<param>.jpeg
 *
 * 时间体系说明:
 *   - before.startTime / after.endTime 与 screencast-frame.timestamp 同源(trace 内部相对秒)
 *   - 文件名里的时间戳是 wall clock,不要直接用
 */

import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';
import * as os from 'os';

const ROOT = path.resolve(__dirname, '..');
const TEST_RESULTS = path.resolve(ROOT, 'test-results');
const STEP_BASE = path.resolve(ROOT, 'docs/screenshots/.steps');

const KEEP_METHODS = new Set([
  'goto',
  'click',
  'dblclick',
  'fill',
  'press',
  'type',
  'check',
  'uncheck',
  'selectOption',
  'scrollIntoViewIfNeeded',
  'hover',
  'waitForResponse',
  'waitForURL',
  'waitForSelector',
  'expect',
  'toBeVisible',
  'toBeHidden',
  'toHaveText',
  'toHaveValue',
  'toBeEnabled',
  'toBeDisabled',
  'toBeChecked',
]);

interface TraceAction {
  callId: string;
  method: string;
  classKind: string;
  params: Record<string, unknown> | undefined;
  startTime: number;
  endTime: number;
}

interface ScreenFrame {
  timestamp: number;
  sha1: string;
}

/**
 * Playwright 把测试名里的 `_` 替换成 `-` 做目录名,需要还原。
 * 示例:`ui-重点关注管理-...-TC-FOCUS-037-未来出生日期-chromium` → `TC_FOCUS_037`
 * 严格匹配 `TC[-_]<字母>[-_]<数字>` 这个模式,避免误吞后续中文。
 */
function extractTcId(dirName: string): string | null {
  const m = dirName.match(/(TC[-_][A-Z]+[-_]\d+)/);
  if (!m) return null;
  return m[1].replace(/-/g, '_');
}

function isRetryDir(dirName: string): { tcId: string; retry: number } | null {
  const tcId = extractTcId(dirName);
  if (!tcId) return null;
  const retryMatch = dirName.match(/-retry(\d+)$/);
  return { tcId, retry: retryMatch ? parseInt(retryMatch[1], 10) : 0 };
}

function safe(s: string): string {
  return s
    .replace(/[^\w一-龥\-]/g, '_')
    .replace(/_+/g, '_')
    .slice(0, 50);
}

function shortParam(method: string, params: Record<string, unknown> | undefined): string {
  if (!params) return '';
  const p = params as Record<string, unknown>;
  if (method === 'goto' || method === 'waitForURL') {
    const url = String(p.url || '').split('?')[0];
    return url.split('/').filter(Boolean).slice(-2).join('-');
  }
  if (method === 'waitForResponse') {
    const url = String(p.url || '').split('?')[0];
    return url.split('/').filter(Boolean).slice(-2).join('-');
  }
  if (method === 'fill' || method === 'type') {
    return String(p.value || '').slice(0, 30);
  }
  if (method === 'press') {
    return String(p.key || '');
  }
  if (method === 'selectOption') {
    return String(p.values || p.value || '').slice(0, 30);
  }
  if (method === 'expect' && p.expression) {
    return String(p.expression).replace(/[^\w]/g, '_').slice(0, 30);
  }
  // selector/locator 内部信息,暂不暴露(过长)
  return '';
}

function parseTrace(traceFile: string): { actions: TraceAction[]; frames: ScreenFrame[] } {
  const text = fs.readFileSync(traceFile, 'utf8');
  const lines = text.split('\n').filter(Boolean);

  const beforeMap = new Map<string, { method: string; classKind: string; params: Record<string, unknown> | undefined; startTime: number }>();
  const actions: TraceAction[] = [];
  const frames: ScreenFrame[] = [];

  for (const line of lines) {
    let e: Record<string, unknown>;
    try {
      e = JSON.parse(line);
    } catch {
      continue;
    }
    const t = e.type;
    if (t === 'before') {
      beforeMap.set(String(e.callId), {
        method: String(e.method || ''),
        classKind: String(e.class || ''),
        params: e.params as Record<string, unknown> | undefined,
        startTime: Number(e.startTime || 0),
      });
    } else if (t === 'after') {
      const before = beforeMap.get(String(e.callId));
      if (!before) continue;
      actions.push({
        callId: String(e.callId),
        method: before.method,
        classKind: before.classKind,
        params: before.params,
        startTime: before.startTime,
        endTime: Number(e.endTime || before.startTime),
      });
    } else if (t === 'screencast-frame') {
      frames.push({
        timestamp: Number(e.timestamp || 0),
        sha1: String(e.sha1 || ''),
      });
    }
  }

  frames.sort((a, b) => a.timestamp - b.timestamp);
  actions.sort((a, b) => a.endTime - b.endTime);
  return { actions, frames };
}

function findNearestFrame(frames: ScreenFrame[], targetTime: number): ScreenFrame | null {
  if (frames.length === 0) return null;
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timestamp < targetTime) lo = mid + 1;
    else hi = mid;
  }
  const a = frames[Math.max(0, lo - 1)];
  const b = frames[lo];
  return Math.abs(a.timestamp - targetTime) <= Math.abs(b.timestamp - targetTime) ? a : b;
}

/**
 * 处理一个 trace.zip:解压 → 抽帧 → 落盘到 .steps/<TC_ID>{__retryN}/。
 * 返回抽出的帧数。
 */
function processTrace(zipPath: string, tcId: string, retry: number): number {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'trace-extract-'));
  try {
    // 解所有 *-trace.trace + jpeg(每个 BrowserContext / APIRequestContext 一个 trace 文件)
    try {
      execSync(
        `unzip -o -q "${zipPath}" "*-trace.trace" "resources/*.jpeg" -d "${tmpDir}"`,
        { stdio: 'pipe' },
      );
    } catch {
      // 部分文件不存在也允许通过
    }

    // 收集所有 trace 文件 → 合并 actions + frames(每个文件独立配对 before/after,callId 不跨文件冲突)
    const allActions: TraceAction[] = [];
    const allFrames: ScreenFrame[] = [];
    const traceFiles = fs.existsSync(tmpDir)
      ? fs.readdirSync(tmpDir).filter((f) => /^\d+-trace\.trace$/.test(f))
      : [];
    for (const tf of traceFiles) {
      const { actions, frames } = parseTrace(path.join(tmpDir, tf));
      allActions.push(...actions);
      allFrames.push(...frames);
    }
    if (allFrames.length === 0 || allActions.length === 0) return 0;
    const actions = allActions.sort((a, b) => a.endTime - b.endTime);
    const frames = allFrames.sort((a, b) => a.timestamp - b.timestamp);

    const suffix = retry > 0 ? `__retry${retry}` : '';
    const outDir = path.join(STEP_BASE, `${tcId}${suffix}`);
    // 清旧帧,避免上次抽帧残留
    if (fs.existsSync(outDir)) fs.rmSync(outDir, { recursive: true, force: true });
    fs.mkdirSync(outDir, { recursive: true });

    let seq = 0;
    const usedSha1 = new Set<string>();

    for (const action of actions) {
      if (!KEEP_METHODS.has(action.method)) continue;
      const frame = findNearestFrame(frames, action.endTime);
      if (!frame) continue;
      if (usedSha1.has(frame.sha1)) continue;
      const src = path.join(tmpDir, 'resources', frame.sha1);
      if (!fs.existsSync(src)) continue;
      usedSha1.add(frame.sha1);

      seq++;
      const seqStr = String(seq).padStart(2, '0');
      const param = shortParam(action.method, action.params);
      const label = safe(param ? `${action.method}-${param}` : action.method);
      fs.copyFileSync(src, path.join(outDir, `${seqStr}-${label}.jpeg`));
    }

    return seq;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

/**
 * 扫 test-results/ 下所有 trace.zip,抽帧到 .steps/<TC_ID>/。
 * 由 reporter onEnd 调用,也可命令行手动触发。
 */
export function extractAllFailedTraces(): { processed: number; totalFrames: number } {
  if (!fs.existsSync(TEST_RESULTS)) return { processed: 0, totalFrames: 0 };
  fs.mkdirSync(STEP_BASE, { recursive: true });

  let processed = 0;
  let totalFrames = 0;
  const subdirs = fs.readdirSync(TEST_RESULTS);
  for (const d of subdirs) {
    const sub = path.join(TEST_RESULTS, d);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(sub);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    const meta = isRetryDir(d);
    if (!meta) continue;
    const traceZip = path.join(sub, 'trace.zip');
    if (!fs.existsSync(traceZip)) continue;
    try {
      const n = processTrace(traceZip, meta.tcId, meta.retry);
      console.log(
        `[extract-trace-frames] ${meta.tcId}${meta.retry > 0 ? ` (retry${meta.retry})` : ''}: ${n} frames`,
      );
      processed++;
      totalFrames += n;
    } catch (e) {
      console.warn(
        `[extract-trace-frames] ${meta.tcId} 处理失败: ${(e as Error).message}`,
      );
    }
  }
  return { processed, totalFrames };
}

if (require.main === module) {
  const r = extractAllFailedTraces();
  console.log(
    `[extract-trace-frames] 完成:处理 ${r.processed} 个 trace,共抽 ${r.totalFrames} 张帧`,
  );
}
