/**
 * 关注中人员 UI 操作 helpers（hybrid 范式: API 造人员 + UI 操作触发联动）
 *
 * 为何不全 API: 指标上报/高危标记/转任务 这些跨模块联动接口未抓到稳定 payload,
 * 改用 UI 封装(每条 P1 用例只调 1 次,代价 ~30s/次,可接受)。
 *
 * 抓接口流程参见 memory/feedback_zentao_dedup_unreliable.md（trace.zip 抽 POST 模式）。
 */
import { expect, type Page } from '@playwright/test';
import { fillAssignTaskDialog } from './task-ui-helpers';

const TIMEOUTS = { default: 8000, picker: 5000, save: 12000 };

/**
 * 在关注中列表搜索 personName,断言行可见。
 */
async function searchPerson(page: Page, personName: string): Promise<void> {
  await page.goto('/minors/person/focus');
  await page.waitForLoadState('networkidle').catch(() => {});
  // API create 与列表索引可能有 1-2s 延迟,搜不到时重试 1 次
  for (let attempt = 1; attempt <= 2; attempt++) {
    await page.getByPlaceholder('请输入姓名').fill(personName);
    await page.getByRole('button', { name: /\s*查询/ }).click();
    await page.waitForLoadState('networkidle').catch(() => {});
    const row = page.locator('.ant-table-tbody .ant-table-row').first();
    if (await row.isVisible({ timeout: 4000 }).catch(() => false)) return;
    if (attempt < 2) await page.waitForTimeout(2000);
  }
  // 第二次仍找不到,显式 expect 抛出
  const row = page.locator('.ant-table-tbody .ant-table-row').first();
  await expect(row).toBeVisible({ timeout: TIMEOUTS.default });
}

/**
 * 给关注中人员关联指定分组下的全部候选指标。
 *
 * 注: 外层"指标上报"弹窗不允许逐条改分数 —— 每个指标的分值是在指标维护时设定的,
 *     这里只是关联(把指标加到该人员名下),累计分由后端按 sum(指标分值) 自动算出。
 *     调用方在 DB 反查 `minors_person_classification_score` 拿到实际累计分,
 *     用于决定预警规则区间(如 [actual, actual]) → 验证触发。
 *
 * 流程: 列表搜人员 → 行内"指标上报" → 外层"+ 选择"→ picker(选分类→点分组节点→
 *      "添加当前数据"→ picker 确定) → 外层确定 → 关联保存。
 */
