/**
 * 自定义 HTML 测试报告生成器（Playwright Reporter）
 *
 * 职责：
 *   - 监听 Playwright 执行事件，收集每条用例结果
 *   - 从 docs/test-cases/*.md 读取 module/type/priority/前置/预期 等元数据
 *   - 合并生成 cases[] 数组，渲染成单文件 HTML
 *   - 输出路径：docs/testReport/<项目名称>测试报告<YYYYMMDDHHmm>.html
 *
 * 接入方式（见 playwright.config.ts）：
 *   reporter: [['list'], ['./scripts/report-generator.ts']]
 */

import type {
  Reporter,
  FullConfig,
  Suite,
  TestCase,
  TestResult,
  FullResult,
  TestStep,
} from '@playwright/test/reporter';
import * as fs from 'fs';
import * as path from 'path';
import { projectConfig } from '../project.config';
import { parseTestCaseFiles, type ParsedCase } from './report-parsers';
import { renderHtml } from './report-template';

export interface StepData {
  status: 'pass' | 'fail' | 'skip' | 'warn';
  desc: string;
  time: string;
  note?: { type: 'info' | 'warn' | 'fail'; text: string };
  attach: boolean;
}

export interface CaseData {
  id: string;
  module: string;
  title: string;
  status: 'pass' | 'fail' | 'block' | 'partial';
  type: string;
  priority: 'P0' | 'P1' | 'P2';
  time: string;
  precondition: string;
  testData: string;
  expected: string;
  actual: string;
  screenshot: string | null;
  stepShots: string[] | null;
  dataFile: string | null;
  steps: StepData[];
  retries: number;
  retryHistory: StepData[];
  history: Array<{ run: string; date: string; status: string; time: string }>;
  bug: { title: string; body: string } | null;
  warning: { title: string; body: string } | null;
  regression: 'newFail' | 'newPass' | 'stableFail' | 'flaky' | null;
  source: 'last-run' | 'history-fallback' | 'screenshot-missing-record';
}

export default class CustomHtmlReporter implements Reporter {
  private cases: CaseData[] = [];
  private parsedMd: Map<string, ParsedCase> = new Map();
  private rootDir: string;
  private outDir: string;
  private screenshotDir: string;
  private historyFile: string;

  constructor(options: { outputDir?: string } = {}) {
    this.rootDir = path.resolve(__dirname, '..');
    this.outDir = options.outputDir
      ? path.resolve(this.rootDir, options.outputDir)
      : path.resolve(this.rootDir, 'docs/testReport');
    this.screenshotDir = path.resolve(this.rootDir, 'docs/screenshots');
    this.historyFile = path.resolve(this.outDir, 'history.json');
  }

  onBegin(_config: FullConfig, _suite: Suite): void {
    try {
      this.parsedMd = parseTestCaseFiles(path.resolve(this.rootDir, 'docs/test-cases'));
      console.log(`[report-generator] 已加载 ${this.parsedMd.size} 条用例元数据`);
    } catch (e) {
      console.warn(`[report-generator] 解析 test-cases md 失败: ${(e as Error).message}`);
    }
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const tcId = this.extractTcId(test.title);
    if (!tcId) return;

    const md = this.parsedMd.get(tcId);

    const status: CaseData['status'] = this.mapStatus(result.status);
    const steps: StepData[] = this.buildSteps(result);
    const screenshot = this.resolveScreenshot(tcId);
    const stepShots = this.resolveStepShots(tcId);
    const actual = status === 'pass'
      ? (md?.expected ?? '与预期一致')
      : this.extractFailureReason(result);

    const caseData: CaseData = {
      id: tcId,
      module: md?.module ?? this.extractModuleFromTest(test),
      title: md?.title ?? test.title,
      status,
      type: md?.type ?? '功能',
      priority: (md?.priority ?? 'P1') as 'P0' | 'P1' | 'P2',
      time: this.formatDuration(result.duration),
      precondition: md?.precondition ?? '—',
      testData: md?.testData ?? '—',
      expected: md?.expected ?? '—',
      actual,
      screenshot,
      stepShots,
      dataFile: null,
      steps,
      retries: result.retry,
      retryHistory: [],
      history: [],
      bug: status === 'pass' ? null : this.buildBug(test, result),
      warning: null,
      regression: null,
      source: 'last-run',
    };

    this.cases.push(caseData);
  }

  async onEnd(result: FullResult): Promise<void> {
    try {
      this.mergeHistory();

      const ts = this.formatTimestamp(new Date());
      const fileName = `${projectConfig.project.name}测试报告${ts}.html`;
      const outPath = path.resolve(this.outDir, fileName);

      fs.mkdirSync(this.outDir, { recursive: true });

      const html = renderHtml({
        projectName: projectConfig.project.name,
        generatedAt: this.formatHumanTs(new Date()),
        cases: this.cases,
        overallStatus: result.status,
      });

      fs.writeFileSync(outPath, html, 'utf-8');
      this.persistHistory();

      console.log(`\n[report-generator] ✅ 报告已生成: ${outPath}`);
      console.log(`[report-generator]   用例数: ${this.cases.length}`);
    } catch (e) {
      console.error(`[report-generator] ❌ 报告生成失败: ${(e as Error).stack}`);
    }
  }

