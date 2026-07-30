/**
 * DB 执行器：mysql2 直连方式
 * 为 db-verify.ts 注入 globalThis.__mcpDbExecuteSql 实现
 *
 * 激活方式：playwright.config.ts 顶部已 import './tests/setup/db-verify-executor'
 */

import { projectConfig } from '../../project.config';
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
    });
  }
  return pool;
}

(globalThis as any).__mcpDbExecuteSql = async ({ sql, params }: { sql: string; params: unknown[] }) => {
  const conn = getPool();
  const [rows] = await conn.execute(sql, params ?? []);
  return rows as Array<Record<string, unknown>>;
};

process.on('exit', () => { void pool?.end(); });
