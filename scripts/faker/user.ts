/**
 * 用户数据生成器（示例脚本）
 *
 * 用途：生成中文本地化的用户测试数据，用于批量导入 / 分页 / 唯一性约束测试。
 * 依赖：@faker-js/faker（已在 devDependencies）+ exceljs（XLSX 输出）
 *
 * 用法：
 *   npx tsx scripts/faker/user.ts                    # 默认 100 条 xlsx
 *   npx tsx scripts/faker/user.ts 500                # 500 条 xlsx
 *   npx tsx scripts/faker/user.ts 100 csv            # 100 条 csv
 *   npx tsx scripts/faker/user.ts 10000 json         # 10000 条 json
 *
 * 新增业务实体：
 *   1. 复制本文件为 scripts/faker/{entity}.ts
 *   2. 替换字段定义（下方 buildRow 函数）
 *   3. 替换文件名前缀（下方 PREFIX 常量）
 *
 * 输出路径：docs/dataFile/{PREFIX}_TS{6 位时间戳}.{xlsx|csv|json}
 */

import { faker } from '@faker-js/faker/locale/zh_CN';
import ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';

// ─────────────────────────────────────────────────────────────────
// 配置（换业务只改这一段）
// ─────────────────────────────────────────────────────────────────
const PREFIX = 'user_import';
const COLUMNS = ['姓名', '手机号', '身份证', '邮箱', '地址'] as const;

// 已见的唯一值（保证手机号/身份证/邮箱不重复）
const seen = { phone: new Set<string>(), idCard: new Set<string>(), email: new Set<string>() };

function uniquePhone(): string {
  for (let i = 0; i < 50; i++) {
    const p = '1' + faker.helpers.arrayElement(['3', '4', '5', '6', '7', '8', '9']) + faker.string.numeric(9);
    if (!seen.phone.has(p)) { seen.phone.add(p); return p; }
  }
  throw new Error('手机号唯一性生成冲突——已生成数量可能超过合理上限');
}

function uniqueIdCard(): string {
  // 注：未实现 GB 11643-1999 校验位算法。需严格校验时替换为真实算法
  for (let i = 0; i < 50; i++) {
    const id = faker.string.numeric(17) + faker.helpers.arrayElement(['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', 'X']);
    if (!seen.idCard.has(id)) { seen.idCard.add(id); return id; }
  }
  throw new Error('身份证唯一性生成冲突');
}

function uniqueEmail(name: string): string {
  for (let i = 0; i < 50; i++) {
    const e = faker.internet.email({ firstName: name, provider: faker.helpers.arrayElement(['example.com', 'test.cn', 'demo.io']) });
    if (!seen.email.has(e)) { seen.email.add(e); return e; }
  }
  throw new Error('邮箱唯一性生成冲突');
}

function buildRow(): Record<(typeof COLUMNS)[number], string> {
  const name = faker.person.fullName();
  return {
    姓名: name,
    手机号: uniquePhone(),
    身份证: uniqueIdCard(),
    邮箱: uniqueEmail(name),
    地址: faker.location.streetAddress({ useFullAddress: true }),
  };
}

// ─────────────────────────────────────────────────────────────────
// 通用输出逻辑（一般不用改）
// ─────────────────────────────────────────────────────────────────
type Fmt = 'xlsx' | 'csv' | 'json';

async function writeXlsx(rows: Array<Record<string, string>>, file: string) {
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ filename: file });
  const ws = wb.addWorksheet('data');
  ws.addRow([...COLUMNS]).commit();
  for (const r of rows) ws.addRow(COLUMNS.map(c => r[c])).commit();
  ws.commit();
  await wb.commit();
}

function writeCsv(rows: Array<Record<string, string>>, file: string) {
  const esc = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [COLUMNS.join(','), ...rows.map(r => COLUMNS.map(c => esc(r[c])).join(','))];
  fs.writeFileSync(file, '﻿' + lines.join('\n'), 'utf-8'); // BOM 让 Excel 正确识别 UTF-8
}

function writeJson(rows: Array<Record<string, string>>, file: string) {
  fs.writeFileSync(file, JSON.stringify(rows, null, 2), 'utf-8');
}

async function main() {
  const count = Number(process.argv[2] ?? 100);
  const fmt = (process.argv[3] ?? 'xlsx') as Fmt;

  if (!Number.isInteger(count) || count <= 0) {
    console.error(`[faker] 条数必须是正整数，收到：${process.argv[2]}`);
    process.exit(1);
  }
  if (!['xlsx', 'csv', 'json'].includes(fmt)) {
    console.error(`[faker] 格式必须是 xlsx/csv/json，收到：${fmt}`);
    process.exit(1);
  }

  const TS = Date.now().toString().slice(-6);
  const outDir = path.resolve(__dirname, '../../docs/dataFile');
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, `${PREFIX}_TS${TS}.${fmt}`);

  console.log(`[faker] 生成 ${count} 条数据 → ${file}`);
  const rows = Array.from({ length: count }, buildRow);

  if (fmt === 'xlsx') await writeXlsx(rows, file);
  else if (fmt === 'csv') writeCsv(rows, file);
  else writeJson(rows, file);

  const size = fs.statSync(file).size;
  console.log(`[faker] ✅ 完成：${rows.length} 行，${(size / 1024).toFixed(1)} KB`);
}

main().catch(err => {
  console.error('[faker] ❌ 失败：', err);
  process.exit(1);
});
