/**
 * 认证初始化脚本
 * 从 project.config.ts 读取账号列表，自动登录并保存各角色 session
 *
 * 执行方式：
 *   npx playwright test tests/setup/auth.setup.ts --project=chromium
 *
 * 何时重新执行：
 *   - 首次使用
 *   - 执行过程中出现跳转到登录页 / 未授权报错（session 过期）
 */

import { test as setup } from '@playwright/test';
import * as fs from 'fs';
import { projectConfig } from '../../project.config';

const BASE_URL = projectConfig.project.url;

for (const account of projectConfig.accounts) {
  // session 已存在则不注册该条 setup —— Playwright 不会启动 page fixture，窗口完全不开
  // 强制刷新：rm auth/<role>.json 后再跑
  if (fs.existsSync(account.file)) continue;

  setup(`登录并保存 session：${account.username}（${account.role}）`, async ({ page }) => {
    await page.goto(`${BASE_URL}/login`);

    // 账号输入框（ant-design 登录页：id=form_item_account / placeholder=请输入账号）
    await page.getByPlaceholder('请输入账号').fill(account.username);

    // 密码输入框（id=form_item_password / placeholder=请输入密码）
    await page.getByPlaceholder('请输入密码').fill(account.password);

    // 登录按钮（文本带空格：登 录）
    await page.getByRole('button', { name: /登\s*录/ }).click();

    // 等待跳转离开登录页
    await page.waitForURL(url => !url.toString().includes('/login'), { timeout: 15000 });

    // 保存 session
    await page.context().storageState({ path: account.file });
    console.log(`✅ session 已保存：${account.file}（${account.role}）`);
  });
}