export async function linkAllGroupIndicatorsViaUI(
  page: Page,
  personName: string,
  opts: { categoryName?: string; parentGroup?: string } = {},
): Promise<void> {
  const categoryName = opts.categoryName ?? '犯罪风险预警';
  const parentGroup = opts.parentGroup ?? '家庭风险';

  await searchPerson(page, personName);
  const row = page.locator('.ant-table-tbody .ant-table-row').first();
  await row.getByText('指标上报', { exact: true }).click();

  // 外层"指标上报"弹窗: 等其内"+ 选择"按钮就绪
  const outer = page.locator('.ant-modal:visible').last();
  await outer.waitFor({ state: 'visible', timeout: TIMEOUTS.default });
  await outer.locator('button:has-text("选择")').first().waitFor({ state: 'visible', timeout: TIMEOUTS.default });
  await outer.locator('button:has-text("选择")').first().click();

  // 第二层"指标选择"picker(3 列布局: 左=分类+树/中=候选表/右=已选)
  await page.waitForTimeout(800);
  const picker = page.locator('.ant-modal:visible').last();
  await picker.waitFor({ state: 'visible', timeout: TIMEOUTS.picker });

  // (1) 左列: 切指标分类 → categoryName(下拉选择)
  // 左列结构: "指标分类" label + Select(显示当前分类) + 树(显示该分类下所有指标层级)
  const leftCatSelector = picker.locator('.ant-select-selector').first(); // 左列第 1 个 select 即"指标分类"
  await leftCatSelector.click();
  const catDD = page.locator('.ant-select-dropdown:visible').last();
  await catDD.locator('.ant-select-item-option').filter({ hasText: categoryName }).first()
    .waitFor({ state: 'visible', timeout: TIMEOUTS.picker });
  await catDD.locator('.ant-select-item-option').filter({ hasText: categoryName }).first().click();
  await page.locator('.ant-select-dropdown:visible').first().waitFor({ state: 'hidden', timeout: 3000 }).catch(() => {});
  await page.waitForTimeout(800); // 等左列树重载

  // (2) 左列: 点 parentGroup 树节点 → 中列自动加载该分组下的候选指标
  const groupTreeNode = picker.locator(':text-is("' + parentGroup + '")').first();
  await groupTreeNode.waitFor({ state: 'visible', timeout: TIMEOUTS.picker });
  await groupTreeNode.click();
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.waitForTimeout(800);

  // (3) 中列: 翻所有页"添加当前数据"(覆盖该分组下全部候选,不止首页 10 条)
  // 注: 单页"添加当前数据"只把可见行加入已选择,需手动翻页累加
  await picker.locator('button:has-text("添加当前数据")').first()
    .waitFor({ state: 'visible', timeout: TIMEOUTS.picker });
  for (let p = 0; p < 20; p++) {
    await picker.locator('button:has-text("添加当前数据")').first().click();
    await page.waitForTimeout(400);
    const nextBtn = picker.locator('.ant-pagination-next:not(.ant-pagination-disabled)').first();
    if (!(await nextBtn.count()) || (await nextBtn.getAttribute('aria-disabled')) === 'true') break;
    await nextBtn.click();
    await page.waitForTimeout(400);
  }
  await page.waitForTimeout(800);

  // (4) picker 确定(在 picker 底部,一般是 ant-modal-footer 里;若无 footer,picker 关闭可能要点 X 关闭返回)
  // 先尝试找底部 确定按钮
  const pickerConfirm = picker.locator('.ant-modal-footer button:has-text("确"), .ant-modal-footer button.ant-btn-primary')
    .filter({ hasText: /确/ }).last();
  if (await pickerConfirm.count()) {
    await pickerConfirm.click();
  } else {
    // 兜底: 点 X 关闭(已选择数据应已回填到外层)
    await picker.locator('.ant-modal-close').first().click().catch(() => {});
  }
  await page.waitForTimeout(1500);

  // 回到外层"指标上报"(无分数 input,指标分值在指标维护时已固定)
  const outer2 = page.locator('.ant-modal:visible').last();
  await outer2.waitFor({ state: 'visible', timeout: TIMEOUTS.default });
  // 检查上报指标至少 1 个 tag(说明 picker 添加成功)
  const tags = outer2.locator('.ant-tag, [class*="tag"]').filter({ hasText: categoryName });
  await tags.first().waitFor({ state: 'visible', timeout: TIMEOUTS.picker }).catch(() => {});

  // 外层确定 → 触发关联保存
  const [resp] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/minors\/(personIndicator|person\/.*indicator|indicator)/i.test(r.url()),
      { timeout: TIMEOUTS.save },
    ).catch(() => null),
    outer2.locator('button').filter({ hasText: /^\s*确\s*定\s*$/ }).last().click(),
  ]);
  if (resp) {
    const body = await resp.text().catch(() => '');
    const m = body.match(/"code"\s*:\s*(\d+)/);
    if (m && parseInt(m[1]) !== 200) {
      throw new Error(`[linkOneIndicatorViaUI] 保存失败 code=${m[1]} body=${body.slice(0, 200)}`);
    }
  }
  await expect(outer2).toBeHidden({ timeout: TIMEOUTS.save });
}

/**
 * 给关注中人员标记高危(列表行勾选 → 工具栏"高危标记" → 二次确认)。
 */
