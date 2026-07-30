/**
 * 禅道 Bug 自动化客户端 — Playwright + HTTP API + 受限 DB UPDATE 混合架构。
 *
 * 架构分层:
 *   · Playwright 无头浏览器 — 登录(绕开 md5+rand+CSRF)+ KindEditor 粘贴上传截图
 *   · HTTP REST API(带 session cookie)— 查产品/项目/bug 去重、POST 创建 bug
 *   · 受限 DB UPDATE(mysql2) — 2 个硬编码操作,严格 WHERE 护栏:
 *       bindFileToBug    绑定截图 file → bug(设 extra='editor')
 *       updateBugStepsViaDb  写 bug.steps(绕开 API 对 {fileId.ext} 的 HTML 实体化)
 *
 * 设计要点:
 *   · 登录账号/URL 在 project.config.ts;登录密码在 .env.local 的 ZENTAO_PASSWORD
 *     (不入库、不进 git、不进日志)
 *   · 浏览器只启一次,全程复用(登录 + 粘贴截图);脚本结束 close() 一并关浏览器 + DB 池
 *   · HTML 入库前做 UTF-8 3 字节过滤(兜底 zt_bug 字段是 utf8 不是 utf8mb4,不支持 emoji)
 *   · 环境变量 ZENTAO_BROWSER=headed 可显示浏览器窗口(默认 headless)
 *
 * 规范见 tests/CLAUDE.md「八、禅道 Bug 写入规范」。
 */

import * as fs from 'fs';
import * as path from 'path';

// ────────────────────────────────────────────────────────────────
// .env.local 加载器(原生解析,不依赖 dotenv 包)
// ────────────────────────────────────────────────────────────────

/** 加载 .env.local 文件到 process.env(已有的不覆盖;文件不存在则 silently 跳过) */
export function loadEnvLocal(projectRoot: string): void {
  const envPath = path.resolve(projectRoot, '.env.local');
  if (!fs.existsSync(envPath)) return;
  const content = fs.readFileSync(envPath, 'utf-8');
  for (const rawLine of content.split('\n')) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx <= 0) continue;
    const key = line.slice(0, eqIdx).trim();
    let value = line.slice(eqIdx + 1).trim();
    // 去除包围引号
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

// ────────────────────────────────────────────────────────────────
// 字符串工具
// ────────────────────────────────────────────────────────────────

/** HTML 特殊字符转义(防止用户内容破坏标签结构) */
export function escapeHtml(s: string): string {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * 移除 UTF-8 4 字节字符(emoji / 非 BMP)。
 * 禅道 zt_bug.title 和 zt_bug.steps 的字符集是 utf8(不是 utf8mb4),
 * 插入 4 字节字符会抛 "Incorrect string value" 错误。所有字段写入前走此函数兜底。
 */
export function stripSupplementary(s: string, fieldName?: string): string {
  // UTF-16 surrogate pair 等价于 /[\u{10000}-\u{10FFFF}]/gu,但不要求 ES6 target
  const after = s.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
  if (after.length !== s.length && fieldName) {
    console.warn(
      `[zentao-api] ⚠ ${fieldName} 含 emoji/4 字节字符已被过滤(禅道 utf8 字段不兼容),共 ${s.length - after.length} 个字符`
    );
  }
  return after;
}

// ────────────────────────────────────────────────────────────────
// 核心 API client
// ────────────────────────────────────────────────────────────────

export interface ZentaoDbConfig {
  host: string;
  port: number;
  name: string;
  username: string;
  password: string;
}

export interface ZentaoConfig {
  url: string;           // 形如 http://10.0.0.10:9090/zentao
  loginAccount: string;
  defaultAssignee?: string | null;
  /** DB 连接(可选)。用于上传截图后绑定 zt_file 到 bug,禅道 API 无此能力,必须 DB */
  db?: ZentaoDbConfig;
}

export interface ZentaoBug {
  id: number;
  title: string;
  product: number;
  project?: number;
  severity?: number;
  pri?: number;
  type?: string;
  status?: string;
  steps?: string;
  openedBy?: string;
  assignedTo?: string;
  openedBuild?: string;
}

export interface CreateBugPayload {
  title: string;
  steps: string;
  severity: number;
  pri: number;
  type?: string;
  openedBuild?: string;
  project?: number;
  assignedTo?: string | null;
}

export interface UploadedFileInfo {
  id: number;
  title: string;
  extension: string;
  /** 完整可访问的 URL,如 /zentao/file-read-44239.png —— 直接用于 steps 里的 <img src="..."> */
  url: string;
}

class ZentaoApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly responseBody?: string,
  ) {
    super(message);
    this.name = 'ZentaoApiError';
  }
}

