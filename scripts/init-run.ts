/**
 * 开始一次测试执行：写入 meta + 清空 cases。
 *
 * 用法：
 *   npx tsx scripts/init-run.ts [options]
 *
 * 参数：
 *   --priority=P0,P1     本次执行范围：优先级（逗号分隔，可选）
 *   --module=<模块名>     本次执行范围：模块（可选）
 *   --layer=ui|api|all|migration   本次执行层（默认 all）
 *   --executed-by=agent|playwright|migration （默认 agent）
 *   --env=<环境标识>      默认读 project.config.ts 的 url
 *   --version=<版本号>    默认 v1.0
 */

import { projectConfig } from '../project.config';
import { initRun, ensureReportDir, parseLayer, type RunScope, type RunMeta } from './test-runner-api';

function parseArgs(): {
  priority: RunScope['priority'];
  module: RunScope['module'];
  layer: RunScope['layer'];
  executedBy: RunMeta['executedBy'];
  env: string;
  version: string;
} {
  const out: ReturnType<typeof parseArgs> = {
    priority: null,
    module: null,
    layer: 'all',
    executedBy: 'agent',
    env: projectConfig.project.url.replace(/^https?:\/\//, ''),
    version: 'v1.0',
  };
  for (const raw of process.argv.slice(2)) {
    const m = raw.match(/^--([^=]+)=(.*)$/);
    if (!m) continue;
    const [, key, value] = m;
    switch (key) {
      case 'priority':
        out.priority = value.split(',').map((s) => s.trim().toUpperCase()) as RunScope['priority'];
        break;
      case 'module':
        out.module = value.trim();
        break;
      case 'layer':
        out.layer = parseLayer(value);
        break;
      case 'executed-by':
        if (value === 'agent' || value === 'playwright' || value === 'migration') {
          out.executedBy = value;
        } else {
          throw new Error(`非法 executed-by: ${value}`);
        }
        break;
      case 'env':
        out.env = value;
        break;
      case 'version':
        out.version = value;
        break;
    }
  }
  return out;
}

function main(): void {
  ensureReportDir();
  const args = parseArgs();
  const run = initRun(
    { priority: args.priority, module: args.module, layer: args.layer },
    { executedBy: args.executedBy, env: args.env, version: args.version },
  );
  console.log(`[init-run] ✅ 开始新一轮执行: scope=${JSON.stringify(run.meta.scope)}  executedBy=${run.meta.executedBy}`);
  console.log(`[init-run]   last-run.json 已初始化`);
}

main();
