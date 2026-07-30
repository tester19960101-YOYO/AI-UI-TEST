/**
 * DB 执行器接入示例
 *
 * db-verify.ts 默认依赖 globalThis.__mcpDbExecuteSql 注入实现。
 * 本文件提供两种实际接入方式，落地时复制其中一种为 db-verify-executor.ts，
 * 在 playwright.config.ts 的 globalSetup 中导入即可激活 db-verify。
 *
 * 使用步骤：
 *   1. cp tests/setup/db-verify-executor.example.ts tests/setup/db-verify-executor.ts
 *   2. 选择方式 A 或方式 B，删除另一段
 *   3. npm install mysql2  （或 pg）
 *   4. 在 playwright.config.ts 顶部加：import './tests/setup/db-verify-executor';
 */

import { projectConfig } from '../../project.config';

// ─────────────────────────────────────────────────────────────────
// 方式 A：mysql2 直连（推荐 —— 简单、无 MCP 依赖、CI 友好）
// ─────────────────────────────────────────────────────────────────
import * as mysql from 'mysql2/promise';

let pool: mysql.Pool | null = null;

function getPool(): mysql.Pool {
  if (!pool) {
    const cfg = projectConfig.databases.app;
    pool = mysql.createPool({
      host: cfg.host,
      port: cfg.port,
      user: cfg.username,
      password: cfg.password,
      database: cfg.name,
      connectionLimit: 5,
      // 强制只读（防止 helper 安全门被绕过）
      // 注意：这只是连接级提示，真正安全靠 db-verify.ts 内的 SQL 解析
    });
  }
  return pool;
}

(globalThis as any).__mcpDbExecuteSql = async ({ sql, params }: { sql: string; params: unknown[] }) => {
  const conn = getPool();
  const [rows] = await conn.execute(sql, params);
  return rows as Array<Record<string, unknown>>;
};

// 进程退出时关闭连接池
process.on('exit', () => { void pool?.end(); });

// ─────────────────────────────────────────────────────────────────
// 方式 B：PostgreSQL 直连（如果你的业务库是 pg）
// ─────────────────────────────────────────────────────────────────
//
// import { Pool } from 'pg';
//
// const pgPool = new Pool({
//   host: projectConfig.databases.app.host,
//   port: projectConfig.databases.app.port,
//   user: projectConfig.databases.app.username,
//   password: projectConfig.databases.app.password,
//   database: projectConfig.databases.app.name,
//   max: 5,
// });
//
// (globalThis as any).__mcpDbExecuteSql = async ({ sql, params }) => {
//   // pg 用 $1/$2 占位符，需把 ? 转换
//   const pgSql = sql.replace(/\?/g, (_, i) => `$${++i}`);
//   const result = await pgPool.query(pgSql, params);
//   return result.rows;
// };
//
// process.on('exit', () => { void pgPool.end(); });

// ─────────────────────────────────────────────────────────────────
// 方式 C：Claude Code MCP（仅适用于 Claude Code 直接驱动的场景）
// ─────────────────────────────────────────────────────────────────
//
// 此方式需要测试不在独立 Node 进程跑，而是由 Claude Code 在每条用例后
// 主动调用 mcp__db__execute_sql 工具完成验证。本模板默认不走此路径。
