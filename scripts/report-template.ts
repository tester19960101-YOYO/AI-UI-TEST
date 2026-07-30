/**
 * 自动化测试报告 HTML 模板（三栏布局，单文件，无外部依赖）
 *
 * 布局：
 *   顶部 Header：项目名 · 自动化测试报告 | 执行日期 环境 版本 状态胶囊
 *   左侧边栏 (260px)：总览过滤 + 类型过滤 + SVG 圆环统计
 *   中间用例列表 (480px)：按模块分组（默认折叠），点击展开并选中
 *   右侧详情 (flex:1)：用例标题 + 三个 Tab（总览/历史/重试次数）
 *
 * 规范来源：CLAUDE.md「测试报告格式规范」。
 * 所有统计数字由 JS 动态计算，HTML 中不硬编码。
 */

import type { CaseData } from './report-generator';

export interface RenderOptions {
  projectName: string;
  generatedAt: string;
  cases: CaseData[];
  overallStatus: string;
  env?: string;
  version?: string;
  executedAt?: string;
}

export function renderHtml(opts: RenderOptions): string {
  const {
    projectName,
    generatedAt,
    cases,
    overallStatus,
    env = '',
    version = 'v1.0',
    executedAt,
  } = opts;

  const casesJson = serializeCases(cases);
  const displayDate = executedAt ?? generatedAt;
  const statusChipClass =
    overallStatus === 'passed' || overallStatus === 'pass' ? 'chip-pass' : 'chip-fail';
  const statusChipText =
    overallStatus === 'passed' || overallStatus === 'pass' ? '全部通过' : '存在失败';

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8">
<title>${escapeHtml(projectName)} · 自动化测试报告 (${escapeHtml(generatedAt)})</title>
<style>
${CSS}
</style>
</head>
<body>
<header class="top-header">
  <div class="top-left">
    <span class="proj-name" id="headerTitle">${escapeHtml(projectName)}</span>
    <span class="divider">·</span>
    <span class="report-name">自动化测试报告</span>
  </div>
  <div class="top-right">
    <span class="meta-item">执行日期：<b>${escapeHtml(displayDate)}</b></span>
    <span class="meta-item">环境：<b>${escapeHtml(env)}</b></span>
    <span class="meta-item">版本：<b>${escapeHtml(version)}</b></span>
    <span class="status-chip ${statusChipClass}">${statusChipText}</span>
  </div>
</header>

<div class="layout">
  <aside class="sidebar">
    <section class="side-section">
      <div class="side-title">总览</div>
      <ul class="side-list" id="overviewList">
        <li data-filter="status:all" class="active"><span class="side-label"><span class="dot dot-all"></span>全部</span><span class="num" id="c-all">0</span></li>
        <li data-filter="status:pass"><span class="side-label"><span class="dot dot-pass"></span>通过</span><span class="num" id="c-pass">0</span></li>
        <li data-filter="status:fail"><span class="side-label"><span class="dot dot-fail"></span>失败</span><span class="num" id="c-fail">0</span></li>
        <li data-filter="status:block"><span class="side-label"><span class="dot dot-block"></span>阻塞</span><span class="num" id="c-block">0</span></li>
      </ul>
    </section>

    <section class="side-section">
      <div class="side-title">用例类型</div>
      <ul class="side-list" id="typeList">
        <li data-filter="type:功能"><span class="side-label">功能</span><span class="num" id="c-t-功能">0</span></li>
        <li data-filter="type:边界"><span class="side-label">边界</span><span class="num" id="c-t-边界">0</span></li>
        <li data-filter="type:异常"><span class="side-label">异常</span><span class="num" id="c-t-异常">0</span></li>
        <li data-filter="type:权限"><span class="side-label">权限</span><span class="num" id="c-t-权限">0</span></li>
      </ul>
    </section>

    <section class="side-section">
      <div class="side-title">本次变化</div>
      <ul class="side-list" id="regList">
        <li data-filter="regression:newFail"><span class="side-label"><span class="reg-badge reg-newFail">🔴</span>新失败</span><span class="num" id="c-r-newFail">0</span></li>
        <li data-filter="regression:newPass"><span class="side-label"><span class="reg-badge reg-newPass">🟢</span>新修复</span><span class="num" id="c-r-newPass">0</span></li>
        <li data-filter="regression:stableFail"><span class="side-label"><span class="reg-badge reg-stableFail">⚠️</span>稳定失败</span><span class="num" id="c-r-stableFail">0</span></li>
        <li data-filter="regression:flaky"><span class="side-label"><span class="reg-badge reg-flaky">⚡</span>Flaky</span><span class="num" id="c-r-flaky">0</span></li>
      </ul>
    </section>

    <section class="side-section">
      <div class="side-title">执行统计</div>
      <div class="donut-wrap">
        <svg viewBox="0 0 120 120" class="donut">
          <circle cx="60" cy="60" r="52" class="donut-bg"></circle>
          <circle cx="60" cy="60" r="52" class="donut-seg seg-pass" id="segPass"
                  stroke-dasharray="0 326.7" stroke-dashoffset="0"></circle>
          <circle cx="60" cy="60" r="52" class="donut-seg seg-fail" id="segFail"
                  stroke-dasharray="0 326.7" stroke-dashoffset="0"></circle>
          <circle cx="60" cy="60" r="52" class="donut-seg seg-block" id="segBlock"
                  stroke-dasharray="0 326.7" stroke-dashoffset="0"></circle>
          <text x="60" y="58" text-anchor="middle" class="donut-total" id="donutTotal">0</text>
          <text x="60" y="74" text-anchor="middle" class="donut-label">总用例</text>
        </svg>
        <div class="donut-tooltip" id="donutTip"></div>
      </div>
      <ul class="legend">
        <li><span class="side-label"><span class="dot dot-pass"></span>通过</span><span class="legend-num" id="lg-pass">0 (0%)</span></li>
        <li><span class="side-label"><span class="dot dot-fail"></span>失败</span><span class="legend-num" id="lg-fail">0 (0%)</span></li>
        <li><span class="side-label"><span class="dot dot-block"></span>阻塞</span><span class="legend-num" id="lg-block">0 (0%)</span></li>
      </ul>
    </section>
  </aside>

  <main class="case-list">
    <div class="type-filter-bar hidden" id="typeFilterBar">
      <button data-sub="all" class="active">全部 <span id="sb-all">0</span></button>
      <button data-sub="pass">通过 <span id="sb-pass">0</span></button>
      <button data-sub="fail">失败 <span id="sb-fail">0</span></button>
      <button data-sub="block">阻塞 <span id="sb-block">0</span></button>
    </div>
    <div id="moduleGroups"></div>
  </main>

  <section class="detail" id="detail">
    <div class="detail-empty">请在左侧选择用例查看详情</div>
  </section>
</div>

<script>
const cases = ${casesJson};
${CLIENT_JS}
</script>
</body>
</html>`;
}

function serializeCases(cases: CaseData[]): string {
  const lines = cases.map((c) => {
    return [
      '  {',
      `    id: \`${tick(c.id)}\`,`,
      `    module: \`${tick(c.module)}\`,`,
      `    title: \`${tick(c.title)}\`,`,
      `    status: \`${tick(c.status)}\`,`,
      `    type: \`${tick(c.type)}\`,`,
      `    priority: \`${tick(c.priority)}\`,`,
      `    time: \`${tick(c.time)}\`,`,
      `    precondition: \`${tick(c.precondition)}\`,`,
      `    testData: \`${tick(c.testData)}\`,`,
      `    expected: \`${tick(c.expected)}\`,`,
      `    actual: \`${tick(c.actual)}\`,`,
      `    screenshot: ${c.screenshot ? `\`${tick(c.screenshot)}\`` : 'null'},`,
      `    stepShots: ${c.stepShots && c.stepShots.length ? `[${c.stepShots.map((s) => `\`${tick(s)}\``).join(', ')}]` : 'null'},`,
      `    dataFile: ${c.dataFile ? `\`${tick(c.dataFile)}\`` : 'null'},`,
      `    steps: ${serializeSteps(c.steps)},`,
      `    retries: ${c.retries},`,
      `    retryHistory: ${serializeSteps(c.retryHistory)},`,
      `    history: ${serializeHistory(c.history)},`,
      `    bug: ${c.bug ? `{ title: \`${tick(c.bug.title)}\`, body: \`${tick(c.bug.body)}\` }` : 'null'},`,
      `    warning: ${c.warning ? `{ title: \`${tick(c.warning.title)}\`, body: \`${tick(c.warning.body)}\` }` : 'null'},`,
      `    regression: ${c.regression ? `\`${tick(c.regression)}\`` : 'null'},`,
      `    source: \`${tick(c.source)}\``,
      '  }',
    ].join('\n');
  });
  return `[\n${lines.join(',\n')}\n]`;
}

