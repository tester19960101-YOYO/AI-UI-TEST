---
name: auto-testing
description: 自动化测试总编排技能（分层架构入口）。当用户输入 /auto-testing、"执行测试"、"跑测试"、"全套测试"、"回归测试"、"自动化测试"等指令时调用。支持参数：/auto-testing 默认会自动检测项目能力（有无 UI spec/API spec/DB 配置）只跑可用层、/auto-testing ui 只跑 UI、/auto-testing api 只跑 API、/auto-testing all 强制全套、/auto-testing 模块名 限定模块；附加 --no-db 开关可关闭 DB 验证（不推荐）。优先级原则：用户参数 > 自动检测，参数显式指定时跳过检测。本技能只做编排不做执行，按以下流程委托：前置检查（含自动检测）→ 读取测试用例文档 → 服务就绪 → 分层执行（仅启用的层）→ DB 验证（每条变更类用例后立即核对）→ 清理 → 报告。失败处理：API 失败仍跑 UI、UI 失败对照 API 定位、db-verify 失败直接判 fail。白盒测试默认不启用。
---

# 自动化测试（编排与控制）

本技能负责 **整体流程编排**：前置检查 → 用例设计 → 服务就绪 → 执行测试 → 清理 → 报告。
具体 **执行** 由子技能完成。

---

## 子技能委托表

| 测试类型      | 委托技能                       | 职责                                                  | 是否必选         |
|--------------|-------------------------------|------------------------------------------------------|-----------------|
| UI 测试      | `auto-testing-frontend`       | 浏览器操作、元素定位、交互验证、截图、断言             | 有前端则必选     |
| API 测试     | `auto-testing-backend`        | curl/脚本请求、认证、响应校验、异常路径验证            | 有后端则必选     |
| 数据库验证   | `auto-testing-db-verify`      | 通过 mysql2 直连（或 MCP）执行只读 SELECT，验证数据写入 | 有数据变更则必选 |
| 测试数据生成 | `test-data-faker`             | Python Faker 生成 Excel/CSV/JSON 模拟数据             | 按需选用         |
| ~~白盒测试~~ | ~~`auto-testing-whitebox`~~   | ~~源码分析、Mock 隔离、分支覆盖~~                      | 🔕 默认关闭     |

> **白盒测试默认不启用**。如需启用，用户须明确指令"做白盒测试"、"覆盖率分析"等，编排器才委托 `auto-testing-whitebox`。

---

## 核心设计

1. **数据库验证不是独立测试类型，而是 UI/API 测试的后置验证步骤**
   每条涉及数据变更的用例完成后，必须立即委托 db-verify 执行 SELECT 校验数据库实际状态，
   防止"UI 显示成功但数据未持久化"的伪通过。

2. **委托不重叠**
   每个子技能职责边界清晰，编排器只做协调不做底层执行。
   子技能之间不互相调用，统一由编排器调度。

3. **失败分层处理**

| 失败层      | 后续动作                                       |
|------------|------------------------------------------------|
| API 失败    | 继续跑 UI（验证前端是否做了兜底）               |
| UI 失败     | 对照同路径 API 结果，定位在前端还是后端         |
| db-verify 失败 | 即使 UI/API 显示成功也判 fail（数据未持久化） |
| ~~白盒失败~~ | 仅在用户启用白盒时生效；默认不跑               |

---

## 编排流程

