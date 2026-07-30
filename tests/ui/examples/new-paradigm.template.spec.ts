/**
 * ⭐ UI 测试新范式模板（auto-testing-frontend 子技能样板）
 *
 * 本文件**业务中性**，通过一个虚构的「分类 + 实体」CRUD 场景展示新范式骨架。
 *
 * ─────────────────────────────────────────────────────────────────
 * 新范式核心
 * ─────────────────────────────────────────────────────────────────
 *
 * | 维度              | 新范式（本文件）                                 |
 * |------------------|------------------------------------------------|
 * | 主体数据造在哪    | **每条 test 正文前几行**各自造                   |
 * | 造数据主路径      | **API**（`createPureApi`，不启动浏览器，~0.3s/条）|
 * | 造数据边缘场景    | **UI**（`createApi(browserContext)`，多步向导等）|
 * | 单跑某条用例      | 只造本条主体，立即开跑                          |
 * | 一条造失败的后果  | 只挂本条，其他照常                              |
 *
 * 详细规则见 [tests/CLAUDE.md](../../CLAUDE.md) —「前置数据构造（黄金原则）」
 * 和「每条用例必须独立」7 条强约束。
 *
 * ─────────────────────────────────────────────────────────────────
 * 可直接照抄的结构
 * ─────────────────────────────────────────────────────────────────
 *   · 两段式数据规划注释（下方 §数据规划）
 *   · 数据标识命名：`<业务实体>_FOR_<用例编号>_TS<时间戳>`
 *   · beforeAll 造共用参考数据 + test() 顶部造主体数据
 *   · afterEach 自动截图 + afterAll flushTrackedData + 每条用例 trackData
 *   · recordPass/recordFail 调 record-result 登记（不登记会被报告判 fail）
 *
 * ─────────────────────────────────────────────────────────────────
 * 使用步骤（落地新项目时）
 * ─────────────────────────────────────────────────────────────────
 *   1. 复制本文件到 tests/ui/{模块名}.spec.ts（从 examples/ 移出一级目录）
 *   2. 相对路径少一级：`../../setup/...` → `../setup/...`
 *                      `../../../scripts/...` → `../../scripts/...`
 *   3. 去掉 `test.describe.skip` 的 `.skip`
 *   4. 把虚构 API 路径（/api/category/... /api/entity/...）替换为实际接口
 *   5. 替换 db-verify 表名/字段
 *   6. 替换选择器（getByRole/getByLabel）为实际页面控件
 *   7. 扩展 ApiClient：在 tests/setup/api-helpers.ts 的 ApiClient 类里
 *      新增 createCategory / createEntity / archiveEntity 等业务方法
 *
 * ─────────────────────────────────────────────────────────────────
 * §数据规划（两段式，必须先写注释再写代码）
 * ─────────────────────────────────────────────────────────────────
 *
 * ① 共用参考数据（beforeAll 造一次）：
 *    - sharedCategoryId：测试分类（所有用例的归属分类）
 *
 * ② 用例主体矩阵（每条 test() 正文前几行造）：
 *    | 用例         | 初始状态 | 终态     | 数据标识          | 造数据方式             |
 *    |-------------|---------|---------|------------------|----------------------|
 *    | TC_NEW_001  | 活跃    | 已归档   | ENTITY_FOR_001   | API（createPureApi） |
 *    | TC_NEW_002  | 已归档  | 不变     | ENTITY_FOR_002   | API                  |
 *    | TC_NEW_003  | 已归档  | 活跃     | ENTITY_FOR_003   | API                  |
 *    | TC_NEW_004  | 活跃    | 不变     | ENTITY_FOR_004   | UI（createApi(ctx)） |
 */

import { test, expect } from '@playwright/test';
import * as fs from 'fs';
import * as path from 'path';
// 以下 import 名都是**虚构的业务方法**，落地时需在 api-helpers.ts 的 ApiClient 类里实现
import { createPureApi, createApi } from '../../setup/api-helpers';
import { assertRowValue } from '../../setup/db-verify';
import { trackData, flushTrackedData } from '../../setup/track-data';
import { execSync } from 'child_process';

const MODULE_NAME = '实体管理（模板示例）';
const TS = Date.now().toString().slice(-6);
const SCREENSHOT_DIR = path.resolve(__dirname, '../../../docs/screenshots');

