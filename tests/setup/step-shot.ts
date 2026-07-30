/**
 * 步骤截图 + 公共 afterEach + 错误自动捕获(零侵入)
 *
 * 用法(spec 顶部一行):
 *   import { stepShot, setupCommonAfterEach } from '../setup/step-shot';
 *   setupCommonAfterEach(test);
 *
 * 三层截图:
 *   ① 主图(默认必有,setupCommonAfterEach 自动截)
 *      路径: docs/screenshots/<TC_ID>.png
 *      时机: afterEach,等 networkidle + animations 关闭
 *
 *   ② 错误帧(零侵入自动捕获,本文件实现)
 *      路径: docs/screenshots/.steps/<TC_ID>/auto-error.png
 *      触发: DOM 出现 .ant-form-item-explain-error / .ant-message-error / .ant-notification-notice-error
 *      用途: 校验类用例的红字证据,主图截到列表页时不丢失校验现场
 *
 *   ③ 手动埋点帧(按需,stepShot 函数)
 *      路径: docs/screenshots/.steps/<TC_ID>/NN-<label>.png
 *      用途: 关键测试值的填入瞬间(如未来日期 / 超长字符)
 *
 * 通过用例:afterEach 自动 rm -rf .steps/<TC_ID>/ 全清
 * 失败用例:全部保留作 bug 证据
 */

import * as fs from 'fs';
import * as path from 'path';
import type { Page, TestInfo } from '@playwright/test';
import type { test as baseTest } from '@playwright/test';

export const SCREENSHOT_DIR = path.resolve(__dirname, '../../docs/screenshots');
export const STEP_SHOT_BASE = path.join(SCREENSHOT_DIR, '.steps');

const ERROR_SELECTORS = [
  '.ant-form-item-explain-error',
  '.ant-message-error',
  '.ant-notification-notice-error',
];

const stepCounter = new Map<string, number>();
const errorFired = new Set<string>();   // 同一用例只自动截 1 张错误帧
const inflightCaptures = new Map<string, Promise<void>>();   // afterEach 清理前等异步 capture 完成

function extractTcId(testInfo: TestInfo): string {
  const m = testInfo.title.match(/^(TC[_-][A-Z0-9_]+)/);
  return m ? m[1] : testInfo.title.replace(/\s+/g, '_').slice(0, 30);
}

function shotKey(testInfo: TestInfo): string {
  return `${testInfo.testId}::${testInfo.retry}`;
}

function nextSeq(testInfo: TestInfo): string {
  const key = shotKey(testInfo);
  const n = (stepCounter.get(key) ?? 0) + 1;
  stepCounter.set(key, n);
  return String(n).padStart(2, '0');
}

function stepDir(testInfo: TestInfo): string {
  const tcId = extractTcId(testInfo);
  const suffix = testInfo.retry > 0 ? `__retry${testInfo.retry}` : '';
  return path.join(STEP_SHOT_BASE, `${tcId}${suffix}`);
}

/**
 * 在用例关键节点截一张步骤帧(整页 fullPage,等动画稳定)。
 * 通过用例时 afterEach 自动清理,失败用例时保留作 bug 证据。
 *
 * 仅在"主图无法表达失败原因"时埋:关键测试值的填入瞬间(如未来日期 / 超长字符)。
 * 校验红字 / 错误 toast 由 setupCommonAfterEach 自动捕获,无需手动埋。
 */
export async function stepShot(page: Page, testInfo: TestInfo, label: string): Promise<void> {
  if (page.isClosed()) return;
  const dir = stepDir(testInfo);
  fs.mkdirSync(dir, { recursive: true });
  const seq = nextSeq(testInfo);
  const safeLabel = label.replace(/[^\w一-龥-]/g, '_').slice(0, 50);
  await page.waitForTimeout(150).catch(() => {});
  if (page.isClosed()) return;
  await page
    .screenshot({
      path: path.join(dir, `${seq}-${safeLabel}.png`),
      fullPage: true,
      animations: 'disabled',
      timeout: 5000,
    })
    .catch(() => {});
}

/**
 * 在 page 上注入 MutationObserver,监听错误样式出现 → 触发 Node 端截图。
 * exposeBinding 把 Node 函数暴露给 DOM,DOM 端 MutationObserver 触发时调用。
 */
