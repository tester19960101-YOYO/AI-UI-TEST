/**
 * 数据库验证 helper
 *
 * 用途：在测试用例中校验数据库实际写入是否符合预期。
 * 核心约束：永远只读 SELECT，违反则抛错。
 *
 * 调用前提：
 *   1. project.config.ts 中 databases.app 已配置完整
 *   2. 必须注入执行器：参考 ./db-verify-executor.example.ts，落地时复制为
 *      db-verify-executor.ts，并在 playwright.config.ts 顶部 import 它。
 *
 * 使用示例：
 *   await assertRowExists('user', { username: 'test_001' });
 *   await assertRowValue('user', { id: 123 }, { status: 'active' });
 *   await assertRowCount('order', { user_id: 123 }, 3);
 */

import { projectConfig } from '../../project.config';

export class DBVerifyForbiddenSQLError extends Error {
  constructor(sql: string, reason: string) {
    super(`[db-verify] SQL 被安全门拒绝：${reason}\nSQL: ${sql}`);
    this.name = 'DBVerifyForbiddenSQLError';
  }
}

export class DBVerifyAssertionError extends Error {
  constructor(message: string, sql: string, actual: unknown) {
    super(`[db-verify] 断言失败：${message}\nSQL: ${sql}\n实际返回: ${JSON.stringify(actual)}`);
    this.name = 'DBVerifyAssertionError';
  }
}

const FORBIDDEN_KEYWORDS = ['INSERT', 'UPDATE', 'DELETE', 'DROP', 'TRUNCATE', 'ALTER', 'REPLACE', 'CREATE', 'GRANT', 'REVOKE'];

function assertSafeSQL(sql: string) {
  const trimmed = sql.trim();
  const upper = trimmed.toUpperCase();

  if (!upper.startsWith('SELECT')) {
    throw new DBVerifyForbiddenSQLError(sql, 'SQL 必须以 SELECT 开头');
  }

  if (trimmed.includes(';') && trimmed.indexOf(';') < trimmed.length - 1) {
    throw new DBVerifyForbiddenSQLError(sql, '禁止多语句拼接（含分号）');
  }

  for (const kw of FORBIDDEN_KEYWORDS) {
    const pattern = new RegExp(`\\b${kw}\\b`, 'i');
    if (pattern.test(trimmed)) {
      throw new DBVerifyForbiddenSQLError(sql, `禁止包含写操作关键字 ${kw}`);
    }
  }
}

function assertSafeIdentifier(name: string, kind: string) {
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) {
    throw new DBVerifyForbiddenSQLError(name, `非法${kind}名（仅允许字母、数字、下划线，且首字符非数字）`);
  }
}

function buildWhereClause(where: Record<string, unknown>): { clause: string; values: unknown[] } {
  const keys = Object.keys(where);
  if (keys.length === 0) return { clause: '1=1', values: [] };
  keys.forEach(k => assertSafeIdentifier(k, '字段'));
  const clause = keys.map(k => `\`${k}\` = ?`).join(' AND ');
  const values = keys.map(k => where[k]);
  return { clause, values };
}

/**
 * 执行只读 SELECT。
 *
 * @param sql SQL 语句（必须以 SELECT 开头）
 * @param params 参数化占位符的值
 * @returns 行数组
 *
 * 注意：本函数依赖 MCP 工具 mcp__db__execute_sql。
 * 如果在普通 Node 进程（非 Claude Code 上下文）执行，需在调用方注入实现。
 */
export async function dbSelect(sql: string, params: unknown[] = []): Promise<Array<Record<string, unknown>>> {
  assertSafeSQL(sql);

  const dbConfig = projectConfig.databases.app;
  if (!dbConfig.name || !dbConfig.password) {
    throw new Error('[db-verify] project.config.ts 中 databases.app 未配置完整（name/password 为空）');
  }

  // 优先调用全局注入的 MCP 客户端（由测试 runner 提供）
  // 落地时按实际 MCP runtime 适配
  const executor = (globalThis as any).__mcpDbExecuteSql;
  if (typeof executor === 'function') {
    return await executor({ sql, params, database: dbConfig.name });
  }

  throw new Error(
    '[db-verify] 未找到 MCP 数据库执行器。\n' +
    '解决方案：\n' +
    '  1. 测试 runner 启动前注入 globalThis.__mcpDbExecuteSql = async ({sql, params, database}) => {...}\n' +
    '  2. 或直接用 mysql2/pg 等驱动替换本函数实现（仍保留 assertSafeSQL 安全门）'
  );
}

/** 断言指定行存在 */
export async function assertRowExists(table: string, where: Record<string, unknown>): Promise<void> {
  assertSafeIdentifier(table, '表');
  const { clause, values } = buildWhereClause(where);
  const sql = `SELECT 1 FROM \`${table}\` WHERE ${clause} LIMIT 1`;
  const rows = await dbSelect(sql, values);
  if (rows.length === 0) {
    throw new DBVerifyAssertionError(`期望行存在但未找到`, sql, rows);
  }
}

/** 断言指定行的字段值符合预期 */
export async function assertRowValue(
  table: string,
  where: Record<string, unknown>,
  expected: Record<string, unknown>
): Promise<void> {
  assertSafeIdentifier(table, '表');
  const expectedKeys = Object.keys(expected);
  expectedKeys.forEach(k => assertSafeIdentifier(k, '字段'));
  const cols = expectedKeys.map(k => `\`${k}\``).join(', ');
  const { clause, values } = buildWhereClause(where);
  const sql = `SELECT ${cols} FROM \`${table}\` WHERE ${clause} LIMIT 1`;
  const rows = await dbSelect(sql, values);
  if (rows.length === 0) {
    throw new DBVerifyAssertionError(`期望行存在但未找到`, sql, rows);
  }
  const row = rows[0];
  for (const k of expectedKeys) {
    if (row[k] !== expected[k]) {
      throw new DBVerifyAssertionError(
        `字段 ${k} 期望 ${JSON.stringify(expected[k])}，实际 ${JSON.stringify(row[k])}`,
        sql,
        row
      );
    }
  }
}

/** 断言指定条件下的行数 */
export async function assertRowCount(
  table: string,
  where: Record<string, unknown>,
  expected: number
): Promise<void> {
  assertSafeIdentifier(table, '表');
  const { clause, values } = buildWhereClause(where);
  const sql = `SELECT COUNT(*) AS cnt FROM \`${table}\` WHERE ${clause}`;
  const rows = await dbSelect(sql, values);
  const actual = Number(rows[0]?.cnt ?? 0);
  if (actual !== expected) {
    throw new DBVerifyAssertionError(`期望行数 ${expected}，实际 ${actual}`, sql, rows);
  }
}

/** 断言关联表存在指定关联 */
export async function assertRelation(table: string, where: Record<string, unknown>): Promise<void> {
  return assertRowExists(table, where);
}