```
用户发送 /auto-testing [需求/模块/PR]
         │
         ▼
┌────────────────────────────────────┐
│ Step 1  前置检查 + 自动检测           │
│ · 解析用户参数（ui/api/all/模块名）   │
│ · 自动检测项目能力（见下方检测规则）   │
│ · 决定本次启用哪些层                  │
│ · 检查 project.config.ts 完整性       │
│ · 调用 init-run 初始化执行结果文件：   │
│   npx tsx scripts/init-run.ts \       │
│     --layer=<ui|api|all> \            │
│     --priority=<本次执行的优先级>     │
│     --module=<本次执行的模块>         │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 2  读取测试用例文档              │
│ · 读 docs/test-cases/{模块}.md      │
│ · 解析用例 ID、四要素、优先级         │
│ · 按"是否数据变更"标记是否需 db-verify│
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 3  服务就绪                     │
│ · 启动后端服务（如有）                │
│ · 启动前端 dev server（如有）        │
│ · 按需委托 test-data-faker 生成数据  │
│ · 健康检查通过后才继续                │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 4  分层执行（仅启用的层）         │
│ · API：auto-testing-backend         │
│ · UI：auto-testing-frontend         │
│ · 每条变更类用例后立即委托 db-verify  │
│ · 每条用例完毕后子技能必须调用：        │
│   npx tsx scripts/record-result.ts \  │
│     --id=TC_XXX --status=<pass|fail>  │
│     --time=<Xs> --actual="..."        │
│     （失败时必须 --bug-title/--bug-body）│
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 5  清理                         │
│ · 测试数据清理（委托 cleanup 技能）   │
│ · 临时文件清理                       │
│ · 服务关闭                           │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 6  报告（默认自动生成）           │
│ · 除非用户附加 --no-report，否则必做   │
│ · 先调用 `npx tsx scripts/finish-run.ts` │
│   （汇总 summary，写入 history.json）  │
│ · 再调用 `npx tsx scripts/build-report.ts` │
│   参数透传 --priority 和 --module      │
│ · 生成后立即跑 JS 语法自检             │
│ · 失败用例 + db 实际值 + 回归徽章       │
│ · ⚠️ 禅道 Bug 写入**不自动触发**         │
│   需用户手动运行：                     │
│   npx tsx scripts/write-zentao-bug.ts \│
│     [--confirm] （默认 dry-run）        │
│   规范见 tests/CLAUDE.md 第八章         │
│ · 输出：✅ 报告已生成 docs/testReport/... │
└────────────────────────────────────┘
```

---

## 自动检测规则（Step 1 用）

**优先级原则：用户参数 > 自动检测**
若用户明确指定 `ui` / `api` / `all`，**完全以参数为准**，跳过检测。
仅当用户未指定层（即 `/auto-testing` 或 `/auto-testing <模块名>`）时，才执行自动检测。

### 三层启用规则

| 层 | 自动启用条件（任一满足即启用）|
|---|---|
| **frontend（UI）**| `tests/ui/` 目录存在且含 `*.spec.ts`<br>或 `project.config.ts` 的 `project.url` 非占位符 |
| **backend（API）**| `tests/api/` 目录存在且含 `*.spec.ts`<br>或 `project.config.ts` 的 `backend.url` 非空字符串 |
| **db-verify（DB）**| `project.config.ts` 的 `databases.app.name` 和 `databases.app.password` 均非占位符（不为空、不含 `<TODO>`）|

### 检测命令（编排器执行）

```bash
# 1. 检查 UI spec
find tests/ui -name '*.spec.ts' 2>/dev/null | head -1

# 2. 检查 API spec
find tests/api -name '*.spec.ts' 2>/dev/null | head -1

# 3. 检查 DB 配置（grep project.config.ts）
grep -E '^\s*name:\s*[^<]' project.config.ts && grep -E '^\s*password:\s*[^<]' project.config.ts
```

### 检测结果输出（必须给用户看）

执行检测后，必须先输出本次启用方案，等用户确认（或 3 秒无响应后自动开始）：

```
🔍 项目能力检测结果：
   ✅ UI 测试    （检测到 tests/ui/index-*.spec.ts）
   ❌ API 测试   （未检测到 tests/api/ 或 backend.url）
   ✅ DB 验证    （databases.app 已配置完整）

📋 本次将执行：UI + DB 验证（跳过 API）
   如需强制启用 API：/auto-testing api
   如需关闭 DB 验证：附加 --no-db
```

### 用户参数覆盖示例

| 检测结果 | 用户输入 | 实际执行 |
|---------|---------|---------|
| 仅 UI | `/auto-testing` | UI + DB |
| 仅 UI | `/auto-testing api` | ⚠️ API（强制，会失败但用户明确要求）|
| UI + API | `/auto-testing` | UI + API + DB（全套）|
| UI + API | `/auto-testing ui` | 只 UI + DB |

---

## 用例必须的"四要素"

每条用例必须明确：

