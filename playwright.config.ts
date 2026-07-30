import { defineConfig, devices } from '@playwright/test';
import { projectConfig } from './project.config';
import './tests/setup/db-verify-executor';

export default defineConfig({
  testDir: './tests',
  testMatch: /.*\.(spec|test|setup)\.ts/,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,   // 本地失败即失败，CI 保留 1 次重试消化抖动
  workers: 1,          // 串行执行，用例间有数据依赖
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ['./scripts/report-generator.ts'],
  ],
  use: {
    baseURL: projectConfig.project.url,   // 唯一配置来源：project.config.ts
    actionTimeout: 10000,                 // 所有 click/fill 超时统一 10s
    navigationTimeout: 30000,
    trace: 'retain-on-failure',   // 失败用例保留 trace.zip,供 extract-trace-frames 抽帧到 docs/screenshots/.steps/
    headless: false,
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
});
