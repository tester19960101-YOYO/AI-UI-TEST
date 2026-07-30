# 落地新项目 · 速查表

> 复制本模板到新项目目录后，按本文操作即可启用。
> 完整说明见 [`CLAUDE.md`](CLAUDE.md)；本文只列**操作步骤**和**避坑提示**。

---

## 一、迁移 3 步（约 1 分钟）

```bash
# 1. 复制模板
cp -r ~/testClaude/testTemplate ~/projects/yourapp && cd ~/projects/yourapp

# 2. 安装依赖 + 一键重置
npm install
npx playwright install chromium
npx tsx scripts/reset-for-new-project.ts    # ← 自动清理上一项目痕迹 + 还原占位模板

# 3. 填配置 + 开始工作流
/init-project           # 交互式引导填 project.config.ts
# 之后：/req-analysis → /test-plan → /test-cases → /auto-testing → （手动）禅道 Bug 写入 → /cleanup
```

完。

---

## 二、reset 脚本做了什么？

脚本读 [`template.config.json`](template.config.json) 执行 4 类动作（改 JSON 即可调整行为，无需动脚本代码）：

| 动作 | 路径示例 | 效果 |
|---|---|---|
| **A · clear** | `auth/*.json`、`docs/screenshots/*`、`docs/testReport/*`、`docs/requirements/*`、`docs/test-plan/*`、`docs/test-cases/*`、`tests/ui/*.spec.ts` 等 | 全删（实例层痕迹） |
| **B · resetJson** | `.claude/settings.json`、`docs/cleanup-data.json` | 重置为指定 JSON（设置清空敏感信息 / 追踪记录归零） |
| **C · resetFromTemplate** | `project.config.ts` ← `templates/project.config.ts.template`<br>`tests/setup/api-helpers.ts` ← `templates/api-helpers.ts.template`<br>`README.md` ← `templates/README.md.template` | 从占位模板还原 |
| **D · preserve** | `tests/ui/examples/**`、`scripts/**`、`.claude/skills/**`、各 `CLAUDE.md` 等 | 永不清理（模板层核心资产） |

### 脚本参数

```bash
npx tsx scripts/reset-for-new-project.ts              # 默认：先预览 + 等确认
npx tsx scripts/reset-for-new-project.ts --dry-run    # 只预览不执行
npx tsx scripts/reset-for-new-project.ts --yes        # 跳过确认直接执行（CI 场景）
```

---

## 三、填配置（project.config.ts）

`reset` 后该文件被还原为占位模板，5 处 `<TODO>` 必填：

| # | 字段 | 说明 |
|---|---|---|
| 1 | `project.name` | 项目中文名 |
| 2 | `project.url` | 前端 URL（Playwright baseURL）|
| 3 | `project.zentaoProduct` | 禅道中的产品名（不写 Bug 可留默认）|
| 4 | `accounts[0]` | 管理员账号必填，其他角色按需追加 |
| 5 | `databases.app` | 业务库连接（db-verify 必需）|

推荐用 `/init-project` 交互式引导自动填入，无需手动改。

---

## 四、按项目类型选择性改动

### A. 纯前端项目（没有自己的后端）

✅ **无需额外改动**。`auto-testing` 自动检测后会跳过 API 层。
执行流程：`/auto-testing` → 只跑 UI + DB 验证。

### B. 纯后端项目（没有 UI）

✅ **无需额外改动**。在 `tests/api/` 下写 spec 即可。
执行流程：`/auto-testing` → 只跑 API + DB 验证。

### C. 全栈项目（前后端 + DB 都是自己的）

需要额外两步：

| 步骤 | 改动 |
|---|---|
| C1 | 填 `project.config.ts` 的 `backend.url`（如 `http://localhost:8080`）|
| C2 | 接入 DB 执行器（见下方第四节）|

### D. 想用白盒测试（默认关闭）

```
显式触发：/auto-testing-whitebox
或在 /auto-testing 时说"做白盒测试"
```
按 `auto-testing-whitebox/SKILL.md` 选语言对应的单元测试套（vitest/pytest/go test）。

---

## 五、激活 DB 验证（一次性配置）

> ⚠️ 不做这一步，`db-verify` helper 跑真实 SELECT 会抛"未找到 MCP 执行器"。

```bash
# 1. 复制示例为正式文件
cp tests/setup/db-verify-executor.example.ts tests/setup/db-verify-executor.ts

# 2. 选择方式（默认 mysql2）
#    A. MySQL  → 保留方式 A，删掉方式 B/C
#    B. PgSQL  → 启用方式 B，删掉方式 A/C
npm install mysql2     # 或：npm install pg

# 3. 在 playwright.config.ts 顶部加一行
echo "import './tests/setup/db-verify-executor';" >> playwright.config.ts
# 或手动编辑加在 import 区域
```

之后跑任何含 `assertRowExists` / `assertRowValue` 的 spec，都会真实查 DB 校验。

---

## 六、标准工作流（启动后顺序执行）

