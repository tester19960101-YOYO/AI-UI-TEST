---
name: auto-testing-frontend
description: 前端 UI 自动化测试子技能（Playwright 执行器）。两种触发方式：(1) 由 auto-testing 编排器委托；(2) 用户直接调用 /auto-testing-frontend、"只跑 UI 测试"、"UI 自动化"、"跑 Playwright"、"前端测试"、"页面测试"等指令。负责：浏览器操作（Playwright + storageState 复用 session）、元素定位（getByRole/getByLabel/getByPlaceholder/getByText 优先级）、交互验证、截图（afterEach 钩子实时截）、断言、Spec 编写与 CLI 执行、失败用例修复重试。具体执行细节遵循 tests/CLAUDE.md 中「UI 测试规范」章节。数据变更类用例必须配合 db-verify 校验数据库实际写入。
---

# 前端 UI 测试（Playwright 执行）

本技能是 `auto-testing` 编排器的 UI 测试执行单元，**也支持用户直接调用**。

## 两种触发方式

| 触发                          | 调用者          | 适用场景                            |
|-----------------------------|----------------|-----------------------------------|
| 由 `auto-testing` 编排器委托 | 编排器自动调度  | 用户跑全套 / `/auto-testing ui`   |
| 用户直接 `/auto-testing-frontend` 或自然语言 | 用户          | 只想跑 UI、临时验证某个 spec        |

---

## 适用场景

| 场景            | 是否适用 |
|----------------|---------|
| 用户界面交互测试 | ✅ 适用 |
| 表单提交、列表展示、弹窗操作 | ✅ 适用 |
| 权限菜单可见性 | ✅ 适用 |
| 纯接口测试（无 UI） | ❌ 用 backend |
| 业务逻辑分支覆盖 | ❌ 用 whitebox（默认关闭，按需启用） |
| 数据库实际写入校验 | ❌ 用 db-verify |

---

## 执行流程（被编排器调用时）

```
编排器委托 → auto-testing-frontend
         │
         ▼
┌────────────────────────────────────┐
│ Step 1  入口状态检测                 │
│ · auth/*.json 是否存在？             │
│   否 → 执行 auth.setup.ts           │
│ · tests/ui/<spec>.spec.ts 是否存在？│
│   否 → 进入 Step 1.5 数据规划 → 写 spec │
│   是 → 快速路径：直接 CLI 执行       │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 1.5  数据规划（写 spec 前必做）  │
│ · 读 docs/test-cases/<模块>.md       │
│ · 输出"两段式数据规划"：              │
│   ① 共用参考数据清单（beforeAll 造）  │
│   ② 用例主体矩阵：                    │
│     用例 ID / 初始状态 / 终态 / 数据标识│
│ · 按数据类型分层构造：                 │
│   · 共用参考 → beforeAll 一次          │
│   · 用例主体 → 每条 test() 正文前几行  │
│   · 禁止靠前一条用例的副作用推状态     │
│ · 规则详见 tests/CLAUDE.md「每条用例   │
│   必须独立（硬性规则）」7 条强约束     │
│ · 两段式规划必须写入 spec 顶部注释     │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 2  CLI 执行                     │
│ npx playwright test <spec> --workers=1│
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 3  失败处理（如有）              │
│ · 查看 test-results/.../trace.zip    │
│ · 读 docs/screenshots/TC_*.png      │
│ · 必要时写 explore-*.spec.ts 临时    │
│   勘察实际 UI（Playwright 脚本；     │
│   MCP 浏览器可选辅助）               │
│ · 修好后删除 explore-* 再跑全量      │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 4  全量确认 + 数据追踪          │
│ · 清空截图 → 全量跑一遍               │
│ · trackData() 写入 cleanup-data.json │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 5  返回编排器                   │
│ · 通过/失败/阻塞分类计数              │
│ · 失败用例对应的截图 + 错误堆栈       │
└────────────────────────────────────┘
```

---

## 与 db-verify 的强制配合

**所有数据变更类用例**（新增/编辑/删除/状态变更）执行完毕后，必须委托 db-verify 校验：

```typescript
test('TC-001 新增分类成功', async ({ page }, testInfo) => {
  const name = `测试分类_${TS}`;
  // 1. UI 操作
  await page.goto('/category');
  await page.getByLabel('名称').fill(name);
  await page.getByRole('button', { name: '保存' }).click();
  await expect(page.getByText('保存成功')).toBeVisible();

  // 2. 数据追踪
  trackData(testInfo, name, MODULE);

  // 3. 委托 db-verify（不通过则用例 fail）
  await assertRowExists('category', { name });
});
```

---

## 关键约束

- **所有 UI 范式（选择器优先级、等待策略、截图、报告格式）遵循 `tests/CLAUDE.md` 中「UI 测试规范」**
- **前置数据构造用 API**（`tests/setup/api-helpers.ts`），被测动作用 UI —— 见 tests/CLAUDE.md「前置数据构造（黄金原则）」
- **每条用例必须独立**：写 spec 前先出"两段式数据规划"（① 共用参考清单 + ② 用例主体矩阵），**共用参考 `beforeAll` 造一次、用例主体每条 `test()` 正文前几行造**（单跑任一条都能跑通）；禁止 `serial` 模式、禁止"依赖 TC_XXX_NNN 已创建..."注释、禁止多条用例共享同一份可变数据、**禁止依赖 DB 预置种子**（硬编码任何 DB 已存在的业务 ID / 编号 / 任务号）——详见 tests/CLAUDE.md「每条用例必须独立（硬性规则）」7 条强约束。参考样板：[new-paradigm.template.spec.ts](../../../tests/ui/examples/new-paradigm.template.spec.ts)（整组默认 `.skip`，落地时复制到 `tests/ui/{模块}.spec.ts` 去掉 `.skip`）
- **写 spec 优先方案 B**：直接基于 `docs/test-cases/*.md` 生成（md 已含 Playwright 探查过的字段名），仅在失败时临时勘察
- 数据变更类用例必须配合 db-verify，禁止只看 UI 提示就判通过
- **每条用例执行完毕必须立即调用 `record-result`**（无论通过或失败），失败时必须带 `--bug-title / --bug-body`，**建议同时传 `--role="<角色中文名>"`**（用于禅道 Bug 写入时拼接标题 `【角色】【模块】{title}`;缺省会自动从 md「前置条件」抽 username → `projectConfig.accounts` 反查 role，兜底写"未指定角色"）。不登记就会被报告层判为 fail。示例：<br>`npx tsx scripts/record-result.ts --id=TC_<模块前缀>_001 --status=pass --time=1.5s --actual="与预期一致" --role="管理员"`
- 数据积累后新记录可能不在列表首页，创建后的 UI 可见性断言须配合搜索或删除（DB 断言是权威）
- session 失效时由编排器重新触发 auth.setup.ts，本技能不主动登录
- 调试阶段单独跑失败项，最终必须全量跑一遍作为确认

---

## 使用示例

```
/auto-testing-frontend              → 全部 UI spec 跑一遍
/auto-testing-frontend 用户管理      → 只跑指定模块的 UI spec
/auto-testing-frontend --no-db      → UI 跑完不做 DB 验证（不推荐）
"只跑 UI 测试"                       → 等价于 /auto-testing-frontend
"跑下 Playwright 看看"                → 等价于 /auto-testing-frontend
```

也可绕过本技能直接 CLI：

```bash
npx playwright test tests/ui/<spec>.spec.ts --workers=1
```
