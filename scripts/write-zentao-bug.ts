/**
 * 禅道 Bug 写入脚本(Playwright + HTTP API + 受限 DB UPDATE 混合架构)
 *
 * 架构:
 *   · Playwright 无头浏览器  → 登录(绕开 md5+rand+CSRF)+ KindEditor 粘贴上传截图
 *   · HTTP REST API           → 查产品/项目/bug 去重、POST 创建 bug
 *   · 受限 DB UPDATE          → 绑定 file 到 bug + 写 bug.steps(API 会 HTML 实体化占位符)
 *
 * 用法:
 *   npx tsx scripts/write-zentao-bug.ts              # 默认 --dry-run
 *   npx tsx scripts/write-zentao-bug.ts --confirm    # 真写入
 *   ZENTAO_BROWSER=headed npx tsx scripts/...        # 显示浏览器窗口(调试)
 *
 * 前置:
 *   · project.config.ts 已配 zentao.url / loginAccount / defaultAssignee
 *   · .env.local 里 ZENTAO_PASSWORD=xxx(复制 .env.local.example 并填入)
 *   · 已跑完一次测试生成 docs/testReport/last-run.json
 *
 * 数据流:
 *   last-run.json 失败用例 → 登录禅道 → 创建 bug → 上传截图 → 更新 steps 内嵌截图
 *
 * 安全保证:
 *   · 默认 dry-run,必须显式 --confirm 才真写
 *   · 密码只从 .env.local 读,不写 config,不进日志
 *   · 去重查询后 SKIP 已存在 Bug,永不改已有 Bug
 *   · emoji/4 字节字符入库前自动过滤(禅道 utf8 不支持)
 *
 * 规范见 tests/CLAUDE.md「八、禅道 Bug 写入规范」。
 */

import * as fs from 'fs';
import * as path from 'path';
import { projectConfig } from '../project.config';
import { parseTestCaseFiles, type ParsedCase } from './report-parsers';
import {
  loadEnvLocal,
  escapeHtml,
  stripSupplementary,
  ZentaoApiClient,
  ZentaoApiError,
  type UploadedFileInfo,
} from '../tests/setup/zentao-api-client';
import type { LastRun, CaseResult, StepResult } from './test-runner-api';

const ROOT = path.resolve(__dirname, '..');
const LAST_RUN_PATH = path.resolve(ROOT, 'docs/testReport/last-run.json');
const TEST_CASES_DIR = path.resolve(ROOT, 'docs/test-cases');
const TEST_REPORT_DIR = path.resolve(ROOT, 'docs/testReport');

const SCREENSHOT_PLACEHOLDER = '__ZENTAO_SCREENSHOT_SLOT__';

function mapSeverity(priority: 'P0' | 'P1' | 'P2' | undefined): number {
  switch (priority) {
    case 'P0': return 1;
    case 'P1': return 2;
    case 'P2': return 3;
    default: return 3;
  }
}

function truncate(s: string, n: number): string {
  return s.length <= n ? s : s.slice(0, n - 3) + '...';
}

/** 解析执行角色:CaseResult.role → md precondition 抽 username 反查 → 兜底 */
function resolveRole(c: CaseResult, parsed: ParsedCase | undefined): string {
  if (c.role && c.role.trim()) return c.role.trim();
  if (parsed?.precondition) {
    const patterns: RegExp[] = [
      /`([a-zA-Z0-9_]+)`/,
      /以\s*\S+\s+([a-zA-Z0-9_]+)\b/,
      /以\s+([a-zA-Z0-9_]+)\s+登录/,
      /用户名[:：]\s*([a-zA-Z0-9_]+)/,
    ];
    for (const re of patterns) {
      const m = parsed.precondition.match(re);
      const username = m?.[1];
      if (username) {
        const acc = projectConfig.accounts.find((a) => a.username === username);
        if (acc?.role) return acc.role;
      }
    }
  }
  return '未指定角色';
}

function buildTitle(role: string, moduleName: string, bugTitle: string): string {
  const prefix = `【${role}】【${moduleName}】`;
  const remaining = 255 - prefix.length;
  const tail = remaining > 10 ? truncate(bugTitle, remaining) : bugTitle.slice(0, 10);
  return prefix + tail;
}

/**
 * 构造 steps 字段。截图位置用占位符 `SCREENSHOT_PLACEHOLDER` 标记,
 * 创建 bug 后上传截图拿到 fileId,再 UPDATE 替换成 `<img src="{fileId.ext}">`。
 * 若用例无截图,占位符会被替换成空串(或不插)。
 */