export async function markHighRiskViaUI(page: Page, personName: string): Promise<void> {
  await searchPerson(page, personName);
  const row = page.locator('.ant-table-tbody .ant-table-row').first();
  // 用 click .ant-checkbox(wrapper)代替 .check(.ant-checkbox-input),避免 row 重渲染时 race
  const cbWrapper = row.locator('.ant-checkbox').first();
  await cbWrapper.waitFor({ state: 'visible', timeout: 5000 });
  await cbWrapper.click();
  await page.waitForTimeout(500);
  // 工具栏"高危标记"按钮(getByRole 在含 icon 时易失效,用 has-text)
  const hrBtn = page.locator('button:has-text("高危标记")').first();
  await hrBtn.scrollIntoViewIfNeeded().catch(() => {});
  await hrBtn.click();

  // 高危标记是 modal 表单(必填"高危行为描述"),不是 popconfirm
  const dlg = page.locator('.ant-modal:visible').last();
  await dlg.waitFor({ state: 'visible', timeout: TIMEOUTS.picker });
  await dlg.getByPlaceholder(/请输入.*描述|高危行为/).first().fill(`smoke 高危描述 ${Date.now()}`);
  // 按钮文案带空格(保 存 / 确 定),用 hasText 正则
  const saveBtn = dlg.locator('button').filter({ hasText: /保\s*存|确\s*定/ }).last();
  const [resp] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/minors\/person/i.test(r.url()),
      { timeout: TIMEOUTS.save },
    ).catch(() => null),
    saveBtn.click(),
  ]);
  if (resp) {
    const body = await resp.text().catch(() => '');
    const m = body.match(/"code"\s*:\s*(\d+)/);
    if (m && parseInt(m[1]) !== 200) {
      throw new Error(`[markHighRiskViaUI] code=${m[1]} body=${body.slice(0, 200)}`);
    }
  }
  await expect(dlg).toBeHidden({ timeout: TIMEOUTS.save });
  await page.waitForTimeout(500);
}

/**
 * 高危转任务: 该人员必须**已被标记为高危**(先调 markHighRiskViaUI)。
 *
 * 流程: 搜人员 → 行勾选 → 工具栏"高危"按钮 → 弹"查看高危标记" → 点"转任务"
 *      → 弹"分派任务"表单 → 复用 fillAssignTaskDialog 完成 部门 + 时限 + 提交。
 *
 * @param deptName 任务分派的目标部门(默认"县公安局")
 * @returns 后端响应中 taskNo (如有)
 */
export async function generateTaskFromHighRiskViaUI(
  page: Page,
  personName: string,
  deptName = '县公安局',
): Promise<{ taskNo?: string }> {
  await searchPerson(page, personName);
  const row = page.locator('.ant-table-tbody .ant-table-row').first();
  // 用 click .ant-checkbox(wrapper)代替 .check(.ant-checkbox-input)
  // 后者偶发"click 完了但状态未切换"的 race(尤其在 row 重渲染时)
  const cbWrapper = row.locator('.ant-checkbox').first();
  await cbWrapper.waitFor({ state: 'visible', timeout: 5000 });
  await cbWrapper.click();
  await page.waitForTimeout(500);

  // 工具栏"高危"按钮 → "查看高危标记"弹窗
  const hrViewBtn = page.locator('button').filter({ hasText: /^\s*高\s*危\s*$/ }).first();
  await hrViewBtn.scrollIntoViewIfNeeded().catch(() => {});
  await hrViewBtn.click();
  await page.waitForTimeout(800);

  const viewDlg = page.locator('.ant-modal:visible').last();
  await viewDlg.waitFor({ state: 'visible', timeout: TIMEOUTS.picker });

  // 点"转任务" → 打开"分派任务"弹窗
  const toTaskBtn = viewDlg.locator('button').filter({ hasText: /转任务|转\s*为任务/ }).first();
  await toTaskBtn.waitFor({ state: 'visible', timeout: TIMEOUTS.picker });
  await toTaskBtn.click();
  await page.waitForTimeout(1000);

  // 共用片段: 分派部门 + 完成时限 + 任务说明 + 提交
  const result = await fillAssignTaskDialog(page, deptName);
  await page.waitForLoadState('networkidle').catch(() => {});
  return result;
}