  // ─── helpers ──────────────────────────────────────────────────────

  private extractTcId(title: string): string | null {
    const m = title.match(/^(TC[_-][A-Z0-9_]+)/);
    return m ? m[1] : null;
  }

  private mapStatus(s: TestResult['status']): CaseData['status'] {
    if (s === 'passed') return 'pass';
    if (s === 'skipped') return 'block';
    return 'fail';
  }

  private buildSteps(result: TestResult): StepData[] {
    const top = result.steps.filter(s => s.category === 'test.step');
    if (top.length === 0) {
      return [
        {
          status: result.status === 'passed' ? 'pass' : 'fail',
          desc: '执行用例',
          time: this.formatDuration(result.duration),
          attach: result.status !== 'passed',
        },
      ];
    }
    return top.map<StepData>((s: TestStep) => ({
      status: s.error ? 'fail' : 'pass',
      desc: s.title,
      time: this.formatDuration(s.duration),
      attach: !!s.error,
    }));
  }

  private resolveScreenshot(tcId: string): string | null {
    const p = path.resolve(this.screenshotDir, `${tcId}.png`);
    return fs.existsSync(p) ? `../screenshots/${tcId}.png` : null;
  }

  /**
   * 扫 docs/screenshots/.steps/<TC_ID>{,__retry*}/ 下所有步骤帧,按文件名排序返回相对路径数组。
   * 仅失败用例会保留(setupCommonAfterEach 通过即清),没有则返回 null。
   */
  private resolveStepShots(tcId: string): string[] | null {
    const stepsBase = path.resolve(this.screenshotDir, '.steps');
    if (!fs.existsSync(stepsBase)) return null;
    const dirs = fs
      .readdirSync(stepsBase)
      .filter((d) => d === tcId || d.startsWith(`${tcId}__retry`))
      .sort();
    const shots: string[] = [];
    for (const d of dirs) {
      const sub = path.join(stepsBase, d);
      if (!fs.statSync(sub).isDirectory()) continue;
      const files = fs
        .readdirSync(sub)
        .filter((f) => /\.(png|jpe?g)$/i.test(f))
        .sort();
      for (const f of files) {
        shots.push(`../screenshots/.steps/${d}/${f}`);
      }
    }
    return shots.length ? shots : null;
  }

  private extractFailureReason(result: TestResult): string {
    if (result.error?.message) {
      return result.error.message.split('\n').slice(0, 3).join('\n');
    }
    if (result.status === 'skipped') return '用例被跳过';
    return '执行失败（无详细错误信息）';
  }

  private extractModuleFromTest(test: TestCase): string {
    const file = path.basename(test.location.file, '.spec.ts');
    return file;
  }

  private buildBug(test: TestCase, result: TestResult): { title: string; body: string } {
    const stack = result.error?.stack ?? result.error?.message ?? '';
    return {
      title: `${this.extractTcId(test.title) ?? test.title} 失败`,
      body: stack.split('\n').slice(0, 10).join('\n') || '无堆栈信息',
    };
  }

  // 兼容两种 history.json 格式：
  //   旧：{ TC_X: [{ run, date, status, time }] }
  //   新：{ TC_X: { history: [{ run, date, status, time }] } }（test-runner-api 使用）
  private readHistoryArray(raw: unknown): CaseData['history'] {
    if (Array.isArray(raw)) return raw as CaseData['history'];
    if (raw && typeof raw === 'object' && Array.isArray((raw as { history?: unknown }).history)) {
      return ((raw as { history: CaseData['history'] }).history).map((h) => ({
        run: typeof h.run === 'number' ? `第${h.run}次` : String(h.run),
        date: h.date,
        status: h.status,
        time: h.time,
      }));
    }
    return [];
  }

  private mergeHistory(): void {
    if (!fs.existsSync(this.historyFile)) return;
    try {
      const prev = JSON.parse(fs.readFileSync(this.historyFile, 'utf-8')) as Record<string, unknown>;
      for (const c of this.cases) {
        c.history = this.readHistoryArray(prev[c.id]);
      }
    } catch {
      // 历史文件损坏时忽略，避免阻塞报告生成
    }
  }

  private persistHistory(): void {
    // 写回统一用新格式 { TC_X: { history: [...] } }
    let prev: Record<string, unknown> = {};
    if (fs.existsSync(this.historyFile)) {
      try {
        prev = JSON.parse(fs.readFileSync(this.historyFile, 'utf-8')) as Record<string, unknown>;
      } catch {
        /* ignore */
      }
    }
    const now = this.formatHumanTs(new Date());
    for (const c of this.cases) {
      const existing = this.readHistoryArray(prev[c.id]);
      const nextRun = `第${existing.length + 1}次`;
      const merged = [
        ...existing,
        { run: nextRun, date: now, status: c.status, time: c.time },
      ].slice(-10);
      prev[c.id] = { history: merged };
    }
    fs.writeFileSync(this.historyFile, JSON.stringify(prev, null, 2), 'utf-8');
  }

  private formatDuration(ms: number): string {
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  }

  private formatTimestamp(d: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}${p(d.getHours())}${p(d.getMinutes())}`;
  }

  private formatHumanTs(d: Date): string {
    const p = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
  }
}