async function attachErrorAutoCapture(page: Page, testInfo: TestInfo): Promise<void> {
  const key = shotKey(testInfo);
  try {
    await page.exposeBinding('__autoErrorShot', async () => {
      if (errorFired.has(key)) return;   // 同一用例只截 1 张
      if (page.isClosed()) return;
      errorFired.add(key);
      // 注册 inflight,让 afterEach 知道有异步任务要等
      const promise = (async () => {
        if (page.isClosed()) return;
        const dir = stepDir(testInfo);
        fs.mkdirSync(dir, { recursive: true });
        // 等 toast 进入动画完成(短)+ 等表单错误滚动到位
        await page.waitForTimeout(80).catch(() => {});
        if (page.isClosed()) return;
        await page
          .screenshot({
            path: path.join(dir, `auto-error.png`),
            fullPage: true,
            animations: 'disabled',
            timeout: 5000,
          })
          .catch(() => {});
      })();
      inflightCaptures.set(key, promise);
      await promise;
    });
  } catch {
    // exposeBinding 在同一 page 重复注册会报错,忽略
  }

  // addInitScript 对未来 navigation 生效;同时立即 evaluate 注入到当前页面状态
  // DOM 端:监听到错误样式 → 把第一个匹配元素 scrollIntoView({block:'center'}) → 触发截图
  const injectScript = (selectors: string[]) => {
    if ((window as unknown as { __autoErrorBound?: boolean }).__autoErrorBound) return;
    (window as unknown as { __autoErrorBound: boolean }).__autoErrorBound = true;
    const selector = selectors.join(',');
    const trigger = () => (window as unknown as { __autoErrorShot?: () => void }).__autoErrorShot?.();
    const handle = (root: Element) => {
      const matched: Element | null = root.matches?.(selector)
        ? root
        : root.querySelector?.(selector) ?? null;
      if (!matched) return false;
      try {
        matched.scrollIntoView({ block: 'center', inline: 'nearest' });
      } catch {
        // 老浏览器 fallback
      }
      trigger();
      return true;
    };
    const observe = () => {
      const observer = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const n of m.addedNodes) {
            if (n.nodeType !== 1) continue;
            if (handle(n as Element)) return;
          }
        }
      });
      observer.observe(document.body, { childList: true, subtree: true });
    };
    if (document.body) observe();
    else window.addEventListener('DOMContentLoaded', observe, { once: true });
  };

  await page.addInitScript(injectScript, ERROR_SELECTORS).catch(() => {});
  await page
    .evaluate(injectScript, ERROR_SELECTORS)
    .catch(() => {});   // page 还没 navigate 时 evaluate 会失败,addInitScript 兜底
}

/**
 * 公共 afterEach:beforeEach 注入错误监听 + afterEach 截主图 + 通过用例清 .steps/<TC>/。
 * 4 个 spec 调一次此函数即可。
 */
export function setupCommonAfterEach(testInstance: typeof baseTest): void {
  testInstance.beforeEach(async ({ page }, testInfo) => {
    await attachErrorAutoCapture(page, testInfo);
  });

  testInstance.afterEach(async ({ page }, testInfo) => {
    const tcId = extractTcId(testInfo);
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

    // 主图:等网络静默 + 关动画
    await page.waitForLoadState('networkidle', { timeout: 3000 }).catch(() => {});
    if (!page.isClosed()) {
      await page
        .screenshot({
          path: path.join(SCREENSHOT_DIR, `${tcId}.png`),
          fullPage: false,
          animations: 'disabled',
          timeout: 5000,
        })
        .catch(() => {});
    }

    // 等 inflight 异步截图完成(MutationObserver 触发的 capture 是异步的)
    const key = shotKey(testInfo);
    const inflight = inflightCaptures.get(key);
    if (inflight) {
      await inflight.catch(() => {});
      inflightCaptures.delete(key);
    }

    // 通过用例:删 .steps/<TC>/(此时 inflight 已落盘,清理是确定的)
    if (testInfo.status === 'passed') {
      const dir = stepDir(testInfo);
      if (fs.existsSync(dir)) fs.rmSync(dir, { recursive: true, force: true });
    }

    errorFired.delete(key);
  });
}