```
/init-project          → 爬菜单，校正 modules[]（首次）
/req-analysis          → 提供需求文档，生成需求解读文档.md
/test-plan             → 输出测试计划.md
/test-cases            → 各模块用例 .md（含四要素）
/auto-testing          → 自动检测 → 输出启用方案 → 用户确认 → 执行 → 默认自动生成报告
（手动）禅道 Bug 写入   → npx tsx scripts/write-zentao-bug.ts            # dry-run 预览
                         npx tsx scripts/write-zentao-bug.ts --confirm  # 真写入
                         · 数据源：last-run.json 失败用例 + docs/screenshots/*.png
                         · 不进 auto-testing 自动流（避免误写到生产禅道）
                         · 登录密码走 .env.local 的 ZENTAO_PASSWORD
/cleanup               → 按需清理 TS 标记数据（务必在禅道写入后跑，避免误清截图）
```

**手动生成报告（离线场景 / 事后回填）：**

```bash
npx tsx scripts/build-report.ts                    # 全量（读 last-run.json + 截图 + md）
npx tsx scripts/build-report.ts --priority=P0      # 按优先级过滤
npx tsx scripts/build-report.ts --module=用户管理  # 按模块过滤
```

报告输出到 `/docs/testReport/<项目名>测试报告<YYYYMMDDHHmm>.html`。

---

## 七、常见问题

### Q1: 跑 `/auto-testing` 时报"未找到 MCP 执行器"

➜ 你没做第四节的 DB 执行器接入。要么按第四节配置，要么用 `--no-db` 临时绕过：
```
/auto-testing ui --no-db
```

### Q2: 自动检测说"未检测到 UI"，但我有 spec

➜ 检查 spec 是否在 `tests/ui/` 下（不是 `tests/` 根）。新框架要求 spec 放分层目录。

### Q3: 自动检测说"未检测到 API"，但 backend.url 已填

➜ 同时检查 `tests/api/` 下是否有 spec 文件（只填配置但没 spec 也会被跳过）。
两条规则任一满足即启用，但若两个条件都不满足必然跳过。

### Q4: 我想强制跑 API（即使没有 spec 文件）

```
/auto-testing api
```
显式参数 > 自动检测，会强制启用 backend 子技能（但骨架版会提示需补 HTTP 客户端实现）。

### Q5: 我想保留旧 dumengUi 的"spec 直接放 tests/ 根"做法

➜ 改 `auto-testing/SKILL.md` 的「自动检测规则」，把 `tests/ui/` 改回 `tests/`。
不推荐 —— 会和 `tests/api/` 不对称。

### Q6: 怎么生成 HTML 测试报告？

跑完 `/auto-testing` 后**默认自动生成**，路径打印在终端。也可以手动：

```bash
npx tsx scripts/build-report.ts --priority=P0      # 只纳入 P0 用例
npx tsx scripts/build-report.ts                    # 全量
```

报告采用**严格模式**：只有 `last-run.json` 里有记录的用例才会被正确计入；有截图但无记录会标 fail（防伪通过）。

首次从旧版本升级（只有截图没有 `last-run.json`）时，先跑一次：

```bash
npx tsx scripts/migrate-from-screenshots.ts --priority=P0
```

把所有有截图的 P0 用例一次性登记为 pass，之后走严格模式。

### Q7: `record-result` 漏调了一条用例，报告里那条就 fail 了，怎么办？

补调一次 `record-result` 就行，它是原子追加：

```bash
npx tsx scripts/record-result.ts --id=TC_XXX --status=pass --time=1.5s --actual="与预期一致"
```

然后重跑 `build-report.ts` 即可修正报告。

### Q8: 11 个 skills 是不是太多？能精简吗？

| 角色 | 实际只需要的 skills |
|---|---|
| 纯前端项目测试 | init-project / req-analysis / test-plan / test-cases / auto-testing / auto-testing-frontend / auto-testing-db-verify / cleanup（8 个）|
| 不用 Faker 的项目 | 上面 8 个 |
| 接 API 的项目 | 上面 + auto-testing-backend（9 个）|
| 真要做白盒 | 上面 + auto-testing-whitebox（10 个）|
| 真要批量 Faker | 上面 + test-data-faker（11 个）|

不用的 skill 留着不影响（Claude Code 不会主动调）。

> 上表只列 skills。完整工作流还包括 1 个手动脚本：`scripts/write-zentao-bug.ts`（失败用例写禅道 Bug，跑在 `/auto-testing` 后、`/cleanup` 前）。该脚本不进 auto-testing 自动流，避免误写到生产禅道。

---

## 八、不要做的事 ⚠️

| ❌ 不要 | 原因 |
|---|---|
| 删掉 `tests/ui/.gitkeep` 或 `tests/api/.gitkeep` | 空目录会被 find 忽略，自动检测失效 |
| 改 `tests/setup/db-verify.ts` 内的 SQL 安全门 | 安全门是防止 helper 误用，已 8/8 测试通过 |
| 把 `<TODO>` 字段留空但又跑 `/auto-testing` | 会触发 `databases.app` 未配置错误 |
| 直接删 `auto-testing-whitebox/` 目录 | 默认已关闭，留着零成本，将来想用不用从头设计 |
| 在 spec 里直接写 `INSERT/UPDATE/DELETE` | 安全门会抛错；测试数据用 trackData + cleanup 管理 |

---

## 九、一句话验证落地成功

```bash
npx playwright test --list 2>&1 | tail -3
```
能看到 spec 列表 = 落地成功。
