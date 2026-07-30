/**
 * API 前置数据构造 helpers（模板骨架）
 *
 * 设计原则：
 *   - 前置数据统一走 API，快且稳
 *   - 被测动作仍走 UI（被测对象本身）
 *   - 仅封装"正常路径"，异常路径测试交给 UI spec
 *
 * 本文件是 reset-for-new-project.ts 还原的**占位骨架**。
 * 新项目按实际后端接口补全业务方法：
 *   1. 临时 explore spec 抓包（见 tests/CLAUDE.md「添加新 API helper 的流程」）
 *   2. 在 ApiClient 类里添加方法，走 this.post(path, body)
 *   3. 需要返回 ID 时额外写 findXxxByYyy() 反查方法
 *
 * 使用示例：
 *   test.beforeAll(async ({ browser }) => {
 *     const ctx = await browser.newContext({ storageState: 'auth/admin.json' });
 *     const api = createApi(ctx);
 *     // const categoryId = await api.createCategory({ ... });
 *     await ctx.close();
 *   });
 */

import type { APIRequestContext, BrowserContext } from '@playwright/test';
import { request as apiRequest } from '@playwright/test';
import * as fs from 'fs';
import { projectConfig } from '../../project.config';

const BASE = projectConfig.project.url;

// ───────────────────────────────────────────────────────────────
// storageState 读取 + token 提取（createPureApi 使用）
// ───────────────────────────────────────────────────────────────

interface StorageStateFile {
  cookies?: Array<{ name: string; value: string }>;
  origins?: Array<{
    origin: string;
    localStorage?: Array<{ name: string; value: string }>;
  }>;
}

/**
 * 从 storageState 的 localStorage 里提取认证 token，转成常见 header 名注入。
 * 覆盖三类后端鉴权：
 *   · cookie 认证 —— storageState 本身会自动注入 cookie，此函数不处理
 *   · Authorization: Bearer xxx —— 从 localStorage.TOKEN 读出注入
 *   · 自定义 token 头（如 Snowy 框架）—— 同时注入 `token: xxx`
 * 若项目后端用其他头名（如 X-Access-Token），通过 createPureApi 的 extraHeaders 参数覆盖。
 */
function extractAuthHeaders(storageStatePath: string): Record<string, string> {
  const raw = fs.readFileSync(storageStatePath, 'utf-8');
  const data = JSON.parse(raw) as StorageStateFile;
  const items = data.origins?.[0]?.localStorage ?? [];
  const tokenItem = items.find((x) => /^(TOKEN|token|accessToken)$/i.test(x.name));
  if (!tokenItem) return {};
  // localStorage 值可能被 JSON 字符串化为带双引号的字符串，去掉首尾引号
  const token = tokenItem.value.replace(/^"|"$/g, '');
  return {
    Authorization: `Bearer ${token}`,
    token,
  };
}

// ───────────────────────────────────────────────────────────────
// 类型定义（按项目实际业务实体扩展）
// ───────────────────────────────────────────────────────────────

// TODO: 按业务实体定义 Payload 类型，例如：
// export interface CategoryPayload {
//   categoryName: string;
//   categoryCode: string;
// }

// ───────────────────────────────────────────────────────────────
// API 客户端
// ───────────────────────────────────────────────────────────────

export class ApiClient {
  constructor(private request: APIRequestContext) {}

  /** 调用 POST 并校验业务 code=200（按项目实际响应协议调整） */
  private async post<T = unknown>(path: string, body: unknown): Promise<T> {
    const resp = await this.request.post(`${BASE}${path}`, {
      data: body,
      headers: { 'Content-Type': 'application/json' },
    });
    if (!resp.ok()) {
      throw new Error(`[api-helpers] ${path} HTTP ${resp.status()}: ${await resp.text()}`);
    }
    const json = await resp.json();
    // 若项目返回体结构不同，改这里的业务错误判断
    if (json.code !== undefined && json.code !== 200) {
      throw new Error(`[api-helpers] ${path} 业务错误 code=${json.code}, msg=${json.msg}`);
    }
    return (json.data ?? json) as T;
  }

  // ═══════════════════════════════════════════════════════════════════
  // 业务方法（按项目需求扩展）
  // ═══════════════════════════════════════════════════════════════════
  //
  // TODO: 复制以下示例并按实际 API 调整
  //
  // /** 新增 XXX，返回生成的 ID */
  // async createXxx(p: XxxPayload): Promise<string> {
  //   await this.post('/api/<your-module>/add', p);
  //   return this.findXxxByField(p.someUniqueField);
  // }
  //
  // /** 按字段反查 XXX ID（列表接口过滤） */
  // async findXxxByField(value: string): Promise<string> {
  //   const data = await this.post<{ records: Array<{ id: string }> }>(
  //     '/api/<your-module>/list',
  //     { field: value, size: 1 }
  //   );
  //   if (!data.records.length) throw new Error(`[api-helpers] 未找到 XXX: ${value}`);
  //   return String(data.records[0].id);
  // }
}

/**
 * 工厂函数：从 BrowserContext 构造 ApiClient（沿用 storageState 的登录态）
 *
 * 适用场景：beforeAll 里**已经**开了 browser context（例如必须通过 UI 点击构造前置数据），
 * 顺便用同一个 context 的 request 发 API。参考 tests/ui/examples/archived.example.spec.ts。
 *
 * 如果前置只需要 API 调用、不需要 UI 操作，请用 createPureApi —— 那样**完全不启动浏览器、无窗口**。
 */
export function createApi(ctx: BrowserContext): ApiClient {
  return new ApiClient(ctx.request);
}

/**
 * 工厂函数：纯 HTTP 请求器，**不启动浏览器**，直接从 storageState 还原登录态发请求。
 *
 * 适用场景（推荐路径）：beforeAll 里只需"造数据"，不需要 UI 操作。
 * 效果：前置阶段零窗口、零浏览器启动开销；N 条用例的批次可省 N × 1-2 秒。
 *
 * 认证机制覆盖：
 *   1. cookie 认证 —— storageState 自动注入
 *   2. Authorization: Bearer xxx —— 从 localStorage TOKEN 提取注入
 *   3. 自定义 token 头（Snowy 等）—— 同时注入 `token: xxx`
 *   若项目用其他头名（如 X-Access-Token），通过 extraHeaders 覆盖
 *
 * 不适用场景：前置必须通过 UI 点击才能完成（多步向导 / 需跑 JS 生成的 CSRF token 等）→ 用 createApi
 *
 * 使用示例：
 *   test.beforeAll(async () => {
 *     const { api, dispose } = await createPureApi('auth/admin.json');
 *     categoryId = await api.createCategory({ ... });
 *     await dispose();
 *   });
 */
export async function createPureApi(
  storageStatePath: string,
  opts: { extraHeaders?: Record<string, string> } = {},
): Promise<{ api: ApiClient; dispose: () => Promise<void> }> {
  const req = await apiRequest.newContext({
    baseURL: BASE,
    storageState: storageStatePath,
    extraHTTPHeaders: {
      ...extractAuthHeaders(storageStatePath),
      ...opts.extraHeaders,
    },
  });
  return {
    api: new ApiClient(req),
    dispose: () => req.dispose(),
  };
}