export class ZentaoApiClient {
  private cookies = new Map<string, string>();
  /** 浏览器实例,登录后保留到 close() 供文件上传复用(浏览器端 fetch 与粘贴上传同源) */
  private browser: import('@playwright/test').Browser | null = null;
  private page: import('@playwright/test').Page | null = null;
  /** DB 连接(仅用于绑定上传的 file 到 bug;禅道 API 无此能力) */
  private dbPool: import('mysql2/promise').Pool | null = null;

  constructor(private cfg: ZentaoConfig) {
    if (!cfg.url) throw new Error('[zentao-api] 缺 zentao.url 配置');
    if (!cfg.loginAccount) throw new Error('[zentao-api] 缺 zentao.loginAccount 配置');
  }

  /** 关闭浏览器实例 + DB 连接(脚本结束时调用) */
  async close(): Promise<void> {
    if (this.browser) {
      await this.browser.close().catch(() => {});
      this.browser = null;
      this.page = null;
    }
    if (this.dbPool) {
      await this.dbPool.end().catch(() => {});
      this.dbPool = null;
    }
  }

  /** lazy 创建 DB 连接池(首次调用时初始化) */
  private async getDbPool(): Promise<import('mysql2/promise').Pool> {
    if (this.dbPool) return this.dbPool;
    if (!this.cfg.db) throw new Error('[zentao-api] 缺 zentao.db 配置,无法绑定文件到 bug');
    const mysql = await import('mysql2/promise');
    this.dbPool = mysql.createPool({
      host: this.cfg.db.host,
      port: this.cfg.db.port,
      user: this.cfg.db.username,
      password: this.cfg.db.password,
      database: this.cfg.db.name,
      connectionLimit: 3,
      connectTimeout: 5000,
    });
    return this.dbPool;
  }

  /**
   * 把上传的 file 绑定到 bug(受限 UPDATE)。
   *
   * 安全护栏 —— WHERE 条件严格:
   *   · id = ?  (刚上传的 fileId)
   *   · addedBy = ? (本 session 登录账号,防止改别人的文件)
   *   · objectID = 0 (仅未绑定的文件,防止改已关联的旧文件)
   *
   * 字段只允许修改 objectType / objectID / extra 三个,SQL 模板硬编码,不拼接。
   */
  private async bindFileToBug(fileId: number, bugId: number): Promise<void> {
    const pool = await this.getDbPool();
    const [result] = await pool.execute(
      "UPDATE zt_file SET objectType = 'bug', objectID = ?, extra = 'editor' "
      + "WHERE id = ? AND addedBy = ? AND objectID = 0",
      [bugId, fileId, this.cfg.loginAccount],
    );
    const affected = (result as { affectedRows: number }).affectedRows;
    if (affected !== 1) {
      throw new ZentaoApiError(
        `绑定 file #${fileId} 到 bug #${bugId} 失败 (affectedRows=${affected}, `
        + `可能文件不存在/非本用户上传/已被绑定)`,
        500,
      );
    }
  }

