/**
 * 用例结果记录 helper(统一封装 record-result.ts 调用)
 *
 * 为啥要这个 helper:
 *   - 历史上 4 个 spec 各自用 execSync + 模板字符串拼接命令调用 record-result.ts
 *   - JSON.stringify 后的字符串没被 shell 引号包裹,actual/bug-body 含 shell 元字符
 *     (`>` `<` `|` `;` `&` 等)时会被 shell 解析,产生意外效果
 *   - 实测案例:TC_FOCUS_037 bug body 含 `disabledDate: d => d > today`,
 *     被 shell 解析成 "读 d 文件,输出重定向到 today 文件",顺手在项目根目录
 *     创建了 d 和 today 两个空文件
 *
 * 解决方案:
 *   - 改用 execFileSync 数组传参,完全绕开 shell 解析
 *   - 4 个 spec 不再各自维护 recordPass/recordFail,统一从此 helper import
 *
 * 用法:
 *   import { recordPass, recordFail, recordBlock } from '../setup/record';
 *   recordPass('TC_FOCUS_001', '2.5s', '断言通过');
 *   recordFail('TC_FOCUS_037', '8.9s', '...', 'bug 标题', 'bug 内容...');
 *   recordBlock('TC_TASK_009', '0.1s', '环境前置缺失', 'block 标题', '4 关交代');
 */

import * as path from 'path';
import { execFileSync } from 'child_process';

const SCRIPT = path.resolve(__dirname, '../../scripts/record-result.ts');
const DEFAULT_ROLE = '管理员';

interface ExecOpts {
  id: string;
  status: 'pass' | 'fail' | 'block' | 'partial';
  time: string;
  actual: string;
  role: string;
  bugTitle?: string;
  bugBody?: string;
  warningTitle?: string;
  warningBody?: string;
}

function exec(opts: ExecOpts): void {
  const args: string[] = [
    'tsx',
    SCRIPT,
    `--id=${opts.id}`,
    `--status=${opts.status}`,
    `--time=${opts.time}`,
    `--actual=${opts.actual}`,
    `--role=${opts.role}`,
  ];
  if (opts.bugTitle) args.push(`--bug-title=${opts.bugTitle}`);
  if (opts.bugBody) args.push(`--bug-body=${opts.bugBody}`);
  if (opts.warningTitle) args.push(`--warning-title=${opts.warningTitle}`);
  if (opts.warningBody) args.push(`--warning-body=${opts.warningBody}`);
  // execFileSync 数组传参,不走 shell,actual/bugBody 含任何字符均安全
  execFileSync('npx', args, { stdio: 'ignore' });
}

export function recordPass(
  id: string,
  time: string,
  actual: string,
  role: string = DEFAULT_ROLE,
): void {
  exec({ id, status: 'pass', time, actual, role });
}

export function recordFail(
  id: string,
  time: string,
  actual: string,
  bugTitle: string,
  bugBody: string,
  role: string = DEFAULT_ROLE,
): void {
  exec({ id, status: 'fail', time, actual, role, bugTitle, bugBody });
}

export function recordBlock(
  id: string,
  time: string,
  actual: string,
  bugTitle: string,
  bugBody: string,
  role: string = DEFAULT_ROLE,
): void {
  exec({ id, status: 'block', time, actual, role, bugTitle, bugBody });
}

export function recordPartial(
  id: string,
  time: string,
  actual: string,
  warningTitle?: string,
  warningBody?: string,
  role: string = DEFAULT_ROLE,
): void {
  exec({ id, status: 'partial', time, actual, role, warningTitle, warningBody });
}
