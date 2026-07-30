/**
 * API 测试范式模板（auto-testing-backend 子技能样板）
 *
 * 本文件展示一套完整的 API spec 写法，覆盖 5 类必测场景：
 *   ① 正常路径（200）
 *   ② 鉴权失败（401）
 *   ③ 资源不存在（404）
 *   ④ 参数校验失败（422）
 *   ⑤ 写入接口 + db-verify 联动（POST + SELECT 校验真实落库）
 *
 * 使用步骤（落地新项目时）：
 *   1. 复制本文件为 tests/api/{模块名}.spec.ts（从 examples/ 移出一级目录）
 *   2. 相对路径少一级：`../../setup/...` → `../setup/...`
 *                      `../../../scripts/...` → `../../scripts/...`
 *   3. 把整组 `test.describe.skip` 改成 `test.describe`（默认 skip 避免误跑内网）
 *   4. 替换示例 path（/api/user/...）为项目实际接口路径
 *   5. 替换 db-verify 表名/字段为业务库实际 schema
 *   6. 跑：npx playwright test tests/api/{模块名}.spec.ts
 *
 * 文件落点：
 *   - 本文件位于 tests/api/examples/，由 template.config.json 的 preserve 规则保护
 *   - 落地业务 spec 放在 tests/api/ 根下（reset-for-new-project.ts 会按需清理）
 */

import { test, expect } from '@playwright/test';
import { createPureApi, createAnonymousApi } from '../../setup/api-helpers';
import { assertRowExists, assertRowValue } from '../../setup/db-verify';
import { trackData, flushTrackedData } from '../../setup/track-data';
import { execSync } from 'child_process';
import * as path from 'path';

const TS = Date.now().toString().slice(-6);
const MODULE = 'API 模板';

// 用例完毕后调 record-result 登记结果——不登记会被报告层判 fail
function recordPass(id: string, time: string, actual: string) {
  const script = path.resolve(__dirname, '../../../scripts/record-result.ts');
  execSync(
    `npx tsx "${script}" --id=${id} --status=pass --time=${time} --actual=${JSON.stringify(actual)}`,
    { stdio: 'ignore' },
  );
}

// 整组默认 skip：模板文件不在真实环境跑；落地业务时把 .skip 去掉
test.describe.skip('API 模板 —— 落地时去掉 .skip', () => {
  test.describe.configure({ mode: 'serial' });

  // ────────────────────────────────────────────────────────────
  // ① 正常路径
  // ────────────────────────────────────────────────────────────
  test('TC_API_001 GET 列表接口返回 200 + 字段齐全', async () => {
    const { api, dispose } = await createPureApi('auth/admin.json');

    const resp = await api.req('GET', '/api/user/list', {
      params: { page: 1, size: 10 },
    });

    expect(resp.status()).toBe(200);
    const body = await resp.json();
    expect(body.code).toBe(200);
    expect(Array.isArray(body.data?.records)).toBe(true);

    await dispose();
    recordPass('TC_API_001', '0.3s', '200 OK，返回 records 数组');
  });

  // ────────────────────────────────────────────────────────────
  // ② 鉴权失败（不带 token）
  // ────────────────────────────────────────────────────────────
  test('TC_API_002 未登录访问应返回 401', async () => {
    const { api, dispose } = await createAnonymousApi();

    const resp = await api.req('GET', '/api/user/list');

    // 不同后端可能用 401 或 403，按项目实际调整
    expect([401, 403]).toContain(resp.status());

    await dispose();
    recordPass('TC_API_002', '0.1s', `匿名访问被拒，status=${resp.status()}`);
  });

  // ────────────────────────────────────────────────────────────
  // ③ 资源不存在
  // ────────────────────────────────────────────────────────────
  test('TC_API_003 查询不存在的 ID 应返回 404 或业务码错误', async () => {
    const { api, dispose } = await createPureApi('auth/admin.json');

    const resp = await api.req('GET', '/api/user/detail/999999999');

    // 后端可能返回 404 或 200+code≠200，两种都是合法表达"不存在"
    if (resp.status() === 404) {
      expect(resp.status()).toBe(404);
    } else {
      expect(resp.status()).toBe(200);
      const body = await resp.json();
      expect(body.code).not.toBe(200);
    }

    await dispose();
    recordPass('TC_API_003', '0.2s', `不存在的 ID，status=${resp.status()}`);
  });

  // ────────────────────────────────────────────────────────────
  // ④ 参数校验失败
  // ────────────────────────────────────────────────────────────
  test('TC_API_004 必填字段缺失应返回 422 或业务码错误', async () => {
    const { api, dispose } = await createPureApi('auth/admin.json');

    const resp = await api.req('POST', '/api/user/add', {
      data: {}, // 故意不传任何字段
    });

    // 后端可能用 422 / 400 / 200+code≠200
    const status = resp.status();
    const body = await resp.json().catch(() => ({}));
    expect(
      status === 422 || status === 400 || (status === 200 && body.code !== 200),
    ).toBe(true);

    await dispose();
    recordPass('TC_API_004', '0.2s', `必填缺失被拒，status=${status}`);
  });

  // ────────────────────────────────────────────────────────────
  // ⑤ 写入接口 + db-verify 联动（关键场景，防伪通过）
  // ────────────────────────────────────────────────────────────
  test('TC_API_005 新增用户后 DB 应有记录', async ({}, testInfo) => {
    const { api, dispose } = await createPureApi('auth/admin.json');

    const username = `test_user_FOR_005_TS${TS}`;

    const resp = await api.req('POST', '/api/user/add', {
      data: { username, password: 'Test@123456', nickname: '接口测试' },
    });

    expect(resp.status()).toBe(200);
    const body = await resp.json();
    expect(body.code).toBe(200);

    // ★ 关键：API 返回成功 ≠ 真的写入了数据库
    await assertRowExists('user', { username });
    await assertRowValue('user', { username }, { status: 'active' });

    trackData(testInfo, username, MODULE);
    await dispose();
    recordPass('TC_API_005', '0.5s', `创建用户 ${username} 成功，DB 已落库`);
  });

  test.afterAll(async () => {
    await flushTrackedData();
  });
});