  /**
   * 直接 DB UPDATE bug.steps 字段(绕开 REST API 的 HTML 实体化)。
   *
   * 原因:PUT /api.php/v1/bugs/{id} 写 steps 字段时,禅道对 body 里的 `{` `}` 做 HTML 实体化
   *      (→ `%7B`、`%7D`),导致 `{fileId.ext}` 占位符失效,前端显示为原文而不替换成图。
   *      DB 直写可保留原始字符。
   *
   * 安全护栏:WHERE id=? AND openedBy=? (只改本 session 用户创建的 bug);
   *           字段只改 steps;SQL 模板硬编码。
   */
  async updateBugStepsViaDb(bugId: number, steps: string): Promise<void> {
    const pool = await this.getDbPool();
    const cleaned = stripSupplementary(steps, `bug #${bugId} steps`);
    const [result] = await pool.execute(
      'UPDATE zt_bug SET steps = ? WHERE id = ? AND openedBy = ?',
      [cleaned, bugId, this.cfg.loginAccount],
    );
    const affected = (result as { affectedRows: number }).affectedRows;
    if (affected !== 1) {
      throw new ZentaoApiError(
        `更新 bug #${bugId} steps 失败 (affectedRows=${affected}, 可能 bug 不存在或非本用户创建)`,
        500,
      );
    }
  }

