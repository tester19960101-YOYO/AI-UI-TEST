/**
 * 任务管理 UI 操作 helpers
 *
 * 共用片段, 被两类调用方使用:
 *   1) 任务管理.spec.ts 的 generateOneTask: 处理中页 → 生成任务 → 候选 → 分派
 *      → "生成并分派"弹窗 (本文件覆盖)
 *   2) person-ui-helpers.ts 的 generateTaskFromHighRiskViaUI: 高危标记 → 查看
 *      → 转任务 → 同样的"分派任务"弹窗 (本文件覆盖)
 *
 * 进入 assign dialog 之前的路径不同, 但 dialog 内部一致 (分派部门 + 完成时限 + 任务说明)。
 */
import { expect, type Page } from '@playwright/test';

/**
 * 在已打开的「组织选择」picker 中选指定部门。
 *
 * 双策略(顺序敏感):
 *   1) 中列翻页查找(默认 10 条/页,翻 20 页 ≈ 200 条 = 全部部门),不点左侧树
 *   2) 兜底: 若中列翻完没找到,清空树选择 → 点左侧树根节点重新加载 → 翻页
 *
 * 注: 左列树点叶子节点(如"县公安局")会让中列变 0(因 leaf 无下级),
 *     所以 middle pagination 优先, tree 不主动点。
 */
export async function selectDeptViaPicker(page: Page, deptName: string): Promise<void> {
  const picker = page.locator('.ant-modal:visible').filter({ hasText: '组织选择' });
  await expect(picker).toBeVisible({ timeout: 5000 });

  const targetRow = picker.locator('.ant-table-tbody .ant-table-row').filter({ hasText: deptName }).first();

  // 策略 1: 中列翻页(20 页 = 200 条,覆盖大型组织树)
  for (let p = 0; p < 20; p++) {
    if (await targetRow.isVisible({ timeout: 800 }).catch(() => false)) break;
    const nextBtn = picker.locator('.ant-pagination-next:not(.ant-pagination-disabled)').first();
    if (!(await nextBtn.count()) || (await nextBtn.getAttribute('aria-disabled')) === 'true') break;
    await nextBtn.click();
    await page.waitForTimeout(300);
  }

  // 策略 2: 若中列翻完没找到,试点左列树根节点(顶级"杜尔伯特...县")让中列重新装全量再翻
  if (!(await targetRow.isVisible({ timeout: 500 }).catch(() => false))) {
    const rootNode = picker.locator('.ant-tree-node-content-wrapper, .ant-tree-treenode').first();
    if (await rootNode.isVisible({ timeout: 1000 }).catch(() => false)) {
      await rootNode.click();
      await page.waitForTimeout(800);
      for (let p = 0; p < 20; p++) {
        if (await targetRow.isVisible({ timeout: 800 }).catch(() => false)) break;
        const nextBtn = picker.locator('.ant-pagination-next:not(.ant-pagination-disabled)').first();
        if (!(await nextBtn.count()) || (await nextBtn.getAttribute('aria-disabled')) === 'true') break;
        await nextBtn.click();
        await page.waitForTimeout(300);
      }
    }
  }

  await targetRow.scrollIntoViewIfNeeded().catch(() => {});
  await targetRow.locator('button, .anticon-plus').first().click();
  await page.waitForTimeout(300);
  await picker.locator('.ant-modal-footer').getByRole('button', { name: /确\s*定/ }).click();
  await expect(picker).toBeHidden({ timeout: 5000 });
}

/**
 * 在已打开的"分派任务"弹窗里填: 分派部门 picker + 完成时限 today + 任务说明 → 提交。
 *
 * 调用前提: 弹窗已打开 (任一进入路径都行, 由调用方负责进入弹窗)
 *
 * @param dlgTitleRegex 用于定位弹窗的标题正则。默认匹配"生成并分派"或"分派任务"或"转任务"。
 * @returns 后端响应中提取的 taskNo (如有)
 */
