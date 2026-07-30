# 全栈自动化测试模板项目

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                       分层测试架构（auto-testing 编排）                        │
└─────────────────────────────────────────────────────────────────────────────┘

  ┌──────────────┐     ┌──────────────┐     ┌──────────────┐
  │  需求文档     │     │  测试系统     │     │  登录账号     │
  │  .docx       │     │  URL/API     │     │  各角色       │
  └──────┬───────┘     └──────┬───────┘     └──────┬───────┘
         └────────────────────┴────────────────────┘
                              │
                              ▼
         ┌────────────────────────────────────────┐
         │    工作流准备阶段（与现有项目一致）       │
         │                                        │
         │  /init-project  →  生成 project.config │
         │  /req-analysis  →  需求解读文档.md      │
         │  /test-plan     →  测试计划.md          │
         │  /test-cases    →  各模块用例.md        │
         └────────────────────┬───────────────────┘
                              │
                              ▼
         ┌────────────────────────────────────────┐
         │           /auto-testing                │
         │            （总编排）                    │
         └────┬──────┬──────┬──────┬──────────────┘
              │      │      │      │
              ▼      ▼      ▼      ▼
         ┌──────┐┌──────┐┌──────┐┌──────┐
         │backend││frontend││db-verify││faker│
         │ API  ││  UI  ││ DB   ││数据  │
         │有后端││有前端││有变更││按需  │
         │必选  ││必选  ││必选  ││选用  │
         └──┬───┘└──┬───┘└──▲───┘└──────┘
            │       │      │
            └───────┴──────┘
                每条变更类用例
                必须委托 db-verify

         🔕 auto-testing-whitebox（白盒）默认关闭，
            仅当用户明确要求"做白盒测试"时才启用
                              │
                              ▼
         ┌────────────────────────────────────────┐
         │  禅道 Bug 写入（手动触发，可选）          │
         │  npx tsx scripts/write-zentao-bug.ts   │
         │     --confirm                          │
         │  · 数据源：last-run.json 失败用例        │
         │  · 不进自动流，避免误写入到生产禅道       │
         │  · 默认 dry-run，需 --confirm 才真写    │
         └────────────────────┬───────────────────┘
                              ▼
         ┌────────────────────────────────────────┐
         │   /cleanup     →  清理 TS 标记数据      │
         │   （务必在禅道写入后跑，避免误清截图）    │
         └────────────────────────────────────────┘
```

---

## 技能体系

### 工作流技能（5 个，复用自单层版本）

| 技能          | 触发                | 职责                                  |
|---------------|--------------------|--------------------------------------|
| `init-project`| `/init-project`    | 爬取菜单 + 生成 project.config.ts    |
| `req-analysis`| `/req-analysis`    | 需求文档双源解读，输出九章节文档       |
| `test-plan`   | `/test-plan`       | 输出十章节测试计划                    |
| `test-cases`  | `/test-cases`      | 各模块独立 .md 用例文件                |
| `cleanup`     | `/cleanup`         | 按 cleanup-data.json 清理测试数据     |

### 分层执行技能（6 个，本模板新增）

| 技能                       | 触发                           | 必选条件          |
|---------------------------|-------------------------------|------------------|
| `auto-testing`            | `/auto-testing`（用户唯一入口）| 总编排           |
| `auto-testing-frontend`   | 由编排器委托                   | 有前端则必选      |
| `auto-testing-backend`    | 由编排器委托                   | 有后端则必选      |
| `auto-testing-db-verify`  | 由编排器/其他子技能委托         | 有数据变更则必选  |
| `test-data-faker`         | 由编排器委托或手动              | 按需选用         |
| `auto-testing-whitebox`   | 用户明确指令时才启用            | 🔕 默认关闭      |

---

## 落地新项目时的步骤

```
1. 复制整个 testTemplate 目录到新项目根目录
2. 修改 project.config.ts 里的 <TODO> 字段：
   - project.* —— 项目名/URL/禅道产品名
   - accounts —— 各角色账号
   - databases.app —— 业务库连接（db-verify 必需）
   - zentao.* —— 禅道 URL / 登录账号 / 默认指派人 / DB 连接（写入 Bug 必需,登录密码走 .env.local）
3. 首条 spec 参考样板：[tests/ui/examples/new-paradigm.template.spec.ts](tests/ui/examples/new-paradigm.template.spec.ts)（业务中性、模板层永久保留、整组默认 `.skip`）。
   展示完整新范式：共用参考数据 `beforeAll` 造一次 + 用例主体每条 `test()` 正文前几行造 + API-prep 与 UI-prep 两种造数据场景。
   落地新项目时：复制到 `tests/ui/{模块}.spec.ts`、相对路径少一级、去掉 `.skip`、替换 API 路径与 db-verify 表字段、在 `api-helpers.ts` 扩展业务方法。
   API 模板样板同理：[tests/api/examples/example.template.spec.ts](tests/api/examples/example.template.spec.ts)。