function buildSteps(c: CaseResult, parsed: ParsedCase | undefined, hasScreenshot: boolean): string {
  const parts: string[] = [];

  // ── [账号] 段 ────────────────────────────────────────────
  parts.push('<h3>[账号]</h3>');
  parts.push('<ul>');
  const accounts = projectConfig.accounts;
  accounts.forEach((a, i) => {
    parts.push(
      `<li>账号${i + 1}：${escapeHtml(a.role)}-${escapeHtml(a.desc ?? a.role)}、`
      + `${escapeHtml(a.username)}、${escapeHtml(a.password)}</li>`
    );
  });
  parts.push('</ul>');

  // ── [结果] 段 ────────────────────────────────────────────
  parts.push('<h3>[结果]</h3>');
  parts.push('<p>复现步骤（对应测试用例"操作步骤"）：</p>');

  const mdSteps = parsed?.steps ?? [];
  const runSteps: StepResult[] = c.steps ?? [];
  const errorIdx = runSteps.findIndex((s) => s.attach === true);

  const displaySteps: string[] = mdSteps.length > 0 ? mdSteps : runSteps.map((s) => s.desc);

  if (displaySteps.length === 0) {
    parts.push('<p style="color:#888">(用例未定义操作步骤)</p>');
    // 无步骤时,现象 + 占位符追加到末尾
    if (c.actual) {
      parts.push(
        `<div style="color:#d93025;margin-top:6px">⚠ Bug 现象：${escapeHtml(c.actual)}</div>`
      );
    }
    if (hasScreenshot) parts.push(`<p>${SCREENSHOT_PLACEHOLDER}</p>`);
  } else {
    parts.push('<ol>');
    for (let i = 0; i < displaySteps.length; i++) {
      const desc = escapeHtml(displaySteps[i]);
      const isErrorStep = i === errorIdx;
      if (isErrorStep) {
        const phenomenon = escapeHtml(c.actual ?? '(未记录现象)');
        // 截图占位放在现象下方,creation 后 replace
        const screenshotSlot = hasScreenshot ? `<p>${SCREENSHOT_PLACEHOLDER}</p>` : '';
        parts.push(
          `<li>${desc}`
          + `<div style="color:#d93025;margin-top:6px">⚠ Bug 现象：${phenomenon}</div>`
          + screenshotSlot
          + `</li>`
        );
      } else {
        parts.push(`<li>${desc}</li>`);
      }
    }
    parts.push('</ol>');

    // 步骤里没标 attach 时,追加到末尾
    if (errorIdx < 0 && (c.actual || hasScreenshot)) {
      const phenomenon = escapeHtml(c.actual ?? '(未记录现象)');
      parts.push(`<div style="color:#d93025;margin-top:6px">⚠ Bug 现象：${phenomenon}</div>`);
      if (hasScreenshot) parts.push(`<p>${SCREENSHOT_PLACEHOLDER}</p>`);
    }
  }

  // ── [预期] 段 ────────────────────────────────────────────
  parts.push('<h3>[预期]</h3>');
  const expected = parsed?.expected?.trim();
  parts.push(
    expected
      ? `<p>${escapeHtml(expected)}</p>`
      : `<p style="color:#888">(用例未定义预期结果)</p>`
  );

  return parts.join('\n');
}