  /** Cookie 字符串(用于请求头) */
  private cookieHeader(): string {
    return Array.from(this.cookies.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
  }

  /** 解析 Set-Cookie 响应头,更新内部 cookie 集合(仅取 name=value,忽略属性) */
  private absorbSetCookie(resp: Response): void {
    // Node 20+ 的 fetch headers 提供 getSetCookie() 返回字符串数组
    const setCookies: string[] = resp.headers.getSetCookie?.() ?? [];
    for (const sc of setCookies) {
      const nameValue = sc.split(';')[0];
      const eq = nameValue.indexOf('=');
      if (eq <= 0) continue;
      const name = nameValue.slice(0, eq).trim();
      const value = nameValue.slice(eq + 1).trim();
      this.cookies.set(name, value);
    }
  }

  /**
   * 登录禅道 —— 用 Playwright **无头** 浏览器驱动登录页(headless: true)。
   *
   * 为什么走浏览器:
   *   禅道 18 开源版的登录 form 使用 md5(md5(password) + rand) + 随机盐 + CSRF 等机制,
   *   直接 HTTP 模拟调试成本高;浏览器原生跑 JS 自动处理这些细节,一句 page.click 搞定。
   *
   * 为什么只用浏览器做登录这一步:
   *   登录成功后,从 context 抽出 cookies(zentaosid 等)交给 fetch 复用,
   *   后续所有 API / 文件上传仍走纯 HTTP(快,轻),浏览器立即关闭。
   *
   * 独立于 playwright.config.ts:
   *   这里用 `chromium.launch({ headless: true })` 直接传参,不读项目 playwright 配置,
   *   所以 UI 测试的 headless/headed 设置完全不受影响。
   */
  async login(password: string): Promise<void> {
    // 动态 import,避免非必要时加载 playwright(record-result 等脚本不触发)
    const { chromium } = await import('@playwright/test');
    // 环境变量 ZENTAO_BROWSER=headed 时显示浏览器窗口(便于调试/观察),默认 headless
    const headed = (process.env.ZENTAO_BROWSER ?? '').toLowerCase() === 'headed';
    this.browser = await chromium.launch({ headless: !headed });
    if (headed) console.log('[zentao-api] ⚠ 浏览器 headed 模式(UI 窗口显示中)');
    const ctx = await this.browser.newContext();
    this.page = await ctx.newPage();
    await this.page.goto(`${this.cfg.url}/user-login.html`, { timeout: 15000 });
    await this.page.fill('#account', this.cfg.loginAccount);
    await this.page.fill('input[name=password]', password);

    // 登录成功会跳离 user-login 页面;失败会停在 login 页 + 弹 alert
    try {
      await Promise.all([
        this.page.waitForURL((u) => !u.toString().includes('user-login'), { timeout: 15000 }),
        this.page.click('#submit'),
      ]);
    } catch {
      // URL 没变,登录失败
      await this.close();
      throw new ZentaoApiError(
        `登录禅道失败(account=${this.cfg.loginAccount}):账号密码错误或服务器拒绝。检查 .env.local 的 ZENTAO_PASSWORD`,
        401,
      );
    }

    // 抽出浏览器所有 cookie,交给 fetch 复用(API 调用走 Node fetch + cookie)
    const bcookies = await ctx.cookies();
    for (const c of bcookies) {
      this.cookies.set(c.name, c.value);
    }
    if (!this.cookies.has('zentaosid')) {
      await this.close();
      throw new ZentaoApiError('登录后未获得 zentaosid cookie', 500);
    }

    // 验证:用刚拿到的 cookie 调一次 /api/user,确认 session 在 API 层有效
    const verify = await fetch(`${this.cfg.url}/api.php/v1/user`, {
      headers: { 'Cookie': this.cookieHeader() },
      signal: AbortSignal.timeout(10000),
    });
    if (!verify.ok) {
      const t = await verify.text();
      await this.close();
      throw new ZentaoApiError(
        `登录后 API 验证失败(status=${verify.status}): ${t.slice(0, 200)}`,
        verify.status,
        t,
      );
    }
    const user = await verify.json() as { profile?: { account?: string } };
    if (user.profile?.account !== this.cfg.loginAccount) {
      await this.close();
      throw new ZentaoApiError(
        `登录账号不匹配:配置 ${this.cfg.loginAccount},实际 ${user.profile?.account}`,
        500,
      );
    }
    // 浏览器保留,供 uploadFile() 通过 page.evaluate 在浏览器端 fetch 上传
  }

  // ── 查询类 ──────────────────────────────────────────────────

  /** 按产品名精确反查产品 ID(找不到抛错) */
  async getProductIdByName(name: string): Promise<number> {
    // 禅道 18.x: 产品列表端点 /api.php/v1/products
    const resp = await this.apiGet<{ products?: Array<{ id: number; name: string }> }>(
      `/api.php/v1/products?limit=200`,
    );
    const match = (resp.products ?? []).find((p) => p.name === name);
    if (!match) {
      throw new ZentaoApiError(`禅道里找不到产品 "${name}"`, 404);
    }
    return match.id;
  }

  /** 产品下最新项目 ID(按 openedDate 降序取第一个);没有项目时返回 0(bug 可以不挂项目) */
  async getLatestProjectId(productId: number): Promise<number> {
    const resp = await this.apiGet<{ projects?: Array<{ id: number; openedDate?: string }> }>(
      `/api.php/v1/products/${productId}/projects`,
    );
    const projects = (resp.projects ?? []).slice().sort((a, b) => {
      const da = a.openedDate ?? '';
      const db = b.openedDate ?? '';
      return db.localeCompare(da);
    });
    return projects[0]?.id ?? 0;
  }

  /**
   * 在项目下按完整 title 精确查重(用于写入前去重)。
   *
   * **关键设计选择**: 走 `/projects/{projectId}/bugs` 而非 `/products/{productId}/bugs`。
   *
   * 原因(实测,杜蒙青少年项目 2026-04-29):
   *   - `/products/{productId}/bugs` 对当前 session 返回 `total=0`,bugs 永远空(权限/路由问题)
   *   - `/projects/{projectId}/bugs` 正常返回该项目下全部 bug,且**原生按 id DESC 排**(最新优先)
   *
   * 配合 createBug 始终把 bug.project 设为最新 projectId — dedup 范围与写入范围天然对齐:
   * 同一项目内同标题查重命中即 SKIP, 不同项目允许同标题(语义合理)。
   *
   * 历史教训: 旧实现走 product 路径 + 默认排序,实际 total=0 直接命中失败;升级了改成 orderBy=id_desc
   * 也无效(同一坏端点)。最终方案: 改换 project 端点。
   * 见 memory/feedback_zentao_dedup_unreliable.md。
   */
  async findBugByExactTitle(
    projectId: number,
    title: string,
    maxScan = 300,
  ): Promise<number | null> {
    // 禅道 v18 存 bug.title 时会把 " ' & < > 转成 HTML 实体(&quot; &#39; &amp; &lt; &gt;);
    // API 返回也带实体。本地 title 是原始字符,需双向解码后比较,否则含双引号的标题永远命不中。
    const decode = (s: string) =>
      s
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&amp;/g, '&')
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');
    const target = decode(title);
    const pageSize = 100;
    const pageCount = Math.ceil(maxScan / pageSize);
    for (let page = 1; page <= pageCount; page++) {
      const resp = await this.apiGet<{ bugs?: Array<{ id: number; title: string; deleted?: string }> }>(
        `/api.php/v1/projects/${projectId}/bugs?limit=${pageSize}&page=${page}`,
      );
      const bugs = resp.bugs ?? [];
      if (bugs.length === 0) break;
      const hit = bugs.find((b) => decode(b.title) === target && b.deleted !== '1');
      if (hit) return hit.id;
      if (bugs.length < pageSize) break;
    }
    return null;
  }