4. 按需补充骨架技能的实际工具：
   - auto-testing-backend  →  补 HTTP 客户端 spec
   - test-data-faker       →  补 scripts/faker/{entity}.py
   - auto-testing-whitebox →  仅在需要白盒覆盖率时再补单元测试套
5. 启动正常工作流：`/init-project` → `/req-analysis` → `/test-plan` → `/test-cases` → `/auto-testing` → （手动）`scripts/write-zentao-bug.ts --confirm`（失败用例写禅道 Bug）→ `/cleanup`
```

---

## 与单层版本（dumengUi）的区别

| 维度          | 单层版本（test-exec）         | 本模板（auto-testing）             |
|--------------|------------------------------|-----------------------------------|
| 适用项目      | 纯外部 UI 测试                | 全栈项目（前端+后端+数据库）       |
| 编排方式      | 单技能内部跑完                | 拆 5 个子技能，编排器委托          |
| DB 验证      | 不做（仅文档提及）             | **强制激活** —— 每条变更类用例必做 |
| 白盒测试      | 不涉及                        | 🔕 默认关闭（保留可选）            |
| API 测试      | 不涉及                        | 有后端则必选                      |
| 数据生成      | 手动 TS 后缀                  | 可委托 faker 批量生成              |

---

## 分批工作通用规范

所有长任务（需求解读、测试计划、用例生成、测试执行）禁止一次性全量输出，必须遵循：

| #  | 规则        | 说明                                     |
|----|------------|------------------------------------------|
| 1  | 分批执行    | 每次只处理一个批次，以功能模块为单位划分   |
| 2  | 追加模式    | 每批次输出追加到同一文件，不覆盖已有内容   |
| 3  | 进度感知    | 开始前检查文件是否已存在，已存在则续写     |
| 4  | 执行前公示  | 任务开始前必须先输出执行计划，等待确认     |
| 5  | 手动续批    | 每批次完成后等"继续"指令再执行下一批次     |
| 6  | 中断响应    | 批次间收到非"继续"指令，优先响应          |

详细规范见各子技能 SKILL.md。

---

## 子目录规范文件（自动加载）

- `docs/CLAUDE.md` → 需求解读 / 测试计划 / 测试用例 详细规范
- `tests/CLAUDE.md` → UI / API / DB 验证 三层执行规范（白盒为可选附录）

---

## 安全约束

- 业务库 db-verify **永不写入**（db-verify helper 内置 SELECT-only 安全门）
- 业务库 **唯一例外:cleanup 软删**(详见 `tests/CLAUDE.md` § 三「cleanup 软删例外」)
  - 仅 `cleanup` 技能、用户明确授权后允许
  - 仅 `UPDATE ... SET DELETE_FLAG='DELETED'`(可附 `UPDATE_TIME=NOW()`),永禁 `INSERT/DELETE/DROP/TRUNCATE/ALTER`
  - WHERE 必须同时含 `name REGEXP '_TS[0-9]+'`(或精确 IN cleanup-data.json) **且** `DELETE_FLAG='NOT_DELETE'`
  - 执行前必须 SELECT 备份待变更 ID 到 `/tmp/soft_delete_backup_<ts>.tsv`,供回滚
- 禅道 Bug 写入(混合架构,详见 `tests/CLAUDE.md` 第八章):
  - 创建 bug 走 HTTP REST API(POST)
  - 截图上传走 Playwright 粘贴(KindEditor paste event)
  - DB 端仅 **2 个受限 UPDATE**(`zt_file` 绑定 + `zt_bug.steps`),严格 WHERE 限定本 session 用户刚产生的数据,不动别人的记录
  - 登录密码从 `.env.local` 读,不进 git
- 测试数据带 TS 时间戳后缀，避免重复执行冲突
- 系统初始数据 / 非 TS 标记数据 永不清理




## 测试报告规范

**输出路径：**
- 报告：`/docs/testReport/<项目名称>测试报告<年月日时分>.html`
- 截图：`/docs/screenshots/TC-001.png`（截图命名与用例 ID 完全一致）
- 执行结果：`/docs/testReport/last-run.json`（本次执行的完整结果，由 record-result 累积）
- 历史记录：`/docs/testReport/history.json`（按用例 ID 累积的跨批次历史，用于回归对比）

报告为**单文件 HTML**，内嵌所有 CSS 和 JS，无外部依赖，可直接双击打开。

### 报告生成流程（严格模式，执行结果驱动）

测试执行与报告生成通过以下 4 个脚本串联：

| 脚本 | 触发时机 | 职责 |
|------|---------|------|
| `scripts/init-run.ts` | 每次 `/auto-testing` 开始时 | 清零 last-run.json，写入本次 scope / env / version 到 meta |
| `scripts/record-result.ts` | 每条用例完毕后（agent / spec 必调）| 追加一条结果到 last-run.json（原子写入 + schema 校验）|
| `scripts/finish-run.ts` | 全部用例执行完毕 | 写 summary，把本次每条结果 append 到 history.json |
| `scripts/build-report.ts` | finish-run 之后 | 读 last-run.json + history.json + md 元数据，生成单文件 HTML |

**数据来源优先级（严格模式）：**
1. `last-run.json` 有该用例条目 → 以它为权威（status / steps / actual / bug / time / retries）
2. `last-run.json` 无条目但有截图 → status = **fail**，actual 标注"仅有截图无执行记录"（防伪通过）
3. 既无条目也无截图 → 不纳入报告

**回归对比**（按用例 ID 隔离历史，不按 scope）：
- 🔴 **新失败**：本次 fail & 上次 pass（回归信号）
- 🟢 **新修复**：本次 pass & 上次 fail
- ⚠️ **稳定失败**：连续 ≥ 2 次 fail
- ⚡ **Flaky**：近 3 次中出现过跳变（环境/时序/数据污染问题）

**历史快照迁移**：已有截图但从未走过 record-result 流程时，跑 `npx tsx scripts/migrate-from-screenshots.ts` 一次性把现有截图登记为 pass，之后按严格模式运行。

## 测试报告格式规范

报告必须为**单文件 HTML**（内嵌 CSS/JS、无外部依赖）。具体实现位于 [scripts/report-template.ts](scripts/report-template.ts)，数据字段定义见 `CaseData` 接口（[scripts/report-generator.ts](scripts/report-generator.ts)）。以下为契约级约束，修改实现时必须遵守——细节（配色值、字号、CSS 类名、HTML 片段）以代码为准，不在本文重复。

### 布局契约

- 顶部 Header：`平台名称 · 自动化测试报告` | 执行日期 / 环境 / 版本 / 状态胶囊
- 三栏布局：
  - **左栏**：总览过滤（全部/通过/失败/阻塞）+ 类型过滤（功能/边界/异常/权限）+ **本次变化**过滤（新失败/新修复/稳定失败/Flaky）+ SVG 圆环统计（悬浮段显示 tooltip：个数 + 百分比）
  - **中栏**：按模块分组，**默认折叠**；每条用例在 ID 旁显示优先级（P0/P1/P2）胶囊和回归徽章（🔴/🟢/⚠️/⚡）；点击左栏"类型"时顶部显示子过滤栏（全部/通过/失败/阻塞），点击"总览"时隐藏
  - **右栏**：三 Tab（总览 / 历史 / 重试次数）；详情头显示回归徽章 + 缺失执行记录提示

### 数据与状态契约

- `CaseData` 接口 = 单条用例数据；修改字段集时必须同步 [report-template.ts](scripts/report-template.ts) 与 [report-parsers.ts](scripts/report-parsers.ts)
- `partial` 状态在展示与统计中**等同于 fail**（不单独分类），统一用 `function isFail(s) { return s === 'fail' || s === 'partial'; }`
- 所有统计数字**必须由 JS 动态计算**（通过数、失败数、阻塞数、各类型数、圆环弧长、图例百分比），HTML 中不得硬编码

### 附件渲染契约

- `screenshot` 有值 → 蓝色 `<a target="_blank">` 可点击链接（📷 查看截图）
- `screenshot` 为 `null` → 灰色禁用态文案（📷 截图已清除（需重新执行测试））
- `dataFile` 有值 → 在"测试数据"行下方追加下载链接（`download` + `target="_blank"`）
- `dataFile` 为 `null` → 不渲染该行
- 截图/附件路径均为**相对路径**（基准：报告文件所在目录 `/docs/testReport/`）

### 截图触发时机

- 每条用例最后一个操作步骤完成后立即截图（通过与失败均需）
- 执行中发现实际结果与预期不符时立即截图
- **禁止事后补截**——批次结束后统一补截无法还原发现缺陷时的页面状态

### 报告生成后自检（必做，未通过不得交付）

1. `cases` 数组字段值**必须用反引号**包裹（模板字符串）；字段值含反引号时用 `\`` 转义
2. 含 `</script>` 的字符串必须转义为 `<\/script>`（避免 HTML 解析器提前关闭脚本块）
3. 执行 `node --check`：抽取 `<script>` 块 → 写临时 `.js` → `node --check` 确认无语法错误
4. 发现错误立即定位修复后重检，确认通过再交付

---