function serializeSteps(steps: CaseData['steps']): string {
  if (!steps || steps.length === 0) return '[]';
  const items = steps.map((s) => {
    const note = s.note
      ? `, note: { type: \`${tick(s.note.type)}\`, text: \`${tick(s.note.text)}\` }`
      : '';
    return `    { status: \`${tick(s.status)}\`, desc: \`${tick(s.desc)}\`, time: \`${tick(s.time)}\`, attach: ${s.attach ? 'true' : 'false'}${note} }`;
  });
  return `[\n${items.join(',\n')}\n    ]`;
}

function serializeHistory(history: CaseData['history']): string {
  if (!history || history.length === 0) return '[]';
  const items = history.map(
    (h) =>
      `    { run: \`${tick(h.run)}\`, date: \`${tick(h.date)}\`, status: \`${tick(h.status)}\`, time: \`${tick(h.time)}\` }`,
  );
  return `[\n${items.join(',\n')}\n    ]`;
}

function tick(s: string): string {
  return String(s ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/`/g, '\\`')
    .replace(/\$\{/g, '\\${')
    .replace(/<\/script>/gi, '<\\/script>');
}

function escapeHtml(s: string): string {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// ───────────────────────── CSS ─────────────────────────
const CSS = `
* { box-sizing: border-box; }
body { margin: 0; font-family: "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif; font-size: 15px; color: #111827; background: #f5f6fa; }
.top-header { display: flex; align-items: center; justify-content: space-between; background: #fff; border-bottom: 1px solid #e5e7eb; padding: 14px 24px; }
.top-left { display: flex; align-items: center; gap: 10px; }
.proj-name { font-size: 17px; font-weight: 700; color: #111827; }
.divider { color: #9ca3af; }
.report-name { color: #6b7280; font-size: 15px; }
.top-right { display: flex; align-items: center; gap: 18px; color: #6b7280; font-size: 13px; }
.meta-item b { color: #374151; font-weight: 600; margin-left: 4px; }
.status-chip { padding: 4px 12px; border-radius: 999px; font-size: 13px; font-weight: 600; }
.chip-pass { background: #dcfce7; color: #16a34a; }
.chip-fail { background: #fee2e2; color: #dc2626; }

.layout { display: flex; height: calc(100vh - 55px); }
.sidebar { width: 260px; min-width: 260px; background: #fff; border-right: 1px solid #e5e7eb; overflow-y: auto; padding: 16px 0; }
.side-section { padding: 14px 20px; border-bottom: 1px solid #f3f4f6; }
.side-section:last-child { border-bottom: none; }
.side-title { font-size: 13px; font-weight: 700; color: #6b7280; margin-bottom: 10px; letter-spacing: 0.5px; }
.side-list { list-style: none; margin: 0; padding: 0; }
.side-list li { display: flex; align-items: center; justify-content: space-between; padding: 8px 10px; border-radius: 6px; cursor: pointer; color: #374151; font-size: 14px; transition: background 0.1s; }
.side-list li:hover { background: #f9fafb; }
.side-list li.active { background: #eff6ff; color: #2563eb; font-weight: 600; }
.side-list .num { color: #9ca3af; font-size: 13px; font-family: "SF Mono", "Consolas", monospace; }
.side-list li.active .num { color: #2563eb; }
.side-label { display: inline-flex; align-items: center; }
.reg-badge { display: inline-block; width: 18px; text-align: center; margin-right: 6px; font-size: 13px; }
.dot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 8px; vertical-align: middle; }
.dot-all { background: #9ca3af; }
.dot-pass { background: #16a34a; }
.dot-fail { background: #dc2626; }
.dot-block { background: #d97706; }

.donut-wrap { display: flex; justify-content: center; position: relative; margin: 8px 0 12px; }
.donut { width: 140px; height: 140px; }
.donut-bg { fill: none; stroke: #f3f4f6; stroke-width: 12; }
.donut-seg { fill: none; stroke-width: 12; transform: rotate(-90deg); transform-origin: 60px 60px; transition: stroke-dasharray 0.4s ease; cursor: pointer; }
.seg-pass { stroke: #16a34a; }
.seg-fail { stroke: #dc2626; }
.seg-block { stroke: #d97706; }
.donut-total { font-size: 22px; font-weight: 700; fill: #111827; }
.donut-label { font-size: 11px; fill: #9ca3af; }
.donut-tooltip { position: absolute; background: #111827; color: #fff; font-size: 12px; padding: 6px 10px; border-radius: 6px; pointer-events: none; display: none; white-space: nowrap; z-index: 10; }
.legend { list-style: none; padding: 0; margin: 10px 0 0; font-size: 13px; }
.legend li { display: flex; justify-content: space-between; align-items: center; padding: 4px 8px; color: #374151; }
.legend-num { color: #6b7280; font-size: 12px; font-family: "SF Mono", "Consolas", monospace; }

.case-list { width: 480px; min-width: 480px; background: #f9fafb; overflow-y: auto; }
.type-filter-bar { display: flex; gap: 6px; padding: 12px 16px; background: #fff; border-bottom: 1px solid #e5e7eb; position: sticky; top: 0; z-index: 5; }
.type-filter-bar.hidden { display: none; }
.type-filter-bar button { padding: 6px 14px; border: 1px solid #e5e7eb; background: #fff; border-radius: 6px; cursor: pointer; font-size: 13px; color: #374151; font-family: inherit; }
.type-filter-bar button span { font-family: "SF Mono", "Consolas", monospace; color: #9ca3af; margin-left: 4px; }
.type-filter-bar button.active { background: #eff6ff; border-color: #2563eb; color: #2563eb; }
.type-filter-bar button.active span { color: #2563eb; }

.module { margin: 12px 16px; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; overflow: hidden; }
.module-header { display: flex; align-items: center; justify-content: space-between; padding: 12px 16px; cursor: pointer; user-select: none; }
.module-header:hover { background: #f9fafb; }
.module-title { display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 700; color: #374151; }
.fold-arrow { display: inline-block; width: 0; height: 0; border-left: 5px solid #9ca3af; border-top: 4px solid transparent; border-bottom: 4px solid transparent; transition: transform 0.15s; }
.module.expanded .fold-arrow { transform: rotate(90deg); }
.module-stats { display: flex; gap: 8px; font-size: 12px; }
.mod-pill { padding: 2px 8px; border-radius: 10px; font-family: "SF Mono", "Consolas", monospace; }
.mod-pass { background: #dcfce7; color: #16a34a; }
.mod-fail { background: #fee2e2; color: #dc2626; }
.mod-block { background: #fef3c7; color: #d97706; }
.mod-total { background: #f3f4f6; color: #6b7280; }

.module-cases { border-top: 1px solid #f3f4f6; display: none; }
.module.expanded .module-cases { display: block; }
.case-row { display: flex; align-items: center; padding: 10px 16px; border-bottom: 1px solid #f3f4f6; cursor: pointer; gap: 10px; }
.case-row:last-child { border-bottom: none; }
.case-row:hover { background: #f9fafb; }
.case-row.active { background: #eff6ff; border-left: 3px solid #2563eb; padding-left: 13px; }
.case-row.hidden { display: none; }
.case-status-dot { flex-shrink: 0; width: 8px; height: 8px; border-radius: 50%; }
.case-info { flex: 1; min-width: 0; }
.case-id-row { display: flex; align-items: center; gap: 6px; margin-bottom: 2px; }
.case-id { font-size: 12px; color: #6b7280; font-family: "SF Mono", "Consolas", monospace; }
.case-priority { font-size: 11px; padding: 1px 6px; border-radius: 4px; font-weight: 600; font-family: "SF Mono", "Consolas", monospace; }
.case-priority.p-P0 { background: #fee2e2; color: #dc2626; }
.case-priority.p-P1 { background: #fef3c7; color: #d97706; }
.case-priority.p-P2 { background: #f3f4f6; color: #6b7280; }
.reg-chip { font-size: 10px; padding: 1px 4px; border-radius: 4px; font-weight: 600; }
.reg-chip.reg-newFail { background: #fee2e2; color: #dc2626; }
.reg-chip.reg-newPass { background: #dcfce7; color: #16a34a; }
.reg-chip.reg-stableFail { background: #fef3c7; color: #d97706; }
.reg-chip.reg-flaky { background: #ede9fe; color: #7c3aed; }
.case-title { font-size: 14px; color: #374151; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.case-row.active .case-id, .case-row.active .case-title { color: #2563eb; }
.case-right { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; flex-shrink: 0; }
.case-time { font-size: 12px; color: #9ca3af; font-family: "SF Mono", "Consolas", monospace; }
.case-type { font-size: 11px; padding: 2px 6px; border-radius: 4px; background: #f3f4f6; color: #6b7280; }
.case-type.t-功能 { background: #dbeafe; color: #2563eb; }
.case-type.t-边界 { background: #ede9fe; color: #7c3aed; }
.case-type.t-异常 { background: #fee2e2; color: #dc2626; }
.case-type.t-权限 { background: #fef3c7; color: #d97706; }

.detail { flex: 1; background: #fff; overflow-y: auto; padding: 24px 28px; }
.detail-empty { color: #9ca3af; text-align: center; margin-top: 120px; }
.detail-header { display: flex; justify-content: space-between; align-items: flex-start; padding-bottom: 16px; border-bottom: 1px solid #f3f4f6; margin-bottom: 16px; }
.detail-title { font-size: 20px; font-weight: 700; color: #111827; margin: 0 0 6px; }
.detail-subtitle { color: #6b7280; font-size: 13px; }
.detail-subtitle .sep { margin: 0 8px; color: #d1d5db; }
.detail-status-chip { padding: 4px 14px; border-radius: 999px; font-weight: 600; font-size: 13px; }
.src-chip { background: #fef3c7; color: #92400e; padding: 2px 8px; border-radius: 4px; font-size: 12px; font-weight: 600; }
.src-chip-history { background: #e0f2fe; color: #075985; }

.tabs { display: flex; border-bottom: 1px solid #e5e7eb; margin-bottom: 18px; }
.tab { padding: 10px 18px; cursor: pointer; color: #6b7280; font-size: 14px; border-bottom: 2px solid transparent; margin-bottom: -1px; }
.tab.active { color: #2563eb; border-bottom-color: #2563eb; font-weight: 600; }
.tab-panel { display: none; }
.tab-panel.active { display: block; }

.meta-cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 18px; }
.meta-card { background: #f9fafb; border: 1px solid #f3f4f6; border-radius: 8px; padding: 12px 16px; }
.meta-card-label { font-size: 12px; color: #9ca3af; margin-bottom: 4px; }
.meta-card-value { font-size: 16px; font-weight: 700; color: #111827; }
.meta-card-value.s-pass { color: #16a34a; }
.meta-card-value.s-fail { color: #dc2626; }
.meta-card-value.s-block { color: #d97706; }

.info-block { margin-bottom: 14px; }
.info-label { font-size: 13px; color: #6b7280; font-weight: 600; margin-bottom: 6px; }
.info-value { font-size: 14px; color: #374151; background: #f9fafb; border: 1px solid #f3f4f6; border-radius: 6px; padding: 10px 14px; line-height: 1.6; }
.info-value.s-pass { background: #f0fdf4; border-color: #dcfce7; color: #166534; }
.info-value.s-fail { background: #fef2f2; border-color: #fee2e2; color: #991b1b; }
.info-value.s-block { background: #fffbeb; border-color: #fef3c7; color: #92400e; }

.attach-link { display: inline-flex; align-items: center; gap: 4px; color: #2563eb; text-decoration: none; font-size: 13px; margin-top: 6px; }
.attach-link:hover { text-decoration: underline; }
.attach-link.disabled { color: #9ca3af; cursor: not-allowed; pointer-events: none; }

.step-title { font-size: 15px; font-weight: 700; color: #374151; margin: 20px 0 12px; }
.step-list { list-style: none; padding: 0; margin: 0; }
.step-item { display: flex; padding: 10px 0; border-bottom: 1px dashed #f3f4f6; gap: 12px; }
.step-item:last-child { border-bottom: none; }
.step-num { flex-shrink: 0; width: 24px; height: 24px; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 600; }
.step-num.s-pass { background: #dcfce7; color: #16a34a; }
.step-num.s-fail { background: #fee2e2; color: #dc2626; }
.step-num.s-skip { background: #f3f4f6; color: #9ca3af; }
.step-num.s-warn { background: #fef3c7; color: #d97706; }
.step-body { flex: 1; }
.step-desc { font-size: 14px; color: #374151; }
.step-time { font-size: 12px; color: #9ca3af; font-family: "SF Mono", "Consolas", monospace; margin-top: 2px; }
.step-note { margin-top: 6px; padding: 6px 10px; border-radius: 4px; font-size: 12px; }
.step-note.info { background: #eff6ff; color: #2563eb; }
.step-note.warn { background: #fef3c7; color: #d97706; }
.step-note.fail { background: #fee2e2; color: #dc2626; }
.step-shot { margin-top: 8px; }

.bug-block, .warn-block { margin-top: 16px; border-radius: 8px; padding: 12px 16px; }
.bug-block { background: #fef2f2; border-left: 3px solid #dc2626; }
.warn-block { background: #fffbeb; border-left: 3px solid #d97706; }
.block-title { font-size: 14px; font-weight: 700; margin-bottom: 6px; }
.bug-block .block-title { color: #991b1b; }
.warn-block .block-title { color: #92400e; }
.block-body { font-size: 13px; color: #374151; white-space: pre-wrap; font-family: "SF Mono", "Consolas", monospace; }

.hist-table { width: 100%; border-collapse: collapse; font-size: 14px; }
.hist-table th, .hist-table td { padding: 10px 14px; text-align: left; border-bottom: 1px solid #f3f4f6; }
.hist-table th { background: #f9fafb; color: #6b7280; font-weight: 600; font-size: 13px; }
.hist-empty { color: #9ca3af; text-align: center; padding: 40px 0; }
`;

// ───────────────────── 浏览器端脚本 ─────────────────────
const CLIENT_JS = `
let currentFilter = { kind: 'status', value: 'all' };
let subFilter = 'all';
let activeCaseId = null;
let activeTab = 'overview';

function isFail(s) { return s === 'fail' || s === 'partial'; }

function regLabel(r) {
  return { newFail: '新失败', newPass: '新修复', stableFail: '稳定失败', flaky: 'Flaky' }[r] || '';
}
function regIcon(r) {
  return { newFail: '🔴', newPass: '🟢', stableFail: '⚠️', flaky: '⚡' }[r] || '';
}

function initStats() {
  const total = cases.length;
  const pass = cases.filter(c => c.status === 'pass').length;
  const fail = cases.filter(c => isFail(c.status)).length;
  const block = cases.filter(c => c.status === 'block').length;

  document.getElementById('c-all').textContent = total;
  document.getElementById('c-pass').textContent = pass;
  document.getElementById('c-fail').textContent = fail;
  document.getElementById('c-block').textContent = block;

  ['功能', '边界', '异常', '权限'].forEach(t => {
    const n = cases.filter(c => c.type === t).length;
    document.getElementById('c-t-' + t).textContent = n;
  });

  ['newFail', 'newPass', 'stableFail', 'flaky'].forEach(r => {
    const n = cases.filter(c => c.regression === r).length;
    document.getElementById('c-r-' + r).textContent = n;
  });

  document.getElementById('donutTotal').textContent = total;

  const circ = 2 * Math.PI * 52;
  const passLen = total ? (pass / total) * circ : 0;
  const failLen = total ? (fail / total) * circ : 0;
  const blockLen = total ? (block / total) * circ : 0;

  const segPass = document.getElementById('segPass');
  const segFail = document.getElementById('segFail');
  const segBlock = document.getElementById('segBlock');

  segPass.setAttribute('stroke-dasharray', passLen + ' ' + circ);
  segPass.setAttribute('stroke-dashoffset', 0);

  segFail.setAttribute('stroke-dasharray', failLen + ' ' + circ);
  segFail.setAttribute('stroke-dashoffset', -passLen);

  segBlock.setAttribute('stroke-dasharray', blockLen + ' ' + circ);
  segBlock.setAttribute('stroke-dashoffset', -(passLen + failLen));

  const pct = (n) => total ? Math.round((n / total) * 1000) / 10 : 0;
  document.getElementById('lg-pass').textContent = pass + ' (' + pct(pass) + '%)';
  document.getElementById('lg-fail').textContent = fail + ' (' + pct(fail) + '%)';
  document.getElementById('lg-block').textContent = block + ' (' + pct(block) + '%)';

  const tip = document.getElementById('donutTip');
  const showTip = (e, label, n) => {
    tip.textContent = label + '：' + n + ' 条 (' + pct(n) + '%)';
    tip.style.display = 'block';
    const rect = e.currentTarget.ownerSVGElement.getBoundingClientRect();
    tip.style.left = (e.clientX - rect.left + 10) + 'px';
    tip.style.top = (e.clientY - rect.top + 10) + 'px';
  };
  const hideTip = () => { tip.style.display = 'none'; };
  segPass.addEventListener('mousemove', (e) => showTip(e, '通过', pass));
  segFail.addEventListener('mousemove', (e) => showTip(e, '失败', fail));
  segBlock.addEventListener('mousemove', (e) => showTip(e, '阻塞', block));
  [segPass, segFail, segBlock].forEach(s => s.addEventListener('mouseleave', hideTip));
}

function renderList() {
  const byModule = {};
  cases.forEach(c => {
    (byModule[c.module] = byModule[c.module] || []).push(c);
  });

  const container = document.getElementById('moduleGroups');
  container.innerHTML = '';
  Object.keys(byModule).forEach(moduleName => {
    const list = byModule[moduleName];
    const pass = list.filter(c => c.status === 'pass').length;
    const fail = list.filter(c => isFail(c.status)).length;
    const block = list.filter(c => c.status === 'block').length;

    const module = document.createElement('div');
    module.className = 'module';
    module.innerHTML = \`
      <div class="module-header">
        <div class="module-title"><span class="fold-arrow"></span>\${moduleName}</div>
        <div class="module-stats">
          <span class="mod-pill mod-pass">\${pass}通过</span>
          \${fail ? '<span class="mod-pill mod-fail">' + fail + '失败</span>' : ''}
          \${block ? '<span class="mod-pill mod-block">' + block + '阻塞</span>' : ''}
          <span class="mod-pill mod-total">\${list.length}条</span>
        </div>
      </div>
      <div class="module-cases">
        \${list.map(c => \`
          <div class="case-row" data-id="\${c.id}" data-status="\${c.status}" data-type="\${c.type}" data-regression="\${c.regression || ''}">
            <span class="case-status-dot dot-\${isFail(c.status) ? 'fail' : c.status}"></span>
            <div class="case-info">
              <div class="case-id-row">
                <span class="case-id">\${c.id}</span>
                <span class="case-priority p-\${c.priority}">\${c.priority}</span>
                \${c.regression ? '<span class="reg-chip reg-' + c.regression + '" title="' + regLabel(c.regression) + '">' + regIcon(c.regression) + '</span>' : ''}
              </div>
              <div class="case-title">\${c.title}</div>
            </div>
            <div class="case-right">
              <span class="case-time">\${c.time}</span>
              <span class="case-type t-\${c.type}">\${c.type}</span>
            </div>
          </div>\`).join('')}
      </div>\`;

    module.querySelector('.module-header').addEventListener('click', () => {
      module.classList.toggle('expanded');
    });
    module.querySelectorAll('.case-row').forEach(row => {
      row.addEventListener('click', () => openCase(row.dataset.id));
    });
    container.appendChild(module);
  });
}

function applyFilter() {
  const rows = document.querySelectorAll('.case-row');
  rows.forEach(r => {
    const status = r.dataset.status;
    const type = r.dataset.type;
    const reg = r.dataset.regression;
    let show = true;
    if (currentFilter.kind === 'status' && currentFilter.value !== 'all') {
      if (currentFilter.value === 'fail') show = isFail(status);
      else show = status === currentFilter.value;
    }
    if (currentFilter.kind === 'type') {
      show = type === currentFilter.value;
      if (show && subFilter !== 'all') {
        if (subFilter === 'fail') show = isFail(status);
        else show = status === subFilter;
      }
    }
    if (currentFilter.kind === 'regression') {
      show = reg === currentFilter.value;
    }
    r.classList.toggle('hidden', !show);
  });
  document.querySelectorAll('.module').forEach(m => {
    const total = m.querySelectorAll('.case-row').length;
    const hidden = m.querySelectorAll('.case-row.hidden').length;
    m.style.display = total === hidden ? 'none' : '';
    if (total !== hidden && !m.classList.contains('expanded')) m.classList.add('expanded');
  });
  updateSubFilterCounts();
}

function updateSubFilterCounts() {
  if (currentFilter.kind !== 'type') return;
  const scope = cases.filter(c => c.type === currentFilter.value);
  document.getElementById('sb-all').textContent = scope.length;
  document.getElementById('sb-pass').textContent = scope.filter(c => c.status === 'pass').length;
  document.getElementById('sb-fail').textContent = scope.filter(c => isFail(c.status)).length;
  document.getElementById('sb-block').textContent = scope.filter(c => c.status === 'block').length;
}

function bindFilters() {
  const clearAllActive = () => document.querySelectorAll('#overviewList li, #typeList li, #regList li').forEach(x => x.classList.remove('active'));
  document.querySelectorAll('#overviewList li').forEach(li => {
    li.addEventListener('click', () => {
      clearAllActive();
      li.classList.add('active');
      const [, v] = li.dataset.filter.split(':');
      currentFilter = { kind: 'status', value: v };
      subFilter = 'all';
      document.getElementById('typeFilterBar').classList.add('hidden');
      applyFilter();
    });
  });
  document.querySelectorAll('#typeList li').forEach(li => {
    li.addEventListener('click', () => {
      clearAllActive();
      li.classList.add('active');
      const [, v] = li.dataset.filter.split(':');
      currentFilter = { kind: 'type', value: v };
      subFilter = 'all';
      const bar = document.getElementById('typeFilterBar');
      bar.classList.remove('hidden');
      bar.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.sub === 'all'));
      applyFilter();
    });
  });
  document.querySelectorAll('#regList li').forEach(li => {
    li.addEventListener('click', () => {
      clearAllActive();
      li.classList.add('active');
      const [, v] = li.dataset.filter.split(':');
      currentFilter = { kind: 'regression', value: v };
      subFilter = 'all';
      document.getElementById('typeFilterBar').classList.add('hidden');
      applyFilter();
    });
  });
  document.querySelectorAll('#typeFilterBar button').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#typeFilterBar button').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      subFilter = btn.dataset.sub;
      applyFilter();
    });
  });
}

function openCase(id) {
  const c = cases.find(x => x.id === id);
  if (!c) return;
  activeCaseId = id;
  document.querySelectorAll('.case-row').forEach(r => r.classList.toggle('active', r.dataset.id === id));

  const statusText = c.status === 'pass' ? '通过' : (isFail(c.status) ? '失败' : '阻塞');
  const statusClass = c.status === 'pass' ? 'chip-pass' : (isFail(c.status) ? 'chip-fail' : 'chip-block');
  const sClass = c.status === 'pass' ? 's-pass' : (isFail(c.status) ? 's-fail' : 's-block');

  const detail = document.getElementById('detail');
  detail.innerHTML = \`
    <div class="detail-header">
      <div>
        <h2 class="detail-title">\${c.title}</h2>
        <div class="detail-subtitle">
          <span>\${c.id}</span><span class="sep">·</span>
          <span>\${c.module}</span><span class="sep">·</span>
          <span>\${c.priority}</span>
          \${c.regression ? '<span class="sep">·</span><span class="reg-chip reg-' + c.regression + '">' + regIcon(c.regression) + ' ' + regLabel(c.regression) + '</span>' : ''}
          \${c.source === 'screenshot-missing-record' ? '<span class="sep">·</span><span class="src-chip">⚠️ 缺少执行记录</span>' : ''}
          \${c.source === 'history-fallback' ? '<span class="sep">·</span><span class="src-chip src-chip-history">📋 沿用上次结果（本轮未重跑）</span>' : ''}
        </div>
      </div>
      <span class="detail-status-chip \${statusClass}">\${statusText}</span>
    </div>
    <div class="tabs">
      <div class="tab \${activeTab === 'overview' ? 'active' : ''}" data-tab="overview">总览</div>
      <div class="tab \${activeTab === 'history' ? 'active' : ''}" data-tab="history">历史</div>
      <div class="tab \${activeTab === 'retry' ? 'active' : ''}" data-tab="retry">重试次数</div>
    </div>
    <div class="tab-panel \${activeTab === 'overview' ? 'active' : ''}" id="panel-overview">
      \${renderOverview(c, sClass, statusText)}
    </div>
    <div class="tab-panel \${activeTab === 'history' ? 'active' : ''}" id="panel-history">
      \${renderHistory(c)}
    </div>
    <div class="tab-panel \${activeTab === 'retry' ? 'active' : ''}" id="panel-retry">
      \${renderRetry(c)}
    </div>
  \`;
  detail.querySelectorAll('.tab').forEach(t => {
    t.addEventListener('click', () => {
      activeTab = t.dataset.tab;
      detail.querySelectorAll('.tab').forEach(x => x.classList.toggle('active', x === t));
      detail.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + activeTab));
    });
  });
}

function renderOverview(c, sClass, statusText) {
  const shotHtml = c.screenshot
    ? '<a class="attach-link" href="' + c.screenshot + '" target="_blank">📷 查看截图</a>'
    : '<span class="attach-link disabled">📷 截图已清除（需重新执行测试）</span>';
  const dataFileHtml = c.dataFile
    ? '<a class="attach-link" href="' + c.dataFile + '" target="_blank" download>📎 ' + c.dataFile.split('/').pop() + '</a>'
    : '';
  const stepShotsHtml = c.stepShots && c.stepShots.length
    ? '<div class="step-shots-block" style="margin-top: 12px; padding: 12px; background: #fff7ed; border: 1px solid #fed7aa; border-radius: 6px;">'
      + '<div style="font-weight: 600; color: #c2410c; margin-bottom: 8px;">📑 步骤帧（失败现场，共 ' + c.stepShots.length + ' 张，按序记录用例从开始到失败的关键节点）</div>'
      + '<ul style="margin: 0; padding-left: 18px;">'
      + c.stepShots.map(function(s) {
          var name = s.split('/').pop().replace(/\.png$/, '');
          return '<li style="margin: 4px 0;"><a class="attach-link" href="' + s + '" target="_blank">📷 ' + name + '</a></li>';
        }).join('')
      + '</ul></div>'
    : '';

  const stepsHtml = (c.steps || []).map((s, i) => {
    const noteHtml = s.note ? '<div class="step-note ' + s.note.type + '">' + s.note.text + '</div>' : '';
    const shot = s.attach && c.screenshot
      ? '<div class="step-shot"><a class="attach-link" href="' + c.screenshot + '" target="_blank">📷 查看截图</a></div>'
      : '';
    return \`
      <li class="step-item">
        <span class="step-num s-\${s.status}">\${i + 1}</span>
        <div class="step-body">
          <div class="step-desc">\${s.desc}</div>
          <div class="step-time">\${s.time}</div>
          \${noteHtml}
          \${shot}
        </div>
      </li>\`;
  }).join('');

  const bugHtml = c.bug
    ? '<div class="bug-block"><div class="block-title">🐞 ' + c.bug.title + '</div><div class="block-body">' + c.bug.body + '</div></div>'
    : '';
  const warnHtml = c.warning
    ? '<div class="warn-block"><div class="block-title">⚠️ ' + c.warning.title + '</div><div class="block-body">' + c.warning.body + '</div></div>'
    : '';

  return \`
    <div class="meta-cards">
      <div class="meta-card"><div class="meta-card-label">执行结果</div><div class="meta-card-value \${sClass}">\${statusText}</div></div>
      <div class="meta-card"><div class="meta-card-label">执行耗时</div><div class="meta-card-value">\${c.time}</div></div>
      <div class="meta-card"><div class="meta-card-label">优先级</div><div class="meta-card-value">\${c.priority}</div></div>
    </div>
    <div class="info-block"><div class="info-label">前置条件</div><div class="info-value">\${c.precondition}</div></div>
    <div class="info-block">
      <div class="info-label">测试数据</div>
      <div class="info-value">\${c.testData}</div>
      \${dataFileHtml}
    </div>
    <div class="info-block"><div class="info-label">预期结果</div><div class="info-value">\${c.expected}</div></div>
    <div class="step-title">执行步骤</div>
    <ul class="step-list">\${stepsHtml}</ul>
    <div class="info-block" style="margin-top: 18px;">
      <div class="info-label">实际结果</div>
      <div class="info-value \${sClass}">\${c.actual}</div>
    </div>
    \${bugHtml}
    \${warnHtml}
    <div style="margin-top: 16px;">\${shotHtml}</div>
    \${stepShotsHtml}
  \`;
}

function renderHistory(c) {
  if (!c.history || c.history.length === 0) {
    return '<div class="hist-empty">暂无历史执行记录</div>';
  }
  const rows = c.history.map(h => {
    const st = h.status === 'pass' ? '通过' : (isFail(h.status) ? '失败' : '阻塞');
    return '<tr><td>' + h.run + '</td><td>' + h.date + '</td><td>' + st + '</td><td>' + h.time + '</td></tr>';
  }).join('');
  return '<table class="hist-table"><thead><tr><th>运行批次</th><th>执行时间</th><th>结果</th><th>耗时</th></tr></thead><tbody>' + rows + '</tbody></table>';
}

function renderRetry(c) {
  if (!c.retries || c.retries === 0) {
    return '<div class="hist-empty">本次执行未发生重试</div>';
  }
  const steps = (c.retryHistory || []).map((s, i) => \`
    <li class="step-item">
      <span class="step-num s-\${s.status}">\${i + 1}</span>
      <div class="step-body"><div class="step-desc">\${s.desc}</div><div class="step-time">\${s.time}</div></div>
    </li>\`).join('');
  return '<div class="info-block"><div class="info-label">重试摘要</div><div class="info-value">共重试 ' + c.retries + ' 次</div></div>'
    + '<div class="step-title">重试过程</div><ul class="step-list">' + steps + '</ul>';
}

initStats();
renderList();
bindFilters();
applyFilter();
if (cases.length) openCase(cases[0].id);
`;