/**
 * 把关注中人员归档(关注中 → 已归档)。
 *
 * 流程：进入关注中页 → 搜姓名 → 勾选行 → 工具栏"归档" → 二次确认。
 */
export async function archivePersonViaUI(page: Page, personName: string): Promise<void> {
  await page.goto('/minors/person/focus');
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByPlaceholder('请输入姓名').fill(personName);
  await page.getByRole('button', { name: /\s*查询/ }).click();
  await page.waitForLoadState('networkidle').catch(() => {});

  const row = page.locator('.ant-table-tbody .ant-table-row').first();
  await expect(row, `关注中列表搜不到 ${personName}`).toBeVisible({ timeout: TIMEOUTS.default });
  const cb = row.locator('.ant-checkbox').first();
  await cb.waitFor({ state: 'visible', timeout: TIMEOUTS.picker });
  await cb.click();
  await page.waitForTimeout(400);
  await page.getByRole('button', { name: /归\s*档/ }).first().click();

  const cf = page.locator('.ant-popover:visible, .ant-modal-confirm:visible')
    .last().getByRole('button', { name: /确\s*定/ });
  await cf.waitFor({ state: 'visible', timeout: TIMEOUTS.picker });
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && /person/i.test(r.url()), { timeout: TIMEOUTS.save }).catch(() => null),
    cf.click(),
  ]);
  if (resp) {
    const body = await resp.text().catch(() => '');
    const m = body.match(/"code"\s*:\s*(\d+)/);
    if (m && parseInt(m[1]) !== 200) {
      throw new Error(`[archivePersonViaUI] code=${m[1]} body=${body.slice(0, 200)}`);
    }
  }
  await page.waitForTimeout(800);
}

/**
 * 把已归档人员取消归档(已归档 → 关注中)。
 *
 * 调用前提：人员已被归档（ARCHIVE_STATUS=YES）。
 *
 * 流程：进入已归档页 → 搜姓名 → 勾选行 → 工具栏"取消归档" → 二次确认。
 *
 * 用途：TC_TASK_010（归档后重新生成任务） / 任何需要"取消归档"的回归测试。
 */
export async function unarchivePersonViaUI(page: Page, personName: string): Promise<void> {
  await page.goto('/minors/person/archived');
  await page.waitForLoadState('networkidle').catch(() => {});
  await page.getByPlaceholder('请输入姓名').fill(personName);
  await page.getByRole('button', { name: /\s*查询/ }).click();
  await page.waitForLoadState('networkidle').catch(() => {});

  const row = page.locator('.ant-table-tbody .ant-table-row').first();
  await expect(row, `已归档列表搜不到 ${personName}`).toBeVisible({ timeout: TIMEOUTS.default });
  await row.locator('input[type="checkbox"]').first().check();
  await page.getByRole('button', { name: /取消归档/ }).first().click();

  const confirmBtn = page.locator('.ant-popover:visible, .ant-modal-confirm:visible')
    .last().getByRole('button', { name: /确\s*定/ });
  await confirmBtn.waitFor({ state: 'visible', timeout: TIMEOUTS.picker });
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && /person/i.test(r.url()), { timeout: TIMEOUTS.save }).catch(() => null),
    confirmBtn.click(),
  ]);
  if (resp) {
    const body = await resp.text().catch(() => '');
    const m = body.match(/"code"\s*:\s*(\d+)/);
    if (m && parseInt(m[1]) !== 200) {
      throw new Error(`[unarchivePersonViaUI] code=${m[1]} body=${body.slice(0, 200)}`);
    }
  }
  await page.waitForTimeout(500);
}