  // ── 写入类 ──────────────────────────────────────────────────

  /** 创建 Bug,返回 bug id */
  async createBug(productId: number, payload: CreateBugPayload): Promise<number> {
    // 所有字符串字段入库前过滤 4 字节字符
    const body = {
      title: stripSupplementary(payload.title, 'title').slice(0, 255),
      steps: stripSupplementary(payload.steps, 'steps'),
      severity: payload.severity,
      pri: payload.pri,
      type: payload.type ?? 'codeerror',
      openedBuild: payload.openedBuild ?? 'trunk',
      project: payload.project ?? 0,
      assignedTo: payload.assignedTo ?? '',
    };
    const resp = await this.apiPostJson<{ id?: number; error?: string }>(
      `/api.php/v1/products/${productId}/bugs`,
      body,
    );
    if (resp.error) {
      throw new ZentaoApiError(`创建 bug 失败: ${resp.error}`, 400, JSON.stringify(resp));
    }
    if (!resp.id) {
      throw new ZentaoApiError(`创建 bug 响应无 id: ${JSON.stringify(resp).slice(0, 300)}`, 0);
    }
    return resp.id;
  }

  /** 更新 bug 的 steps 字段(上传截图后替换占位符用) */
  async updateBugSteps(bugId: number, steps: string): Promise<void> {
    const body = {
      steps: stripSupplementary(steps, 'steps'),
    };
    const resp = await this.apiRequest('PUT', `/api.php/v1/bugs/${bugId}`, {
      'Content-Type': 'application/json',
    }, JSON.stringify(body));
    if (!resp.ok) {
      const t = await resp.text();
      throw new ZentaoApiError(`更新 bug ${bugId} steps 失败: ${t.slice(0, 300)}`, resp.status, t);
    }
  }