/** 解析 screenshot 相对路径到绝对路径。不存在则返回 null */
function resolveScreenshotPath(screenshot: string | null | undefined): string | null {
  if (!screenshot) return null;
  // LastRun 里的 screenshot 形如 "../screenshots/TC_XXX.png",相对于 docs/testReport/
  const abs = path.resolve(TEST_REPORT_DIR, screenshot);
  return fs.existsSync(abs) ? abs : null;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const confirm = args.includes('--confirm');
  const dryRun = !confirm;
  const onlyArg = args.find((a) => a.startsWith('--only='));
  const onlyIds: Set<string> | null = onlyArg
    ? new Set(onlyArg.replace('--only=', '').split(',').map((s) => s.trim()).filter(Boolean))
    : null;

  console.log(`[write-zentao-bug] 模式: ${dryRun ? 'DRY-RUN(仅预览)' : 'CONFIRM(真写入)'}`);
  if (onlyIds) console.log(`[write-zentao-bug] 仅处理 ID: ${[...onlyIds].join(', ')}`);

  // 1. 加载 .env.local + 读密码
  loadEnvLocal(ROOT);
  const password = process.env.ZENTAO_PASSWORD;
  if (!password) {
    console.error('[write-zentao-bug] ❌ 找不到 ZENTAO_PASSWORD 环境变量');
    console.error('  请:1) cp .env.local.example .env.local');
    console.error('      2) 编辑 .env.local 填入密码');
    console.error('      3) 重新运行');
    process.exit(1);
  }

  // 2. 读 last-run.json
  if (!fs.existsSync(LAST_RUN_PATH)) {
    console.error(`[write-zentao-bug] ❌ 找不到 ${LAST_RUN_PATH}`);
    console.error('  请先执行一次 /auto-testing 跑完测试');
    process.exit(1);
  }
  const lastRun = JSON.parse(fs.readFileSync(LAST_RUN_PATH, 'utf-8')) as LastRun;
  const entries = Object.entries(lastRun.cases ?? {});
  const failed = entries.filter(([id, c]) =>
    (c.status === 'fail' || c.status === 'partial' || c.status === 'block')
    && !!c.bug && !!c.bug.title
    && (onlyIds === null || onlyIds.has(id))
  );
  console.log(`[write-zentao-bug] 发现 ${failed.length} 条失败用例`);
  if (failed.length === 0) {
    console.log('[write-zentao-bug] ✅ 没有需要写入的 Bug,退出');
    return;
  }

  // 3. 校验配置
  const zc = (projectConfig as any).zentao as {
    url?: string;
    loginAccount?: string;
    defaultAssignee?: string | null;
    db?: { host: string; port: number; name: string; username: string; password: string };
  } | undefined;
  if (!zc?.url || !zc.loginAccount) {
    console.error('[write-zentao-bug] ❌ project.config.ts 的 zentao.url / loginAccount 未配置');
    process.exit(1);
  }
  if (!zc.db) {
    console.error('[write-zentao-bug] ❌ project.config.ts 的 zentao.db 未配置(截图绑定到 bug 需要)');
    process.exit(1);
  }
  const productName = projectConfig.project.zentaoProduct;
  if (!productName) {
    console.error('[write-zentao-bug] ❌ project.zentaoProduct 未配置');
    process.exit(1);
  }

  // 4. 登录禅道
  const client = new ZentaoApiClient({
    url: zc.url,
    loginAccount: zc.loginAccount,
    defaultAssignee: zc.defaultAssignee ?? null,
    db: zc.db,
  });
  try {
    await client.login(password);
    console.log(`[write-zentao-bug] ✅ 登录成功 (account=${zc.loginAccount})`);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(`[write-zentao-bug] ❌ 登录失败: ${msg}`);
    process.exit(1);
  }

  // 5. 反查产品 + 最新项目
  let productId: number;
  let projectId: number;
  try {
    productId = await client.getProductIdByName(productName);
    projectId = await client.getLatestProjectId(productId);
    console.log(`[write-zentao-bug] 产品 "${productName}" → id=${productId} / 最新项目 id=${projectId}`);
  } catch (e) {
    console.error(`[write-zentao-bug] ❌ 反查产品/项目失败: ${e instanceof Error ? e.message : e}`);
    process.exit(1);
  }

  // 6. 解析 md(用于拿 priority / steps / expected / module)
  const mdMap = parseTestCaseFiles(TEST_CASES_DIR);

  // 7. 逐条处理
  let insertCount = 0;
  let skipCount = 0;
  let failCount = 0;
  console.log('');

  for (let i = 0; i < failed.length; i++) {
    const [id, c] = failed[i];
    const parsed = mdMap.get(id);
    const priority = parsed?.priority;
    const severity = mapSeverity(priority);
    const moduleName = parsed?.module ?? '未知模块';
    const role = resolveRole(c, parsed);
    const title = stripSupplementary(buildTitle(role, moduleName, c.bug!.title), `用例 ${id} title`);

    // 判断是否有可上传截图
    const screenshotAbsPath = resolveScreenshotPath(c.screenshot);
    const hasScreenshot = screenshotAbsPath !== null;
    const stepsWithPlaceholder = stripSupplementary(
      buildSteps(c, parsed, hasScreenshot),
      `用例 ${id} steps`,
    );

    console.log(`[${i + 1}/${failed.length}] ${id} (${priority ?? 'P?'}, role=${role}): "${title}"`);
    if (c.screenshot && !hasScreenshot) {
      console.warn(`    ⚠ CaseResult.screenshot 指向 ${c.screenshot},但文件不存在,本条将不含截图`);
    }

    // 查重(按 projectId 而非 productId — 见 zentao-api-client.findBugByExactTitle 注释)
    try {
      const dupId = await client.findBugByExactTitle(projectId, title);
      if (dupId) {
        console.log(`    → SKIP(禅道已存在 bug #${dupId})`);
        skipCount++;
        continue;
      }
    } catch (e) {
      console.error(`    ❌ 查重调用失败: ${e instanceof Error ? e.message : e}`);
      failCount++;
      continue;
    }

    // dry-run:预览,不真写
    if (dryRun) {
      const stepsPreview = stepsWithPlaceholder.replace(SCREENSHOT_PLACEHOLDER, '{截图占位符,创建后会被替换成 <img src="{fileId.png}">}');
      console.log(`    → POST /api.php/v1/products/${productId}/bugs`);
      console.log(`         title: ${title}`);
      console.log(`         project=${projectId}, severity=${severity}, pri=${severity}, openedBuild='trunk', assignedTo='${zc.defaultAssignee ?? ''}'`);
      console.log(`         steps (HTML, 截图占位用 {...}):\n${stepsPreview}`);
      if (hasScreenshot) {
        console.log(`    → POST /file-ajaxUpload.html 上传 ${screenshotAbsPath}  (objectType=bug)`);
        console.log(`    → PUT  /api.php/v1/bugs/{newId}  (把占位符替换成 <img src="{fileId.png}">)`);
      }
      continue;
    }

    // 真写入:创建 bug → 上传截图 → 更新 steps
    try {
      const bugId = await client.createBug(productId, {
        title,
        steps: stepsWithPlaceholder,   // 暂含占位符,上传截图后更新
        severity,
        pri: severity,
        type: 'codeerror',
        openedBuild: 'trunk',
        project: projectId,
        assignedTo: zc.defaultAssignee ?? '',
      });
      console.log(`    ✅ bug 已创建 #${bugId}`);

      if (hasScreenshot && screenshotAbsPath) {
        let uploaded: UploadedFileInfo;
        try {
          uploaded = await client.uploadFile(bugId, screenshotAbsPath);
          console.log(`    ✅ 截图已上传 file #${uploaded.id} (${uploaded.extension})`);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.warn(`    ⚠ 截图上传失败(bug 已创建,请手动补图): ${msg}`);
          // bug 写入算成功,只是截图没上
          insertCount++;
          continue;
        }

        // 替换占位符 —— 用禅道标准占位符 {fileId.ext}(禅道前端渲染时替换为带权限的真实 URL)
        // 前提:uploadFile 里已调 bindFileToBug(设 objectType=bug + objectID=bugId + extra=editor)
        const finalSteps = stepsWithPlaceholder.replace(
          SCREENSHOT_PLACEHOLDER,
          `<img src="{${uploaded.id}.${uploaded.extension}}" alt="${escapeHtml(uploaded.title)}" />`
        );
        try {
          // 用 DB 直写 steps,绕开 REST API 对 { } 的 HTML 实体化问题
          await client.updateBugStepsViaDb(bugId, finalSteps);
          console.log(`    ✅ steps 已更新(截图内嵌到重现步骤)`);
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.warn(`    ⚠ steps 更新失败(bug 已创建 + 截图在附件区): ${msg}`);
        }
      }
      insertCount++;
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error(`    ❌ 创建 bug 失败: ${msg}`);
      failCount++;
    }
  }

  // 8. 汇总
  console.log('');
  console.log(`[write-zentao-bug] 汇总: 成功 ${insertCount} / 失败 ${failCount} / 跳过 ${skipCount}(已存在)`);
  if (dryRun) {
    console.log('[write-zentao-bug] ℹ️  以上为 dry-run 预览,未真写入禅道');
    console.log('[write-zentao-bug]    真写入请重新运行并加 --confirm');
  }

  // 9. 关闭 Playwright 浏览器(登录时启动的)
  await client.close();
}

main().catch((e) => {
  const msg = e instanceof Error ? e.message : String(e);
  if (e instanceof ZentaoApiError) {
    console.error(`[write-zentao-bug] 异常 (status=${e.status}): ${msg}`);
  } else {
    console.error(`[write-zentao-bug] 异常: ${msg}`);
  }
  process.exit(1);
});