// 主体数据命名：`<业务实体>_FOR_<用例编号>_TS<时间戳>`
const ENTITY_FOR_001 = `ENTITY_FOR_001_TS${TS}`;
const ENTITY_FOR_002 = `ENTITY_FOR_002_TS${TS}`;
const ENTITY_FOR_003 = `ENTITY_FOR_003_TS${TS}`;
const ENTITY_FOR_004 = `ENTITY_FOR_004_TS${TS}`;

function recordPass(id: string, time: string, actual: string) {
  const script = path.resolve(__dirname, '../../../scripts/record-result.ts');
  execSync(
    `npx tsx "${script}" --id=${id} --status=pass --time=${time} --actual=${JSON.stringify(actual)}`,
    { stdio: 'ignore' },
  );
}

test.use({ storageState: 'auth/admin.json' });

test.afterEach(async ({ page }, testInfo) => {
  const match = testInfo.title.match(/^(TC[_-][A-Z0-9_]+)/);
  const tcId = match ? match[1] : testInfo.title.replace(/\s+/g, '_').slice(0, 30);
  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  await page.screenshot({ path: path.join(SCREENSHOT_DIR, `${tcId}.png`), fullPage: false }).catch(() => {});
});

test.afterAll(async () => {
  await flushTrackedData();
});