| 要素     | 说明                          | 委托技能              |
|---------|------------------------------|----------------------|
| 触发     | 调用哪个接口 / 点击哪个按钮    | backend / frontend   |
| 断言     | UI 显示什么 / API 返回什么    | backend / frontend   |
| 持久化   | 数据库应该有什么变化           | **db-verify**（必做）|
| 副作用   | 触发的消息、日志、推送等       | 额外验证             |

---

## 关键约束

- 编排器不做底层执行，所有具体动作必须委托给子技能
- 子技能间不互相调用，统一由编排器协调
- 任何一层失败必须输出 **原始日志而非摘要**，便于根因定位
- 数据库验证只读 SELECT，永不 INSERT/UPDATE/DELETE
- **禅道 Bug 写入永不自动触发**（避免意外写入）。编排器 Step 6 完成后仅提示用户手动运行 `scripts/write-zentao-bug.ts`，默认 dry-run，需 `--confirm` 才真写。详见 tests/CLAUDE.md「八、禅道 Bug 写入规范」

---

## 调用参数（重要）

支持以下参数组合，**用户输入即执行对应路径**：

| 参数语法                          | 执行内容                                         |
|---------------------------------|------------------------------------------------|
| `/auto-testing`                 | 全套（API + UI + DB 验证）                       |
| `/auto-testing all`             | 同上（显式写法）                                 |
| `/auto-testing ui`              | 只跑 UI 测试 + DB 验证                           |
| `/auto-testing api`             | 只跑 API 测试 + DB 验证                          |
| `/auto-testing <模块名>`         | 全套，但只针对指定模块                            |
| `/auto-testing ui <模块名>`      | 只跑该模块的 UI                                  |
| `/auto-testing api <模块名>`     | 只跑该模块的 API                                 |
| `--no-db`                       | 附加开关：关闭 DB 验证（⚠️ 失去"伪通过"防护，慎用）|
| `--workers=N`                   | 附加开关：并行执行（需 spec 已支持并行）          |
| `--no-report`                   | 附加开关：跳过自动生成测试报告（默认执行完必生成） |

### 调度分支表（按参数选委托）

| 参数包含       | 委托 backend | 委托 frontend | 委托 db-verify | 生成报告 |
|--------------|------------|--------------|---------------|---------|
| 默认/`all`   | ✅          | ✅            | ✅（变更类用例）| ✅      |
| `ui`         | ❌          | ✅            | ✅（变更类用例）| ✅      |
| `api`        | ✅          | ❌            | ✅（变更类用例）| ✅      |
| `--no-db`    | 同上        | 同上          | ❌（不推荐）   | 同上    |
| `--no-report`| 同上        | 同上          | 同上          | ❌      |

### 自然语言触发也支持

| 用户说法                    | 等价指令              |
|---------------------------|---------------------|
| "只跑 UI 测试"              | `/auto-testing ui`  |
| "只测接口" / "只跑 API"     | `/auto-testing api` |
| "跑全套测试"                | `/auto-testing all` |
| "测一下用户管理模块"          | `/auto-testing 用户管理` |
| "跑测试但先别出报告" / "不要自动生成报告" | `/auto-testing --no-report` |

---

## 使用示例

```
/auto-testing                    → 全套 + 自动生成报告
/auto-testing ui                 → 只跑 UI（含 DB 验证）+ 自动生成报告
/auto-testing api                → 只跑 API（含 DB 验证）+ 自动生成报告
/auto-testing 用户管理            → 全套，但只该模块 + 自动生成报告
/auto-testing ui 用户管理 --no-db → 只跑该模块 UI 且不验证 DB（不推荐）
/auto-testing --no-report        → 全套，但跳过自动生成报告
```

### Step 6 报告生成的具体命令

- 完整执行范围（默认/`all`）：`npx tsx scripts/build-report.ts`
- 指定优先级：`npx tsx scripts/build-report.ts --priority=P0,P1`
- 指定模块：`npx tsx scripts/build-report.ts --module=用户管理`
- 优先级+模块组合：`npx tsx scripts/build-report.ts --priority=P0 --module=用户管理`

> 报告输出路径：`docs/testReport/<项目名称>测试报告<YYYYMMDDHHmm>.html`
> 生成后必做 `node --check` 自检（见 CLAUDE.md 「测试报告格式规范 → 报告生成后自检」）