  /**
   * 上传截图,返回 fileInfo(含完整 URL)。
   *
   * 实现路径:**Playwright 模拟 KindEditor 粘贴事件**
   *   1. 导航浏览器到 bug-edit-{bugId}.html (必须,Referer + KindEditor session 都依赖它)
   *   2. 等 #appIframe-qa 和 KindEditor 的 .ke-edit-iframe 就绪
   *   3. 在 KindEditor 的 edit iframe body 上 dispatchEvent 一个 ClipboardEvent
   *   4. KindEditor 的 paste handler 自动读取 clipboardData,转 base64,POST 到
   *      /file-ajaxPasteImg-{kuid}.html,响应 <img src="/zentao/file-read-{fileId}.{ext}">
   *   5. 抽出 fileId + URL 返回
   *
   * 为什么必须用 KindEditor 的 paste handler 而不是直接 Node fetch 到同一端点?
   *   实测同样的 POST body 和 headers,Node fetch 和 page.evaluate fetch 都被禅道
   *   静默拒绝(返回 0 字节);只有 KindEditor 内部 JS 发的 paste 能成功上传。
   *   可能涉及 jQuery ajax 的某些隐式行为,未深究。
   *
   * 已知局限:
   *   上传的文件 zt_file.objectID = 0(未绑定到 bug)。
   *   但 steps 里用完整 URL <img src="/zentao/file-read-{id}.{ext}"> 引用,
   *   禅道前端正常渲染 —— "重现步骤"里能看到截图;
   *   "附件区"不显示(因未绑定),目前取舍为可接受。
   */
  async uploadFile(bugId: number, filePath: string): Promise<UploadedFileInfo> {
    if (!this.page) throw new Error('[zentao-api] 未登录或 browser 已关闭,无法上传文件');
    if (!fs.existsSync(filePath)) {
      throw new Error(`[zentao-api] 截图文件不存在: ${filePath}`);
    }
    const buffer = fs.readFileSync(filePath);
    const filename = path.basename(filePath);
    const ext = path.extname(filename).replace(/^\./, '').toLowerCase();
    const mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : 'application/octet-stream';
    const b64 = buffer.toString('base64');

    // Step 1: 导航到 bug-edit 页
    const editPageUrl = `${this.cfg.url}/bug-edit-${bugId}.html`;
    if (!this.page.url().startsWith(editPageUrl)) {
      await this.page.goto(editPageUrl, { waitUntil: 'networkidle', timeout: 20000 });
    }

    // Step 2: 等 app-qa iframe 出现 + 进入(禅道 18 的业务内容都在这里,SPA 延迟加载)
    try {
      await this.page.waitForSelector('iframe[name="app-qa"]', { timeout: 15000 });
    } catch {
      throw new ZentaoApiError(`进 bug-edit-${bugId}:等 iframe[name=app-qa] 超时`, 500);
    }
    await this.page.waitForTimeout(1500); // 让 iframe 内 SPA 完成渲染

    let appFrame = this.page.frames().find(
      (f) => f.name() === 'app-qa' && f.url().includes(`bug-edit-${bugId}`),
    );
    // 二次查找:有时 iframe name 还没填充,用 URL 模糊匹配
    if (!appFrame) {
      appFrame = this.page.frames().find((f) => f.url().includes(`bug-edit-${bugId}.html`));
    }
    if (!appFrame) {
      const allFrames = this.page.frames().map((f) => `${f.name() || '(default)'}: ${f.url()}`);
      throw new ZentaoApiError(
        `进 bug-edit-${bugId} 的 app-qa iframe 失败\n  可用 frames: ${allFrames.join(' | ')}`,
        500,
      );
    }

    // Step 3: 等 KindEditor 的 ke-edit-iframe 就绪
    try {
      await appFrame.waitForSelector('iframe.ke-edit-iframe', { state: 'attached', timeout: 10000 });
    } catch {
      throw new ZentaoApiError(`等 KindEditor (ke-edit-iframe) 加载超时`, 500);
    }
    await this.page.waitForTimeout(800); // 让 KE 完成初始化绑定 paste handler

    // Step 4: 监听 ajaxPasteImg 响应(派发事件前必须先设好监听)
    const responsePromise = this.page.waitForResponse(
      (resp) => resp.url().includes('/file-ajaxPasteImg-') && resp.status() === 200,
      { timeout: 15000 },
    );

    // Step 5: 在 iframe 内注入 paste event(KindEditor 截获并发真实请求)
    const dispatched = await appFrame.evaluate((args: { b64: string; mime: string; filename: string }) => {
      const keIframe = document.querySelector('iframe.ke-edit-iframe') as HTMLIFrameElement | null;
      if (!keIframe) return 'no-iframe';
      const doc = keIframe.contentDocument;
      if (!doc) return 'no-doc';
      const binStr = atob(args.b64);
      const bytes = new Uint8Array(binStr.length);
      for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
      const blob = new Blob([bytes], { type: args.mime });
      const file = new File([blob], args.filename, { type: args.mime });
      const dt = new DataTransfer();
      dt.items.add(file);
      const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
      Object.defineProperty(ev, 'clipboardData', { value: dt });
      doc.body.focus();
      doc.body.dispatchEvent(ev);
      return 'ok';
    }, { b64, mime, filename });

    if (dispatched !== 'ok') {
      throw new ZentaoApiError(`注入粘贴事件失败(${dispatched}),bug ${bugId} 可能页面结构异常`, 500);
    }

    // Step 6: 等响应,解析 fileId 和 URL
    let respBody: string;
    try {
      const resp = await responsePromise;
      respBody = await resp.text();
    } catch (e) {
      throw new ZentaoApiError(
        `等 ajaxPasteImg 响应超时 —— KindEditor 未发出上传请求,可能 paste handler 未绑定`,
        500,
      );
    }

    // 响应格式:<img src="/zentao/file-read-44239.png" alt="" />
    const m = respBody.match(/\/(?:zentao\/)?file-read-(\d+)\.(\w+)/);
    if (!m) {
      throw new ZentaoApiError(
        `ajaxPasteImg 响应格式意外(未含 file-read-{id}.{ext}): ${respBody.slice(0, 200)}`,
        500,
        respBody,
      );
    }
    const fileId = Number(m[1]);
    const extFromResp = m[2];
    const srcMatch = respBody.match(/src=["']([^"']+)["']/);
    const url = srcMatch ? srcMatch[1] : `/zentao/file-read-${fileId}.${extFromResp}`;

    // Step 7: 绑定文件到 bug(禅道 API 无此能力,必须 DB UPDATE)
    // 关键发现:禅道 bug-view 渲染 steps 里的 {fileId.ext} 占位符时,
    // 要求 zt_file.objectID=bugId AND extra='editor',缺一不可 → 否则破图。
    await this.bindFileToBug(fileId, bugId);

    return {
      id: fileId,
      title: filename.replace(/\.[^.]+$/, ''),
      extension: extFromResp,
      url,
    };
  }