// 整组默认 skip：模板不在真实环境跑；落地业务时去掉 .skip
test.describe.skip('UI 新范式模板 —— 落地时去掉 .skip', () => {
  let sharedCategoryId: string;

  // ─────────────────────────────────────────────────────────────
  // 共用参考数据：所有用例都依赖 → beforeAll 造一次
  // ─────────────────────────────────────────────────────────────
  test.beforeAll(async () => {
    const { api, dispose } = await createPureApi('auth/admin.json');
    // @ts-expect-error: createCategory 是虚构示例方法，落地时在 ApiClient 类里实现
    sharedCategoryId = await api.createCategory({
      name: `测试分类_TS${TS}`,
      code: `CAT_TS${TS}`,
    });
    await dispose();
  });

  // ─────────────────────────────────────────────────────────────
  // TC_NEW_001：主体初始=活跃，被测动作=归档
  // ─────────────────────────────────────────────────────────────
  test('TC_NEW_001 活跃→归档 单条成功', async ({ page }, testInfo) => {
    // ① 主体数据：本条用例独占，test 顶部造 —— 单跑也能跑通
    const { api, dispose } = await createPureApi('auth/admin.json');
    // @ts-expect-error: createEntity 虚构方法
    await api.createEntity({
      name: ENTITY_FOR_001,
      categoryId: sharedCategoryId,
    });
    await dispose();

    // ② 被测动作：走 UI
    await page.goto('/entity/list');
    await page.getByPlaceholder('请输入名称').fill(ENTITY_FOR_001);
    await page.getByRole('button', { name: '查询' }).click();
    await page.waitForResponse(r => r.url().includes('/api/entity')).catch(() => {});

    const row = page.locator('.ant-table-tbody .ant-table-row').first();
    await row.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: /归\s*档/ }).click();
    await page.getByRole('button', { name: /确\s*定/ }).click();
    await page.waitForResponse(r =>
      r.url().includes('/api/entity') && r.request().method() === 'POST'
    ).catch(() => {});

    // ③ 断言双层：UI 看到 + DB 查到
    await expect(page.getByText(/操作成功|归档成功/)).toBeVisible();
    await assertRowValue('entity', { name: ENTITY_FOR_001 }, { archive_status: 'YES' });

    trackData(testInfo, ENTITY_FOR_001, MODULE_NAME);
    recordPass('TC_NEW_001', '2.1s', '归档成功，DB archive_status=YES');
  });

  // ─────────────────────────────────────────────────────────────
  // TC_NEW_002：主体初始=已归档（test 顶部造完立即推到归档态）
  // ─────────────────────────────────────────────────────────────
  test('TC_NEW_002 已归档列表正确展示', async ({ page }, testInfo) => {
    const { api, dispose } = await createPureApi('auth/admin.json');
    // @ts-expect-error: createEntity + archiveEntity 虚构方法
    const id = await api.createEntity({ name: ENTITY_FOR_002, categoryId: sharedCategoryId });
    // @ts-expect-error
    await api.archiveEntity(id);
    await dispose();

    await page.goto('/entity/archived');
    await page.getByPlaceholder('请输入名称').fill(ENTITY_FOR_002);
    await page.getByRole('button', { name: '查询' }).click();

    const row = page.locator('.ant-table-tbody .ant-table-row').first();
    await row.waitFor({ state: 'visible' });

    const count = await page.locator('.ant-table-tbody .ant-table-row').count();
    expect(count).toBeGreaterThanOrEqual(1);

    trackData(testInfo, ENTITY_FOR_002, MODULE_NAME);
    recordPass('TC_NEW_002', '1.3s', '已归档列表正确展示目标记录');
  });

  // ─────────────────────────────────────────────────────────────
  // TC_NEW_003：主体初始=已归档，被测动作=取消归档
  // ─────────────────────────────────────────────────────────────
  test('TC_NEW_003 已归档→活跃 取消归档成功', async ({ page }, testInfo) => {
    const { api, dispose } = await createPureApi('auth/admin.json');
    // @ts-expect-error: createEntity + archiveEntity 虚构方法
    const id = await api.createEntity({ name: ENTITY_FOR_003, categoryId: sharedCategoryId });
    // @ts-expect-error
    await api.archiveEntity(id);
    await dispose();

    await page.goto('/entity/archived');
    await page.getByPlaceholder('请输入名称').fill(ENTITY_FOR_003);
    await page.getByRole('button', { name: '查询' }).click();

    const row = page.locator('.ant-table-tbody .ant-table-row').first();
    await row.locator('input[type="checkbox"]').check();
    await page.getByRole('button', { name: /取消归档/ }).click();
    await page.getByRole('button', { name: /确\s*定/ }).click();
    await page.waitForResponse(r => r.url().includes('/api/entity')).catch(() => {});

    await expect(page.getByText(/操作成功|取消归档成功/)).toBeVisible();
    await assertRowValue('entity', { name: ENTITY_FOR_003 }, { archive_status: 'NO' });

    trackData(testInfo, ENTITY_FOR_003, MODULE_NAME);
    recordPass('TC_NEW_003', '2.4s', '取消归档成功，DB archive_status=NO');
  });

  // ─────────────────────────────────────────────────────────────
  // TC_NEW_004：UI 造数据边缘场景（必须走 UI 点击完成的前置）
  //   适用条件：前置必须通过多步向导 / 依赖 JS 生成 CSRF / 字段值由运行时计算等，
  //   API 构造不出来时使用。用 createApi(browserContext) 让同一浏览器
  //   context 既能 UI 点击，又能用 ApiClient 反查（如查生成的 ID）。
  // ─────────────────────────────────────────────────────────────
  test('TC_NEW_004 UI 造数据（多步向导场景）', async ({ browser, page }, testInfo) => {
    // 独立浏览器 context 做前置，避免污染主 page 的 storageState
    const prepCtx = await browser.newContext({ storageState: 'auth/admin.json' });
    const prepPage = await prepCtx.newPage();

    // UI 多步向导造数据（假设字段间有运行时 JS 计算，无法直接 POST）
    await prepPage.goto('/entity/create-wizard');
    await prepPage.getByLabel('名称').fill(ENTITY_FOR_004);
    await prepPage.getByRole('button', { name: '下一步' }).click();
    await prepPage.getByRole('button', { name: '下一步' }).click();
    await prepPage.getByRole('button', { name: '完成' }).click();
    await prepPage.waitForResponse(r => r.url().includes('/api/entity')).catch(() => {});

    // 同一 context 发 API 反查 ID —— createApi(ctx) 的典型用法
    const api = createApi(prepCtx);
    // @ts-expect-error: findEntityByName 虚构方法（落地时在 ApiClient 类里实现）
    const entityId = await api.findEntityByName(ENTITY_FOR_004);
    await prepCtx.close();

    // 被测动作：走主 page（干净的 storageState）
    await page.goto(`/entity/detail/${entityId}`);
    await expect(page.getByText(ENTITY_FOR_004)).toBeVisible();

    trackData(testInfo, ENTITY_FOR_004, MODULE_NAME);
    recordPass('TC_NEW_004', '4.5s', 'UI 多步向导造数据 + API 反查 ID + 详情展示正常');
  });
});
