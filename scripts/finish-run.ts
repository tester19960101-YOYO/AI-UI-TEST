/**
 * 结束一次测试执行：写 summary，并把每条结果 append 到 history.json。
 *
 * 用法：
 *   npx tsx scripts/finish-run.ts
 *
 * 执行完后可直接跑 build-report.ts 生成 HTML 报告。
 */

import { finishRun } from './test-runner-api';

function main(): void {
  const { run, historyPath } = finishRun();
  const { summary, meta } = run;
  console.log(`[finish-run] ✅ 执行结束`);
  console.log(`[finish-run]   耗时: ${summary.duration} (${meta.startedAt} → ${meta.finishedAt})`);
  console.log(`[finish-run]   总计 ${summary.total} | 通过 ${summary.pass} | 失败 ${summary.fail} | 阻塞 ${summary.block}`);
  console.log(`[finish-run]   history.json 已更新: ${historyPath}`);

  // 禅道 Bug 写入提示（不自动执行，需用户手动触发）
  if (summary.fail > 0 || summary.block > 0) {
    console.log('');
    console.log(`[finish-run] ℹ️  如需将失败用例写入禅道 Bug 库，手动运行：`);
    console.log(`[finish-run]     npx tsx scripts/write-zentao-bug.ts             # 默认 dry-run 预览`);
    console.log(`[finish-run]     npx tsx scripts/write-zentao-bug.ts --confirm   # 真写入`);
  }
}

main();