  /** 关闭已有 Bug(把自检 bug 清理用) */
  async closeBug(bugId: number, comment = 'auto-close'): Promise<void> {
    const body = { comment, resolution: 'bydesign' };
    const resp = await this.apiRequest(
      'POST',
      `/api.php/v1/bugs/${bugId}/close`,
      { 'Content-Type': 'application/json' },
      JSON.stringify(body),
    );
    if (!resp.ok) {
      const t = await resp.text();
      throw new ZentaoApiError(`关闭 bug ${bugId} 失败: ${t.slice(0, 300)}`, resp.status, t);
    }
  }

  // ── 底层 HTTP ──────────────────────────────────────────────

  private async apiRequest(
    method: string,
    pathAndQuery: string,
    headers: Record<string, string> = {},
    body?: string,
  ): Promise<Response> {
    return fetch(`${this.cfg.url}${pathAndQuery}`, {
      method,
      headers: { 'Cookie': this.cookieHeader(), ...headers },
      body,
      signal: AbortSignal.timeout(15000),
    });
  }

  private async apiGet<T>(pathAndQuery: string): Promise<T> {
    const resp = await this.apiRequest('GET', pathAndQuery);
    if (!resp.ok) {
      const t = await resp.text();
      throw new ZentaoApiError(`GET ${pathAndQuery} 失败: ${t.slice(0, 300)}`, resp.status, t);
    }
    return (await resp.json()) as T;
  }

  private async apiPostJson<T>(pathAndQuery: string, body: unknown): Promise<T> {
    const resp = await this.apiRequest('POST', pathAndQuery, {
      'Content-Type': 'application/json',
    }, JSON.stringify(body));
    if (!resp.ok) {
      const t = await resp.text();
      throw new ZentaoApiError(`POST ${pathAndQuery} 失败: ${t.slice(0, 300)}`, resp.status, t);
    }
    return (await resp.json()) as T;
  }
}

export { ZentaoApiError };
