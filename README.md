# testTemplate · 全栈自动化测试模板

基于 Playwright + mysql2 + Claude Code skills 的分层测试骨架：**UI / API / DB 验证** 三层，配套 11 个技能（`/init-project`、`/req-analysis`、`/test-plan`、`/test-cases`、`/auto-testing` 及 4 个子技能 + `/cleanup`）+ 1 个手动脚本（`scripts/write-zentao-bug.ts` 把失败用例写入禅道 Bug 系统），可直接落地全栈项目。

---

## 文档入口

| 场景 | 看这里 |
|------|-------|
| 了解架构、技能体系、写用例/spec 的规范 | [CLAUDE.md](CLAUDE.md) |
| 把模板接入新项目（3 步迁移 + FAQ）| [MIGRATE.md](MIGRATE.md) |
| UI / API / DB 三层执行细节 | [tests/CLAUDE.md](tests/CLAUDE.md) |
| 需求解读 / 测试计划 / 用例 生成规范 | [docs/CLAUDE.md](docs/CLAUDE.md) |

---

## 当前项目状态

> 首次跑完 `/auto-testing` 后，把实际数据填入本表。
>
> | 阶段 | 产出 |
> |------|------|
> | 初始化 | [project.config.ts](project.config.ts)（待 `/init-project` 填入） |
> | 需求解读 | 待 `/req-analysis` 输出 |
> | 测试计划 | 待 `/test-plan` 输出 |
> | 测试用例 | 待 `/test-cases` 输出 |
> | UI 自动化 | 待 spec 实现 |
> | **P0 可执行率** | 待首次执行后填入 |

---

## 快速命令

```bash
# 首次落地
npx playwright install chromium
npm install
npx tsx scripts/reset-for-new-project.ts   # 清除上个项目痕迹（如果是首次从模板复制的）

# 按顺序走标准工作流
/init-project       # 首次：爬菜单、写 project.config
/req-analysis       # 需求文档 → 需求解读文档.md
/test-plan          # → 测试计划.md
/test-cases         # → 各模块 .md 用例
/auto-testing       # 执行自动化测试（默认执行完自动生成报告）

# 失败用例写入禅道 Bug（手动触发，可选；不进 auto-testing 自动流）
npx tsx scripts/write-zentao-bug.ts                # 默认 dry-run 预览
npx tsx scripts/write-zentao-bug.ts --confirm      # 真写入（需 .env.local 配 ZENTAO_PASSWORD）

# 日常回归
npx playwright test tests/ui/ --workers=1

# 手动生成 HTML 测试报告（读 last-run.json + 截图 + md 元数据）
npx tsx scripts/build-report.ts                    # 全量
npx tsx scripts/build-report.ts --priority=P0      # 按优先级过滤
npx tsx scripts/build-report.ts --module=<模块名>  # 按模块过滤

# 历史截图一次性迁移为 last-run.json（仅首次升级到严格模式时需要）
npx tsx scripts/migrate-from-screenshots.ts --priority=P0

# 清理 TS 时间戳标记的测试数据
/cleanup
```

---

## 目录

```
testTemplate/
├── CLAUDE.md                 # 架构 + 技能体系 + 分批规范
├── MIGRATE.md                # 新项目落地速查（3 步迁移）
├── template.config.json      # 模板/实例分层配置（reset 脚本读此文件执行）
├── project.config.ts         # 唯一配置来源（项目/账号/模块/DB）
├── playwright.config.ts      # Playwright 配置（已注入 db-verify 执行器）
├── auth/                     # 各角色 session（auth.setup.ts 生成）
├── templates/                # 占位模板（供 reset 脚本还原 config/api-helpers/README）
│   ├── project.config.ts.template
│   ├── api-helpers.ts.template
│   └── README.md.template
├── scripts/                  # 报告生成 + 执行结果管理 + reset 脚本
│   ├── reset-for-new-project.ts  # 一键清理 + 重置（模板/实例分层引擎）
│   ├── test-runner-api.ts    # 核心 API（initRun/recordResult/finishRun，原子写 + schema 校验）
│   ├── init-run.ts           # CLI：开始一次执行，写入 meta
│   ├── record-result.ts      # CLI：每条用例完毕登记结果（原子追加）
│   ├── finish-run.ts         # CLI：结束执行，写 summary + 追加到 history.json
│   ├── build-report.ts       # CLI：读 last-run + history + md 元数据生成单文件 HTML
│   ├── report-template.ts    # HTML 三栏布局模板（内嵌 CSS/JS）
│   ├── report-parsers.ts     # 解析 docs/test-cases/*.md
│   ├── report-generator.ts   # Playwright Reporter 入口（自动触发报告生成）
│   └── migrate-from-screenshots.ts  # 一次性把历史截图登记为 last-run.json
├── tests/
│   ├── CLAUDE.md             # UI / API / DB 执行规范（含数据独立性 7 条硬性规则）
│   ├── setup/                # db-verify、api-helpers、track-data、auth.setup
│   ├── ui/
│   │   ├── examples/         # 参考样板（reset 永不清理）
│   │   │   └── archived.example.spec.ts  # 解耦规范的参考实现
│   │   └── (按模块写 *.spec.ts)
│   └── api/                  # API spec（按需）
├── docs/
│   ├── CLAUDE.md             # 需求解读/测试计划/用例 规范（含用例类型判定规则）
│   ├── requirements/         # 需求文档 + 解读文档
│   ├── test-plan/            # 测试计划
│   ├── test-cases/           # 各模块用例 .md
│   ├── screenshots/          # 截图（TC_XXX.png）
│   ├── testReport/           # HTML 测试报告 + last-run.json + history.json
│   └── cleanup-data.json     # /cleanup 追踪文件
└── .claude/skills/           # 11 个 Claude 技能（5 工作流 + 6 分层执行）
```

---

## 安全约束（不可绕过）

- `db-verify.ts` 只允许 `SELECT` 开头，违反即抛 `DBVerifyForbiddenSQLError`
- 测试数据全部带 `_TS{YYYYMMDDHHmmss}` 后缀；`/cleanup` 永不删非 TS 标记数据
- 禅道 Bug 写入只 `INSERT`，不 `UPDATE/DELETE`
- `.claude/settings.json` **不要**存放明文数据库凭据；用环境变量或 keychain

# AI-UI-TEST
