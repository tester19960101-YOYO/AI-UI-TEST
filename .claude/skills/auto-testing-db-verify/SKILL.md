---
name: auto-testing-db-verify
description: 数据库验证子技能（只读 SELECT 校验数据写入）。被 auto-testing 编排器或其他子技能（frontend/backend）在数据变更类用例完成后调用。通过 mysql2 直连（或 MCP 作为备选）执行只读 SELECT，验证数据库实际写入是否符合预期。提供 4 类断言模板：assertRowExists（行存在）/assertRowValue（字段值）/assertRowCount（行数）/assertRelation（关联存在）。强制安全门：所有 SQL 必须以 SELECT 开头，违反则技能拒绝执行；永不 INSERT/UPDATE/DELETE/DROP。复用 project.config.ts 的 databases.app 配置。本技能是「有数据变更则必选」层，UI/API 测试中的新增/编辑/删除操作必须配合本技能验证，防止"前端显示成功但数据未持久化"的伪通过。
---

# 数据库验证（只读 SELECT 校验）

本技能通过 **mysql2 直连（推荐，CI 友好）** 或 **MCP（可选）** 执行只读 SELECT，校验数据库实际写入。
落地时由 `tests/setup/db-verify-executor.ts` 注入 `globalThis.__mcpDbExecuteSql` 实现；
骨架提供 `db-verify-executor.example.ts` 含 mysql2/pg/MCP 三种范式。

---

## 触发场景

| 触发方                              | 何时调用                              |
|------------------------------------|--------------------------------------|
| `auto-testing-frontend` 子技能     | UI 用例完成新增/编辑/删除后立即调用   |
| `auto-testing-backend` 子技能      | POST/PUT/PATCH/DELETE 接口后立即调用 |
| `auto-testing` 编排器              | 集成测试场景下的最终数据态校验        |
| 用户直接调用                        | 排查"UI 显示成功但数据丢失"问题      |

---

## 4 类断言模板

### 1. assertRowExists —— 验证行存在

```typescript
import { assertRowExists } from './setup/db-verify';

// 验证用户表有指定 username
await assertRowExists('user', { username: 'test_user_001' });
```

适用：新增数据后验证已落库。

### 2. assertRowValue —— 验证字段值符合预期

```typescript
import { assertRowValue } from './setup/db-verify';

// 验证用户被更新为禁用状态
await assertRowValue(
  'user',
  { id: 123 },
  { status: 'disabled', updated_by: 'admin' }
);
```

适用：编辑用例后验证字段确实被更新。

### 3. assertRowCount —— 验证行数

```typescript
import { assertRowCount } from './setup/db-verify';

// 验证某用户的订单数刚好 3 条
await assertRowCount('order', { user_id: 123 }, 3);
```

适用：批量操作后验证创建/删除条数。

### 4. assertRelation —— 验证关联存在

```typescript
import { assertRelation } from './setup/db-verify';

// 验证用户 123 已被赋予角色 admin
await assertRelation('user_role', { user_id: 123, role_code: 'admin' });
```

适用：权限分配、关联表写入验证。

---

## 强制安全门

helper `tests/setup/db-verify.ts` 在执行 SQL 前必须做以下检查：

| 检查项                    | 违反后果         |
|--------------------------|------------------|
| SQL 以 `SELECT` 开头      | 抛错，拒绝执行   |
| 不含 `INSERT/UPDATE/DELETE/DROP/TRUNCATE/ALTER` | 抛错，拒绝执行 |
| 不含 `;` 拼接（多语句）    | 抛错，拒绝执行   |
| 表名/字段名通过白名单参数化 | 防 SQL 注入     |

**违反任何一项**，本技能立即抛出 `DBVerifyForbiddenSQLError`，并返回给调用方。

---

## 执行流程

```
被调用 → auto-testing-db-verify
         │
         ▼
┌────────────────────────────────────┐
│ Step 1  SQL 安全检查                │
│ · 必须以 SELECT 开头                │
│ · 不含写操作关键字                   │
│ · 不含 ; 拼接                       │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 2  执行 SELECT                 │
│ · 调用 globalThis.__mcpDbExecuteSql │
│   （由 executor 注入：mysql2 直连   │
│    或 MCP，按项目选）               │
│ · 使用 project.config.databases.app │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 3  断言比对                    │
│ · 行存在/字段值/计数/关联            │
│ · 通过 → 返回 true                  │
│ · 失败 → 抛 AssertionError + SQL    │
└────────────────────────────────────┘
```

---

## 关键约束

- **永不写入数据库** —— 安全门强制 SELECT-only
- 调用方必须提前在 `project.config.ts` 配置 `databases.app`（host/port/name/username/password）
- SELECT 失败时必须输出原始 SQL 和返回行，便于排查
- 本技能不创建/清理测试数据（清理交给 `cleanup` 技能）

---

## 使用示例（在 spec 文件中）

```typescript
import { test, expect } from '@playwright/test';
import { trackData, flushTrackedData } from './setup/track-data';
import { assertRowExists, assertRowValue } from './setup/db-verify';

const TS = Date.now().toString().slice(-6);
const MODULE = '用户管理';

test('TC-001 新增用户', async ({ page }, testInfo) => {
  const username = `test_user_${TS}`;

  // 1. UI 操作
  await page.goto('/user/create');
  await page.getByLabel('账号').fill(username);
  await page.getByLabel('密码').fill('Test@123');
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('保存成功')).toBeVisible();

  // 2. 数据追踪（cleanup 用）
  trackData(testInfo, username, MODULE);

  // 3. ★ db-verify：UI 显示成功 ≠ 数据落库
  await assertRowExists('user', { username });
  await assertRowValue('user', { username }, { status: 'active' });
});

test.afterAll(async () => {
  await flushTrackedData();
});
```

也可独立调用排查问题：

```
/auto-testing-db-verify SELECT * FROM user WHERE username='test_user_001'
```