export async function fillAssignTaskDialog(
  page: Page,
  deptName: string,
  opts: { dlgTitleRegex?: RegExp; descText?: string } = {},
): Promise<{ taskNo?: string }> {
  const titleRegex = opts.dlgTitleRegex ?? /生成并分派|分派任务|转任务/;
  const assignDlg = page.locator('.ant-modal:visible').filter({ hasText: titleRegex }).last();
  await expect(assignDlg).toBeVisible({ timeout: 5000 });

  // 点「+ 选择」开 部门 picker → 选目标部门
  await assignDlg.getByRole('button', { name: /选\s*择/ }).click();
  await selectDeptViaPicker(page, deptName);

  // 完成时限 DatePicker
  const dateInput = assignDlg.getByPlaceholder(/请选择.*完成时限|时限|完成时间/).first();
  await dateInput.click();
  await page.waitForTimeout(500);
  const todayLink = page.locator(
    '.ant-picker-today-btn, .ant-picker-now-btn, a:has-text("今"):has-text("日"), a:has-text("今天")',
  ).first();
  if (await todayLink.isVisible({ timeout: 1000 }).catch(() => false)) {
    await todayLink.click();
  } else {
    const dateCell = page.locator('.ant-picker-cell:not(.ant-picker-cell-disabled).ant-picker-cell-in-view').first();
    await dateCell.click();
  }
  await page.waitForTimeout(300);

  // 任务说明(可选,有些场景已自动带入高危描述)
  const descArea = assignDlg.getByPlaceholder(/请输入.*任务.*说明|任务说明|任务描述/).first();
  if (await descArea.count()) {
    const existing = await descArea.inputValue().catch(() => '');
    if (!existing.trim() && opts.descText) {
      await descArea.fill(opts.descText);
    }
  }

  // 提交
  const [resp] = await Promise.all([
    page.waitForResponse(
      (r) => r.request().method() === 'POST' && /task/i.test(r.url()),
      { timeout: 15000 },
    ).catch(() => null),
    assignDlg.locator('.ant-modal-footer').getByRole('button', { name: /确\s*定|保\s*存/ }).click(),
  ]);
  let taskNo: string | undefined;
  if (resp) {
    const body = await resp.text().catch(() => '');
    const m = body.match(/"code"\s*:\s*(\d+)/);
    if (m && parseInt(m[1]) !== 200) {
      throw new Error(`[fillAssignTaskDialog] 提交失败 code=${m[1]} body=${body.slice(0, 200)}`);
    }
    const taskNoM = body.match(/"taskNo"\s*:\s*"([^"]+)"/);
    taskNo = taskNoM?.[1];
  }
  await expect(assignDlg).toBeHidden({ timeout: 8000 });
  return { taskNo };
}

/**
 * 在"处理中"列表点第一行的 更多 ▼ → 结束/终止/完成 → 二次确认，把该任务变为已完成。
 *
 * 调用前提：调用方需保证处理中列表至少有 1 条任务（typically 先 generateOneTask）。
 *
 * 用途：TC_DONE_006 / TC_DONE_009 / 任何需要"已完成列表至少 1 条"前置的用例。
 *
 * @returns 后端响应状态码（200 = 成功）
 */
export async function finishFirstProcessingTaskViaUI(page: Page): Promise<{ status: number | null }> {
  await page.goto('/minors/task/manage/processing');
  await page.waitForLoadState('networkidle').catch(() => {});

  const firstRow = page.locator('.ant-table-tbody .ant-table-row').first();
  await expect(firstRow, '处理中列表为空，无法结束任务').toBeVisible({ timeout: 5000 });

  // 操作列「更多 ▼」展开 → 找「结束」/「完成」/「终止」
  await firstRow.getByText(/更\s*多/).first().click();
  await page.waitForTimeout(300);
  const endBtn = page.locator('.ant-dropdown:visible:not(.ant-dropdown-hidden)')
    .getByText(/终\s*止|结\s*束|完\s*成/, { exact: false }).first();
  await endBtn.click();

  // 二次确认
  const confirmBtn = page.locator('.ant-popover:visible, .ant-modal-confirm:visible')
    .last().getByRole('button', { name: /确\s*定/ });
  await confirmBtn.waitFor({ state: 'visible', timeout: 5000 });
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST' && /task/i.test(r.url()), { timeout: 10000 }).catch(() => null),
    confirmBtn.click(),
  ]);
  await page.waitForTimeout(800);
  return { status: resp?.status() ?? null };
}
