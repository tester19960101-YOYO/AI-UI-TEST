/**
 * 解析 docs/test-cases/*.md → ParsedCase 映射
 *
 * 单文件 = 单模块（文件名去掉 .md 即 module 名）
 * 每个 ### TC_XXX 块解析为一条 ParsedCase
 *
 * Phase 1 占位实现：只做最小字段提取，Phase 2 再完善
 */

import * as fs from 'fs';
import * as path from 'path';

export interface ParsedCase {
  id: string;
  module: string;
  title: string;
  priority: 'P0' | 'P1' | 'P2';
  type: string;
  precondition: string;
  testData: string;
  expected: string;
  steps: string[];
}

export function parseTestCaseFiles(dir: string): Map<string, ParsedCase> {
  const result = new Map<string, ParsedCase>();
  if (!fs.existsSync(dir)) return result;

  const files = fs.readdirSync(dir).filter(f => f.endsWith('.md'));
  for (const f of files) {
    const moduleName = path.basename(f, '.md');
    const content = fs.readFileSync(path.resolve(dir, f), 'utf-8');
    parseFile(moduleName, content, result);
  }
  return result;
}

function parseFile(moduleName: string, content: string, out: Map<string, ParsedCase>): void {
  // 按 ### TC_XXX 分块
  const blocks = content.split(/\n(?=### TC[_-])/);
  for (const b of blocks) {
    const headerMatch = b.match(/^###\s+(TC[_-][A-Z0-9_]+)\s+(.+?)$/m);
    if (!headerMatch) continue;
    const id = headerMatch[1];
    const title = headerMatch[2].trim();

    const priority = pickField(b, '优先级') as 'P0' | 'P1' | 'P2' | '' || 'P1';
    const type = pickField(b, '用例类型') || '功能';
    const precondition = pickField(b, '前置条件') || '—';
    const testData = pickField(b, '测试数据') || '—';
    const expected = pickField(b, '预期结果') || '—';
    const steps = pickSteps(b);

    out.set(id, {
      id,
      module: moduleName,
      title,
      priority: priority as 'P0' | 'P1' | 'P2',
      type,
      precondition,
      testData,
      expected,
      steps,
    });
  }
}

function pickField(block: string, label: string): string {
  // 匹配 `- **label**：value`，value 可跨行（到下一个 `- **` 或段落结束）
  const re = new RegExp(`-\\s*\\*\\*${label}\\*\\*[:：]\\s*([\\s\\S]*?)(?=\\n-\\s*\\*\\*|\\n###|\\n---|$)`, 'm');
  const m = block.match(re);
  if (!m) return '';
  return m[1].trim().replace(/\s+/g, ' ');
}

function pickSteps(block: string): string[] {
  const m = block.match(/-\s*\*\*操作步骤\*\*[:：]\s*\n([\s\S]*?)(?=\n-\s*\*\*|\n###|\n---|$)/);
  if (!m) return [];
  return m[1]
    .split('\n')
    .map(l => l.trim())
    .filter(l => /^\d+\.\s/.test(l))
    .map(l => l.replace(/^\d+\.\s*/, ''));
}
