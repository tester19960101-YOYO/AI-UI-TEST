# 自动化测试执行规范（分层架构）

本规范覆盖 **UI / API / DB 验证** 三层测试的执行细节，配合 `auto-testing` 编排器使用。
白盒测试规范作为可选附录保留（默认不启用）。
具体由各子技能调度执行，本文档定义共同的范式与约束。

---

## 一、UI 测试规范（auto-testing-frontend）

### 执行模式

采用 **Playwright 脚本 + CLI 执行** 为主，失败时用 **临时探查 spec（explore-*.spec.ts）** 勘察实际 UI。
MCP 浏览器属**可选辅助**，不依赖；骨架里无 MCP 也能完整跑通。

### 入口状态检测

```
auth/<role>.json 是否存在？
├── 否 → 执行 auth.setup.ts 生成全部角色 session，再继续
└── 是 → 直接复用，跳过登录

tests/ui/<spec>.spec.ts 是否存在？
├── 否 → 方案 B：读 docs/test-cases/*.md 直接写 spec（md 已含探查过的
│        字段名）；首跑若失败看 test-results/trace.zip + screenshot
│        修选择器，必要时写 explore-*.spec.ts 临时勘察
└── 是 → 快速路径：直接 CLI 执行
```

### 选择器优先级

| 优先级    | 类型              | 示例                                              |
|----------|-------------------|--------------------------------------------------|
| 1（最优）| `getByRole`       | `getByRole('textbox', { name: '账号' })`         |
| 2        | `getByLabel`      | `getByLabel('账号')`                             |
| 3        | `getByPlaceholder`| `getByPlaceholder('请输入账号')`                 |
| 4        | `getByText`       | `getByText('保存')`                              |
| 5（慎用）| 属性选择器        | `locator('input[type="password"]')`              |
| **禁止** | 动态 class        | `locator('.ant-btn-primary')` —— UI 框架升级失效 |

### 等待策略

**禁止使用 `waitForTimeout` 超过 300ms**（仅动画等待例外）。

| 场景       | 正确写法                                                              |
|-----------|----------------------------------------------------------------------|
| 等接口返回 | `await page.waitForResponse(url => url.includes('/api/'))`           |
| 等元素出现 | `await locator.waitFor({ state: 'visible' })`                        |
| 等页面跳转 | `await page.waitForURL('**/target/**')`                              |
| 等列表刷新 | `await page.waitForResponse(r => r.url().includes('/list'))`         |

### 截图规范

#### 一行接入（主图 + 按需手动埋点）

每个 spec 顶部调一次 `setupCommonAfterEach(test)`，主图自动截，步骤帧按需埋：

```typescript
import { stepShot, setupCommonAfterEach } from '../setup/step-shot';

setupCommonAfterEach(test);
```

机制分三层：

1. **主图（默认必有）**：`docs/screenshots/<TC_ID>.png`，setupCommonAfterEach 在 afterEach 自动截。截图前等 `networkidle` + `animations: 'disabled'`，提升单帧准确度。**绝大多数失败场景，主图就是失败现场，足够说明问题**。

2. **错误帧（零侵入自动捕获，默认开启）**：`docs/screenshots/.steps/<TC_ID>/auto-error.png`。setupCommonAfterEach 在 beforeEach 注入 MutationObserver，监听以下 Ant Design 错误样式出现就自动截一张，**不需要任何 spec 改动**：
   - `.ant-form-item-explain-error`（表单字段下方红字）
   - `.ant-message-error`（顶部 message toast）
   - `.ant-notification-notice-error`（右侧 notification 通知）

   单条用例只截 1 张(避免 toast 多次触发刷屏)。

3. **手动埋点帧（按需，默认 0 张）**：仅在"前两层都拿不到证据"时才埋。文件路径 `docs/screenshots/.steps/<TC_ID>/NN-<label>.png`。
   ```typescript
   await stepShot(page, testInfo, 'fill-future-date');   // 关键测试值填入瞬间
   ```

**自动归档：**
- 用例 **passed** → setupCommonAfterEach 自动 `rm -rf .steps/<TC_ID>/`，只留主图
- 用例 **failed / timed-out / interrupted** → 主图 + 已埋的步骤帧均保留
- 用例 **重试** → `.steps/<TC_ID>__retry1/`、`__retry2/` 隔离不覆盖

**禁止事后补截** —— 截图必须在用例执行结束时实时触发，否则无法还原失败页面状态。

#### 何时埋 stepShot(克制原则:能不埋则不埋)

三层机制覆盖后,**绝大多数用例只靠"主图 + 自动错误帧"就够**。仅在以下**剩余场景**埋:

| 场景 | 为啥要埋(自动捕获覆盖不到) |
|---|---|
| 关键测试值的填入瞬间(如未来日期 2030-01-01、超长字符、特殊符号) | 主图截于 afterEach,此时弹窗可能已关 / 数据已写库 / 输入值看不见;自动错误捕获只在出现红字时触发,无红字的"产品 bug"场景失效 |
| 跨页跳转前的最后一帧 | 路由切换会清上下文,主图只能看到目标页 |

**不要埋的场景**(自动覆盖或主图够):
- 列表/详情纯展示
- CRUD 主流程
- 校验类用例(自动错误帧负责)
- 后端拦截类(主图能看到 toast)
- 字段格式校验(`expect` 断言 + DB 兜底足够)

#### 自动错误捕获的局限

| 局限 | 说明 |
|---|---|
| 只识别 Ant Design 错误样式 | 用 Element / 自研 UI 库的项目要改 `tests/setup/step-shot.ts` 顶部 `ERROR_SELECTORS` |
| 单条用例只截 1 张 | 防 toast 多次触发刷屏;若需要捕获多个错误瞬间,改 `errorFired` 逻辑 |
| 错误已存在(非新增)不会触发 | MutationObserver 只监听新增节点;页面初始就带错误的场景需要手动 stepShot |

#### 实测案例(TC_FOCUS_007 重复阻断,2026-05-09)

机制最终验证:

1. **spec 流程**:填表(姓名+生日与已有人员相同)→ 点保存 → 后端返回 "已存在" → Ant Design 弹出 `.ant-message-error` toast
2. **DOM 端**:MutationObserver 检测到新增节点匹配错误 selector,先 `scrollIntoView({block:'center'})` 让元素居中,再调用 `__autoErrorShot` binding
3. **Node 端**:captureFrame 等 80ms(toast 进入动画完成)→ `page.screenshot({ fullPage: true, animations: 'disabled' })`
4. **结果**:截到的图清晰显示 **❌ 该姓名和出生日期的人员已存在,无法继续操作**

整个过程 spec 一行代码不写。校验类用例 100% 自动覆盖红字证据。

注:此用例是 pass 的(因为校验生效阻断保存,DB 验证 cnt=0),所以 afterEach 会清掉 `.steps/TC_FOCUS_007/`,自动错误帧仅在用例失败时入报告。

#### Trace 全程回放(辅助 debug,不进报告)

`playwright.config.ts` 已配 `trace: 'retain-on-failure'`,失败用例会保留 `test-results/<TC>/trace.zip`。需要看完整操作回放时,两种方式:

```bash
# 方式 1:Playwright 内置 GUI(交互式 timeline + 网络 + 控制台)
npx playwright show-trace test-results/<TC>/trace.zip

# 方式 2:抽全部 action 帧到 .steps/<TC>/(命令行,生成静态 jpeg 序列)
npx tsx scripts/extract-trace-frames.ts
```

**注意：** 方式 2 会**覆盖** `.steps/<TC>/` 当前内容(包括 spec 内手动 stepShot 埋的)。仅用于 debug，不要在 reporter 流程里调用。

#### 单帧准确性硬规则（违反即返工）

自动错误帧捕获到的画面准不准，取决于 spec 自身有没有等关键状态稳定。**自动截图不能补救脏画面**：

| 反模式 | 后果 | 修法 |
|---|---|---|
| ❌ 提交后立即断言/退出，不等弹窗关 / 列表刷新 | 截到的是过渡动画或加载骨架屏 | 提交后 `await expect(toast).toBeVisible()` 或 `await expect(dlg).toBeHidden()` |
| ❌ 上一条用例的 modal 没关（残留 ant-modal-mask）| 下一条截图叠两层弹窗，主体被蒙版 | 每条用例 `goto` 重置页面（默认行为），不要在用例间手动切换 |
| ❌ 校验类用例 `Escape` 关弹窗后 afterEach 才截 | 红字证据丢失 | **去掉 Escape**，让弹窗保留到 afterEach |
| ❌ 长表单填到底部触发自动滚，被测字段在顶部不可见 | 截图定格在底部 | 断言后加 `await locator.scrollIntoViewIfNeeded()` 把字段滚到可视区 |
| ❌ DatePicker / Select 浮层未收起就截 | 浮层挡住关键内容 | 截图前 `await page.locator('.ant-picker-dropdown').waitFor({ state: 'hidden' })` |
| ❌ 网络请求未完成就截 | 看到 loading 而非结果 | spec 内提交后 `await page.waitForResponse(...)`；setupCommonAfterEach 主图已自动 `waitForLoadState('networkidle')` |

#### 校验类用例的"截图证据"硬规则（违反即返工）

校验类用例（必填校验 / 唯一性 / 区间冲突 / 重复阻断 等）必须能看到**被测字段下方的红色错误提示**或**报错 toast**。

**默认机制已覆盖**:setupCommonAfterEach 注入的自动错误帧负责捕获 `.ant-form-item-explain-error` / `.ant-message-error` / `.ant-notification-notice-error` 出现的瞬间(详见上文「错误帧」节 + 实测案例),spec 无需手动管。

**仍需 spec 配合的硬约束**(否则自动机制也救不了):

| 约束 | 原因 |
|---|---|
| 不要在断言后立即 `Escape` 关弹窗 | MutationObserver 触发后 captureFrame 是异步的,Escape 比截图早会让 fullPage 截到列表页 |
| 错误样式要在 spec 监测到的同一帧内仍存在 | 自动机制依赖 MutationObserver 实时触发,错误已存在(初始渲染就带错误)的场景不触发 — 此时退回手动 stepShot |

**正确写法模板：**

```typescript
test('TC_XXX 必填校验', async ({ page }, testInfo) => {
  // ... fill 部分字段（不填被测字段）...
  await dlg.getByRole('button', { name: /保\s*存/ }).click();

  // 1) 双重证据断言：UI 红字 + DB 兜底
  await expect(dlg).toBeVisible({ timeout: 3000 });
  await expect(page.getByText(/请输入.*被测字段/)).toBeVisible({ timeout: 5000 });
  const cnt = await dbSelect('SELECT COUNT(*) AS cnt FROM xxx WHERE NAME = ?', [testName]);
  expect(Number(cnt[0].cnt)).toBe(0);

  // 2) 把被测字段滚到可视区（弹窗长时必加）
  await dlg.getByPlaceholder('请输入被测字段').scrollIntoViewIfNeeded().catch(() => {});

  // 3) 不要 Escape 关弹窗 — afterEach 截图保留现场
  recordPass('TC_XXX', `${time}s`, '未填被测字段保存被阻断，UI 红字 + DB 无新记录');
});
```

> 下一条 test 开始时 `await page.goto(...)` 会自动离开当前页，残留弹窗不会污染。无需手动关闭。

#### 禁止软通过：硬断言硬规则（违反即返工）

**核心原则：每条 `recordPass` 都必须由"真断言通过"驱动，而不是由"环境/分支条件"驱动。**

> **机制兜底**：playwright 的硬断言（`expect(...).toBe(...)` 等）失败时会抛 `AssertionError`，框架会**自动**把整个 test 标记为 fail，后续 `recordPass` 不会执行——所以"先 expect 再 recordPass"等同于"全部断言通过才 pass"。本节规则只禁止**绕过这个兜底机制**的写法（即在没真断言或断言失败时仍调用 `recordPass`）。

**禁止的 4 种"软通过"反模式（一旦发现立即返工）：**

| # | 反模式 | 典型代码形态 | 危害 |
|---|---|---|---|
| 1 | **环境不足时直接放行** | `if (rowCount === 0) { recordPass(..., '前置不足跳过'); return; }` | 列表为空、前置缺失等真问题被掩盖成 pass，等于没测 |
| 2 | **现象记录型 if/else 双分支 pass** | `if (X) recordPass('X 行为出现') else recordPass('⚠ X 未出现，记录现象')` | 不论结果都 pass，断言形同虚设 |
| 3 | **探查型 / 优雅降级** | `if (await field.count()) { ...; recordPass } else { recordPass('字段不存在，跳过') }` | 字段缺失本身可能是产品 bug，不应 pass |
| 4 | **try/catch 吞断言异常 + recordPass** | `try { expect(...).toBe(...) } catch { recordPass('异常但记录通过') }` | 断言失败被吞，本该 fail 的用例伪装成 pass |

> **反模式 4 的边界**（避免误伤合法 try/catch）：
> - ❌ 禁止：`try { expect(...) } catch { recordPass(...) }` —— 包住了 expect, 吞掉断言异常
> - ✅ 允许：`try { 探查表是否存在 } catch { /* skip 该探查分支 */ }` —— 包住的是 helper / DB 查询的非关键操作, 不含 expect, 也不在 catch 里 recordPass
> - ✅ 允许：`try { 真验证 } catch { recordFail(...); throw e; }` —— catch 里转 fail+throw, 没吞异常
>
> 判定：**只看 `try { ... }` 里**有没有 `expect(...)` 而 catch 里有 `recordPass(...)`。两者同时成立才算违规。

**正确写法 = 二选一：**

| 情形 | 处置 |
|---|---|
| 真验证通过（断言成立）| `expect(...).toBe(...)` 或同等硬断言 → `recordPass` |
| 真验证失败（产品 bug）| `recordFail(id, time, actual, bugTitle, bugBody)` + `throw new Error(...)` 让 playwright 标 fail |
| 前置依赖未满足（非产品 bug，环境/数据不全）| **第一优先（必做）**：先搜本项目已有 helper 复用 —— 同模块别的 spec 或 `tests/setup/*.ts` 大概率已写好造数据 / 操作弹窗 / DB 查询等可复用函数，用 grep 搜函数名或被测 UI 文案再决定<br>**第二优先**：在 `beforeAll` / `test` 顶部 API/UI 自造前置（无现成 helper 时新写一个，写完放 `tests/setup/` 供后人复用）<br>**实在造不了（极少见）**：`recordResult --status=block` + `test.skip(true, reason)`，**不要 recordPass** |
| 字段/页面不存在（可能是 bug 也可能是产品改动）| 默认按 fail 处理 + 写 bug body 注明"或产品已删除该字段需更新用例"，让人评审 |

**正确写法模板：**

```typescript
// ✅ 正确：硬断言驱动 pass
test('TC_XXX', async ({ page }) => {
  // ...操作...
  expect(actualValue).toBe(expectedValue);  // 真断言
  expect(dbCnt).toBe(1);                    // DB 兜底
  recordPass('TC_XXX', time, `验证通过：${细节}`);
});

// ✅ 正确：环境不足 → block + skip（不是 pass）
test('TC_YYY', async ({ page }) => {
  await page.goto('/some/list');
  const rowCount = await page.locator('.ant-table-row').count();
  if (rowCount === 0) {
    execSync(`npx tsx scripts/record-result.ts --id=TC_YYY --status=block ` +
             `--actual=${JSON.stringify('环境前置: 列表为空, 需先 ...')} ` +
             `--bug-title=... --bug-body=... --role=...`);
    test.skip(true, '环境前置缺失');
    return;
  }
  // ...真验证...
});

// ❌ 错误：环境放行 = 软通过
test('TC_BAD', async ({ page }) => {
  if (!hasTask) {
    recordPass('TC_BAD', time, `列表为空, 视为前置依赖未满足`);  // ← 禁止
    return;
  }
});

// ❌ 错误：现象记录双分支
test('TC_BAD2', async ({ page }) => {
  if (rejected) recordPass(..., '已拒绝');
  else recordPass(..., '⚠ 未拒绝, 记录现象');  // ← 禁止
});
```

**自检清单（写完每个 test 必走）：**

```
[ ] 这条 test 里, 在 recordPass 调用之前的代码块中, 是否至少有一个真 expect(...) 断言?
    (不要求紧邻前一行, 但要确实有"被测的关键点"被 expect 校验过)
    若一个 expect 都没有, 或所有 expect 都是 expect(true).toBe(true) 这种废话 → 软通过, 必须改
[ ] 是否存在 if (条件) recordPass(A) else recordPass(B) 双分支？
    若有 → 改成 if (失败条件) recordFail+throw
[ ] 是否存在 if (字段不存在) recordPass(...) return？
    若有 → 改成 expect(field).toBeVisible() 或 recordResult --status=block
[ ] 是否有 `try { ... expect(...) ... } catch { recordPass(...) }` 形态?
    (注意: 仅当 try 里包了 expect 且 catch 里 recordPass 才违规;
     try 包 DB 探查 / helper 退化、catch 不调用 recordPass —— 都合法)
    若有违规 → 改成 catch 里 recordFail + throw, 不允许吞断言异常
[ ] actual 字段里是否含 "⚠"、"前置依赖未满足"、"记录现象"、"视为通过" 等字样？
    若有 → 几乎一定是软通过, 重审
[ ] 准备 block 之前，是否已 grep 同项目 tests/setup/*.ts 和 tests/ui/*.spec.ts 找过现成 helper？
    若没找过 → 几乎一定能复用某个已有函数把前置造起来，先用 helper 再决定是否真要 block
```

**违反后的处置：发现一条软通过用例 → 立刻 fix 到硬断言 → 重跑 → 写入新的 last-run。不允许"先这样跑着，下次再说"。**

#### 自动化检查（可选, 推荐落地）

人工自检会漏。可在 `package.json` / pre-commit hook 加几条简单 grep 把"软通过"的明显特征拦在合入前：

```bash
# 1) 检测 actual 字段含明显软通过关键字 (与 recordPass 同行)
grep -rEn "recordPass\(.*(⚠|前置依赖未满足|视为通过|记录现象|跳过验证|环境无法|前置不足跳过)" tests/ui/*.spec.ts && exit 1

# 2) 检测 if (...) recordPass(...) 后紧跟 return —— 典型环境放行
grep -rEn -A 1 "if \(.*===\s*0\)" tests/ui/*.spec.ts | grep -B 1 "recordPass" && exit 1

# 3) 检测 catch 块里直接 recordPass (反模式 4)
#    用 awk 严格匹配: 只在 catch { ... } 块内查 recordPass, 避免 grep -A N 的 fallthrough 误报
awk '
  /\} catch\b/ { in_catch=1; depth=0; next }
  in_catch {
    for (i=1; i<=length($0); i++) {
      c=substr($0,i,1)
      if (c=="{") depth++
      else if (c=="}") { depth--; if (depth<0) { in_catch=0; break } }
    }
    if (in_catch && /recordPass\(/) { print FILENAME":"NR" catch 块内 recordPass —— 软通过"; bad=1 }
  }
  END { if (bad) exit 1 }
' tests/ui/*.spec.ts

# 4) 列出所有 recordPass 调用前缺 expect 的 test (开发本地排查用)
#    用 awk 扫: 一个 test 块内 expect 数量 < 1 但 recordPass >= 1 → 高度怀疑
awk '/^\s*test\(/ { in_test=1; expects=0; passes=0; next }
     in_test && /expect\(/ { expects++ }
     in_test && /recordPass\(/ { passes++ }
     in_test && /^\s*\}\)/ { 
       if (passes > 0 && expects == 0) print FILENAME": test 块缺 expect 但调了 recordPass"
       in_test=0
     }' tests/ui/*.spec.ts
```

把上面 1-3 的 grep 串成 `npm run lint:soft-pass` 脚本, 在 CI 跑或手动跑都行。误报率低（验证通过的现有 spec 应当全部静默）, 命中即返工。

> 这些只是粗筛, 不能替代 4 关卡 + 自检清单的人工判断, 但能拦住 80%+ 的明显违规。



#### 复用现有 helper（block 之前必做）

**铁律：同一个项目里别人/自己之前写过能复用的代码，必须直接拿来用，不允许重复造轮子，更不允许因"懒得查"就 block。**

写新 test 之前按以下顺序查现成代码（**主路径用后缀模式，中文文案是辅助**）：

1. **列出全部 helper 函数（主路径，最稳）**：
   ```bash
   grep -rhn "^export.*function.*ViaUI\|^export.*function.*ViaApi\|^async function" tests/setup/*.ts
   grep -rhn "async \([a-z][a-zA-Z]*\)(" tests/setup/api-helpers.ts | head -40   # ApiClient 类的所有方法
   ```
2. **按业务关键字筛**：
   ```bash
   ls tests/setup/   # 看目录结构,helper 通常按业务命名 (xxx-ui-helpers.ts / xxx-api-helpers.ts)
   grep -l "<业务关键字>" tests/setup/*.ts tests/ui/*.spec.ts   # 中文菜单文案/按钮文案/SQL 表名 任选
   ```
3. **看同模块另一个 spec** —— 同模块的其他用例 99% 已造过类似前置数据,直接看正文前几行即可:
   ```bash
   grep -B 0 -A 30 "test.beforeAll\|test('TC_<同模块前缀>" tests/ui/<同模块>.spec.ts | head -60
   ```
4. **看 [tests/ui/examples/](tests/ui/examples/) 模板 spec** —— 业务中性的范式样板, 抄数据规划和断言结构

> **为什么后缀模式优先**: helper 函数体大多用 selector + locator, 不一定写中文文案; 但**函数命名**约定带 `ViaUI` / `ViaApi` 后缀（见下方"新写 helper 流程"），grep 后缀几乎必然命中所有可复用 helper。中文文案 grep 用作"按业务领域筛"的辅助。

**通用 helper 类型（每个项目都该有，按本项目实际命名查找）：**

| 类型 | 典型位置 | 用途 |
|---|---|---|
| 纯 API 造数据工厂 | `tests/setup/api-helpers.ts` | 不开浏览器、走 storageState 注入 token，发 HTTP 造前置；前置首选 |
| API 业务方法（按实体）| `tests/setup/api-helpers.ts` 的 `ApiClient` 类 | `createXxx(payload)` 写入 + `findXxxByYyy()` 反查；缺方法就加到类里 |
| UI 操作 helper（按业务）| `tests/setup/<entity>-ui-helpers.ts` | 把多步 UI 操作（弹窗 / picker / 多页跳转）抽成一个函数 |
| 通用弹窗填充 helper | `tests/setup/<entity>-ui-helpers.ts` | 部门选择器 / 日期 picker / 多步表单等共用片段 |
| DB 只读查询 | `tests/setup/db-verify.ts` 的 `dbSelect` | 带安全门，禁 INSERT/UPDATE/DELETE |

**新写 helper 的流程（找不到现成的才走这步）：**

1. 临时探查 spec（`explore-*.spec.ts`）抓 UI / 抓包确认实际操作路径
2. 把抽象出的可复用片段放 `tests/setup/<业务>-helpers.ts`，**而不是**留在 spec 里独占
3. 探查 spec 用完立刻删，sediment 留在 helpers 里
4. helper 命名遵循 `xxxViaUI` / `xxxViaApi` 后缀，便于 grep

**反例（违反即返工）：**

```typescript
// ❌ 反面教材: 没查 setup/, 自己重写一套部门 picker + 时限 DatePicker + 多步弹窗
test('TC_NEW_001', async ({ page }) => {
  await page.goto('/some/list');
  await page.waitForLoadState('networkidle');

  // 直接点行内某个入口 (没用 helper)
  const firstRow = page.locator('.ant-table-tbody .ant-table-row').first();
  if (!(await firstRow.isVisible({ timeout: 5000 }).catch(() => false))) {
    test.skip(true, '列表为空');   // ← 没造前置就跳过, 双重违规
    return;
  }
  await firstRow.getByText('某操作').click();

  // 自己重写"组织选择" picker (实际 setup/ 已有 selectDeptViaPicker 同款)
  const dlg = page.getByRole('dialog');
  await dlg.getByRole('button', { name: /选\s*择/ }).click();
  const picker = page.locator('.ant-modal:visible').filter({ hasText: '组织选择' });
  await picker.locator('.ant-tree-node-content-wrapper').filter({ hasText: '某部门' }).click();
  await picker.getByRole('button', { name: /\+?\s*添加/ }).click();
  await picker.getByRole('button', { name: /确\s*定/ }).click();

  // 自己写 DatePicker 填时限 (实际 setup/ 已有 fillAssignTaskDialog 包了这段)
  const dateInput = dlg.getByPlaceholder(/请选择.*时限|完成时间/);
  await dateInput.click();
  await dateInput.fill('2026-12-31');
  await page.keyboard.press('Enter');

  // 自己写说明文本 + 提交
  await dlg.locator('textarea').first().fill('xxx 说明');
  const [resp] = await Promise.all([
    page.waitForResponse(r => r.request().method() === 'POST'),
    dlg.getByRole('button', { name: /确\s*定|保\s*存/ }).click(),
  ]);
  // ... 还有很多复制黏贴的零碎逻辑 ...
});

// ✅ 复用 setup/ 已有 helper, 一行搞定多步弹窗
test('TC_NEW_001', async ({ page }) => {
  await someExistingHelper(page, '某部门', { descText: 'xxx 说明' });
  // ... 真验证 ...
  expect(...).toBe(...);
  recordPass('TC_NEW_001', time, '...');
});
```

> 上面 ❌ 例子里有 **20+ 行**重复造的 picker / DatePicker / 多按钮交互逻辑，每条新用例复制一份会让 spec 膨胀且易碎（picker 改版要改 N 处）。✅ 例子用现成 helper 把这一切都收敛到一行。

**不允许的情形（一律返工）：**

- 列表为空 / 数据不存在 → 没查 helper 就直接 block
- 操作复杂 / 弹窗多步 → 没查 helper 就跳过被测动作
- "我自己写一个吧"——但 `tests/setup/` 已有同功能 helper

#### 何时允许 block（4 道关卡，全过才合规）

block 是用例**最后**的退路，不是默认选项。要打到 block 之前必须依次走完以下 4 关，**每关都必须留下证据**（写到 block 的 `actual` / `bug-body` 字段里），否则视为"懒得查"违规。

| 关卡 | 检查 | 证据示例 |
|---|---|---|
| **关 1：grep 现成 helper** | 用上节的后缀 / 关键字模式至少搜过 1 次 | `actual` 里附"已搜 `xxxViaUI` 后缀,无相关 helper" |
| **关 2：API 自造可行性** | 检查 `tests/setup/api-helpers.ts` 的 ApiClient 类是否能 / 加几行就能造出该前置 | `actual` 里附"ApiClient 缺 createXxx 方法,补加约 N 行" |
| **关 3：UI 自造工作量预估** | 估算用临时 explore spec + 写新 helper 大约要多少分钟 | `actual` 里附"造前置需多步弹窗 / 多角色切换 / 跨 N 个页面, 工作量约 30+ 分钟" |
| **关 4：依赖外部不可控状态** | 真依赖外部系统状态（如外部接口数据 / 真实生产环境数据 / 第三方系统）才允许放弃 | `actual` 里说明"依赖 XXX 外部系统数据, 测试环境无法构造" |

**判定结果：**

- 关 1+2 任一未走 → **必须返工**, 先写新 helper 再跑用例
- 关 1+2 走完, 关 3 工作量 < 30 分钟 → **必须自造**, 不允许 block
- 关 1+2 走完, 关 3 工作量 >> 30 分钟 + 关 4 不成立 → 可暂时 block, 但 `bug-body` 必须列出"自造路径草图", 留给下次重跑时实施
- 关 1+2 走完, 关 4 成立 → **允许 block**, 这是合规情形

**block 数 / 总用例数 应当趋近 0。** 一个项目里 block 比例 > 5% 就要回头审视是否在懒查 helper。

```typescript
// ✅ 合规 block 模板 (4 关都有交代)
if (envBad) {
  execSync(`npx tsx scripts/record-result.ts --id=TC_XXX --status=block ` +
           `--actual=${JSON.stringify(
             '环境前置: <具体缺什么>。' +
             '关1 已 grep "xxxViaUI" 后缀, 无相关 helper。' +
             '关2 ApiClient 无对应方法, 需补 N 行。' +
             '关3 UI 自造需 <步骤描述>, 工作量预估 X 分钟。' +
             '关4 <是否依赖外部不可控状态>。' +
             '本批暂 block, 自造路径见 bug-body。')} ` +
           `--bug-title=... --bug-body='自造路径草图: 1) ... 2) ...' ` +
           `--role=...`);
  test.skip(true, '环境前置, 见 actual');
  return;
}
```

#### block 状态的截图与禅道写入约束

block 用例（环境前置不满足）有几个**机制限制**写规范前必须知道：

| 限制 | 原因 | 影响 |
|---|---|---|
| afterEach 截图**不会触发** | playwright `test.skip(...)` 抛 SkipException 后，afterEach hook 被跳过 | block 用例 `docs/screenshots/<TC_ID>.png` 不存在 |
| 报告里没"截图证据" | 同上 | build-report 渲染 block 用例时附件区为空, 详情区只有 actual 文本说明 |
| 默认会被禅道脚本拾取 | `write-zentao-bug.ts` 默认条件是 `status ∈ {fail, partial, block}` 且有 bug 字段 | 若不过滤会把"环境问题"当 bug 写进禅道, 污染 bug 库 |

**正确处置：**

1. **block actual 写"环境前置缺失"清单**, 让人知道怎么解锁:
   ```typescript
   execSync(`npx tsx scripts/record-result.ts --id=TC_XXX --status=block ` +
            `--actual=${JSON.stringify('环境前置: <具体哪个数据/状态没满足>; 解锁需: 1) ... 2) ... 3) ...')} ` +
            `--bug-title=${JSON.stringify('TC_XXX BLOCK: <一句话环境状态>')} ` +
            `--bug-body=${JSON.stringify('环境依赖,非产品 bug。<详细解锁步骤>')} ` +
            `--role=<执行角色中文名>`);
   ```
2. **写禅道时用 `--only` 显式排除 block**, 只写真 fail:
   ```bash
   # 只写 fail 状态的用例 (跳过环境 block)
   npx tsx scripts/write-zentao-bug.ts --only=TC_FAIL_001,TC_FAIL_002 --confirm
   ```
3. **block 数量是质量指标**, 多了就要回头看是否"懒得查 helper"——见上文「复用现有 helper」与「何时允许 block」两节。

### 前置数据构造（黄金原则）

**前置数据用 API，被测动作用 UI，断言两层都做（UI 看到 + DB 查到）**。

| 数据类型 | 推荐方式 | 位置 |
|---------|---------|------|
| **共用参考数据**（所有用例都依赖的字典/分类/指标模板等）| **API**（`createPureApi`）| `beforeAll` 一次 |
| **用例主体数据**（每条用例独占的业务记录，含推到某状态的数据）| **API**（`createPureApi`）| **每条 `test()` 正文前几行** |
| **被测动作本身**（CRUD 正文要验证的新增/编辑/删除）| **UI** | `test(...)` 正文 |

> **为什么主体数据放 `test()` 顶部而不是 `beforeAll`？**
> 单跑某一条用例时也能跑通（每条 test 自含前置），且失败用例互不影响 —— beforeAll 统一造时，其中一条造失败会让整组受牵连。
> 代价：每条 test 多一次 API 往返（约 0.3-1s），`--workers=1` 下影响可忽略。

**为什么不用 UI 前置**：

- 49 条 P0 × 平均 3 条前置 × 20 秒 ≈ 单次回归多 50 分钟；API 方式仅需 2-3 分钟
- UI 前置会和被测动作混在一起，失败后分不清是前置坏了还是用例坏了
- UI 前置依赖目标页的选择器稳定性，前置挂会连带整条用例 fail

**两种工厂选哪个：**

| 工厂 | 是否启动浏览器 | 适用场景 |
|---|---|---|
| `createPureApi(sessionPath)` | ❌ 不启动，零窗口 | **推荐路径**。前置只需"发 API 造数据"，无 UI 操作 |
| `createApi(browserContext)` | ✅ 启动浏览器 | 前置**必须**通过 UI 点击才能完成（多步向导 / 需跑 JS 生成 CSRF 等）—— 参考 `new-paradigm.template.spec.ts` 的 TC_NEW_004 示例段 |

`createPureApi` 会自动处理 3 种常见认证：storageState 的 cookie + localStorage TOKEN 注入成 `Authorization: Bearer` 和 `token` header。若项目用 `X-Access-Token` 等非标准头名，用第二个参数 `{ extraHeaders }` 覆盖。

**典型分层前置用法（API-prep 推荐路径）**：

> 以下 `createCategory` / `createEntityA` / `archiveEntityA` 是**示意方法名**，请替换为你项目在 `api-helpers.ts` 中实际扩展的业务方法。

```typescript
import { createPureApi } from '../setup/api-helpers';

test.describe('TC_XXX 模块用例', () => {
  // 共用参考数据：所有用例都依赖 → beforeAll 造一次
  let sharedCategoryId: string;

  test.beforeAll(async () => {
    const { api, dispose } = await createPureApi('auth/admin.json');
    sharedCategoryId = await api.createCategory({
      nameField: `测试分类_TS${TS}`,
    });
    await dispose();
  });

  test('TC_XXX_001 新增并验证', async ({ page }, testInfo) => {
    // 前置：本条用例独占的主体数据 —— test 顶部用 API 造
    // 好处：单跑本条也能跑通；一条失败不连累其他
    const { api, dispose } = await createPureApi('auth/admin.json');
    const entityName = `测试A_FOR_001_TS${TS}`;
    await api.createEntityA({
      nameField: entityName,
      categoryId: sharedCategoryId,   // 复用 beforeAll 造的参考数据
    });
    await dispose();

    // 被测动作：走 UI
    await page.goto('/xxx');
    // ...
    trackData(testInfo, entityName, MODULE_NAME);
  });

  test('TC_XXX_002 已归档态下查看', async ({ page }, testInfo) => {
    // 本条用例初始状态=已归档 → 在 test 顶部造并推到归档态
    const { api, dispose } = await createPureApi('auth/admin.json');
    const entityName = `测试A_FOR_002_TS${TS}`;
    const id = await api.createEntityA({ nameField: entityName, categoryId: sharedCategoryId });
    await api.archiveEntityA(id);
    await dispose();

    // 被测动作：走 UI
    // ...
    trackData(testInfo, entityName, MODULE_NAME);
  });
});
```

若用 `createApi` 路径（必须 UI 构造数据的情况）：

```typescript
test.beforeAll(async ({ browser }) => {
  const ctx = await browser.newContext({ storageState: 'auth/admin.json' });
  const page = await ctx.newPage();
  // ... 通过 page 点击构造数据 ...
  await ctx.close();
});
```

**方法命名与返回值约定**（扩展 `api-helpers.ts` 时遵循，保证跨项目一致）：

| 模式 | 方法签名 | 返回值 | 要点 |
|---|---|---|---|
| 写入 | `createXxx(payload)` | `string`（生成的 ID）或对象 `{ id, code, ... }` | 内部先 `this.post()` 写入，再调用 `findXxxByYyy()` 反查返回 ID |
| 反查 | `findXxxByYyy(value)` | `string`（ID） | 查不到必须抛错，**禁止返回 `null/undefined`**（否则 `beforeAll` 后续步骤会静默失败，事后很难定位）|
| 状态变更 | `{action}Xxx(id, payload?)` | `void` | 如 `archiveXxx(id)`、`completeXxx(id, feedback)`；返回前**不需要**反查，由后续用例断言状态 |

**链路构造原则**：

- 列表接口若有写入后读延迟，反查走 DB 直查（SELECT 只读，通过 `db-verify.ts` 的连接池）
- 长链路（N ≥ 3 步）必须按每步一个 helper 拼成完整链路，**禁止依赖 DB 种子数据**；理由见「每条用例必须独立」硬性约束第 7 条
- 业务错误响应（HTTP 200 但 `code != 200`）在 `ApiClient.post` 里统一抛出，具体 helper 不需要重复判断
- helper 只封装「正常路径」，异常路径（400/422/403/500）由 UI spec 或 API spec 直接测

**添加新 API helper 的流程**：

1. 用 `tests/setup/explore-api.spec.ts`（临时）UI 触发一次该操作，抓包获取 URL + payload
2. 在 `api-helpers.ts` 的 `ApiClient` 类中新增方法，走 `this.post(path, body)`
3. 若需返回生成的 ID：多写一个 `findXxxByYyy()` 反查方法（列表接口过滤）
4. 用完后删除临时 spec，`api-helpers.ts` 只保留稳定接口

**何时不用 API 前置**：

- 要测试的就是 UI 前置流程本身（如新增的正常流程）→ 仍走 UI

### 每条用例必须独立（硬性规则，违反即返工）

> 任何一条用例都能**单独跑通**，不依赖其他用例的副作用。这比"快"更重要。

**7 条强约束：**

1. **写 spec 前必须先产出"两段式数据规划"** —— 作为 spec 顶部注释固化。示例场景：某业务含两种状态"活跃/已归档"，一组用例要测状态流转：

   **① 共用参考数据（beforeAll 造一次）：**

   - `sharedCategoryId`：测试分类（所有用例的归属分类）
   - （无则写 "无"）

   **② 用例主体矩阵（每条 `test()` 正文前几行造）：**

   | 用例 | 初始状态 | 终态 | 数据标识 |
   |---|---|---|---|
   | TC_XXX_001 | 活跃 | 已归档 | ENTITY_FOR_001 |
   | TC_XXX_002 | 已归档 | 不变 | ENTITY_FOR_002 |
   | TC_XXX_003 | 已归档 | 活跃 | ENTITY_FOR_003 |
   | TC_XXX_004 | 活跃 | 已归档 | ENTITY_FOR_004 |

   没出这份两段式规划就开始写代码 = 直接返工。

2. **按数据类型分层构造，不按用例顺序构造**：
   - 共用参考数据 → `beforeAll` 造一次
   - 用例主体数据（含推到某状态的数据）→ **每条 `test()` 正文前几行**用 API 造（单跑任一条都能跑通，一条失败不连累其他）
   - **禁止**靠前一条用例的副作用把数据推到后一条需要的状态

3. **禁止三类链式信号：**
   - ❌ `test.describe.configure({ mode: 'serial' })`（解耦后用例无顺序依赖，此配置即链式信号）
   - ❌ 注释里出现"依赖 TC_XXX_NNN 已创建..."、"使用前一条用例的产物"等措辞
   - ❌ 多条用例共用同一个数据标识（如 `ENTITY_NAME`），且后条会改前条状态

4. **数据命名带用例编号后缀** —— 如 `ENTITY_FOR_001`、`ENTITY_FOR_003`（即 `<业务实体缩写>_FOR_<用例编号>`）。写入类（增删改）用例**独占**自己的数据；只读类用例（纯展示/查询）可共享同一份数据。

5. **写完立即 self-check** —— 逐条问自己：
   - 取任一条用例单独跑，`beforeAll` 的参考数据 + 该 test 顶部造的主体数据够支撑被测动作吗？
   - 任意调换两条用例顺序，结果一致吗？
   - 有没有用例读了前面用例写过的数据？
   - 任一条回答"否/不一致/是" → 返工。

6. **两段式数据规划写入 spec 顶部注释** —— 作为可读文档 + 后人维护时的对照。共用参考清单 + 用例主体矩阵，与实际代码必须一致，改代码必须同步改注释。

7. **禁止依赖 DB 预置种子** —— 共用参考数据（`beforeAll`）或用例主体数据（`test` 顶部）都**必须是 spec 运行时现场构造**的，不得硬编码 DB 里已存在的记录 ID / 编号 / 单号。具体禁止：
   - ❌ `const ENTITY_NO = '<具体业务单号>'`（硬编码指向 DB 某条记录）
   - ❌ `const ENTITY_ID = '<具体业务 ID>'`（硬编码指向 DB 实体）
   - ❌ `beforeAll` 或 `test` 顶部只做"校验种子存在"而非"构造数据"（只校验意味着依赖环境预置）
   - ✅ `beforeAll` 里：`sharedId = await api.createXxx(...)`（现场构造参考数据）
   - ✅ `test` 正文前几行：`const id = await api.createXxx(...)`（现场构造本条用例主体）

   换环境立刻跑不通的测试 = 没解耦干净。若构造链路长（如 N 步 `A → B → C → D`），也必须 API helper 造完整链路，不得偷懒依赖种子。

**参考样板**：[tests/ui/examples/new-paradigm.template.spec.ts](tests/ui/examples/new-paradigm.template.spec.ts)（业务中性、模板层永久保留、整组默认 `.skip`）

样板完整展示新范式：共用参考数据 `beforeAll` 造一次 + 用例主体每条 `test()` 正文前几行造 + API-prep 主路径（TC_NEW_001..003）+ UI-prep 边缘场景（TC_NEW_004，多步向导必须走 UI 时用 `createApi(browserContext)`）+ `trackData` + `afterEach` 截图 + `afterAll flushTrackedData`。落地新项目复制到 `tests/ui/{模块}.spec.ts` 并去掉 `.skip` 即可。

### 数据追踪与清理

每条创建数据的用例必须 import 并调用 `trackData()`：

```typescript
import { trackData, flushTrackedData } from './setup/track-data';

test('TC-001 新增', async ({ page }, testInfo) => {
  const name = `测试_${TS}`;
  // ... UI 操作 ...
  trackData(testInfo, name, MODULE_NAME);
});

test.afterAll(async () => {
  await flushTrackedData();   // 必须！将追踪数据写入 cleanup-data.json
});
```

不实现追踪 = 不合规，执行后无法触发 `cleanup` 技能。

---

## 二、API 测试规范（auto-testing-backend）

> ⚠️ 骨架版本，落地时按下方推荐选型实现具体执行器。

### 推荐技术选型

| 方案                              | 适用                  |
|----------------------------------|----------------------|
| Playwright `APIRequestContext`   | 已有 Playwright 项目  |
| axios + vitest                   | 独立 API 测试套       |
| got + tap                        | 轻量场景              |

### 必测覆盖

| 类别       | 最低用例数（每接口）|
|-----------|--------------------|
| 正常路径    | 1 条               |
| 边界值      | 2 条（最大、空）    |
| 鉴权失败    | 1 条（401）        |
| 参数校验失败| 1 条（422）        |
| 资源不存在  | 1 条（404）        |

### 数据变更类接口（POST/PUT/DELETE）必须配合 db-verify

```typescript
const resp = await request.post('/api/user', { data: { username: 'test_001' } });
expect(resp.status()).toBe(201);

// 必须！防止接口返回 200 但实际未落库
await assertRowExists('user', { username: 'test_001' });
```

---

## 三、DB 验证规范（auto-testing-db-verify）

### Helper 位置

`tests/setup/db-verify.ts` 提供 4 类断言：

```typescript
import { assertRowExists, assertRowValue, assertRowCount, assertRelation } from './setup/db-verify';

await assertRowExists('user', { username: 'test_001' });
await assertRowValue('user', { id: 1 }, { status: 'active' });
await assertRowCount('order', { user_id: 1 }, 3);
await assertRelation('user_role', { user_id: 1, role_code: 'admin' });
```

### 强制安全门

helper 内部对所有 SQL 做以下检查，违反即抛 `DBVerifyForbiddenSQLError`：

| 检查                          | 违反示例                          |
|------------------------------|----------------------------------|
| 必须以 `SELECT` 开头          | `INSERT INTO ...`                |
| 不含 `INSERT/UPDATE/DELETE/DROP/TRUNCATE/ALTER` | `SELECT ... ; DELETE ...` |
| 不含分号拼接（多语句）         | `SELECT 1; SELECT 2`             |
| 表名/字段名仅含字母数字下划线   | `user; DROP TABLE`               |

### cleanup 软删例外（业务库唯一允许的写操作）

`cleanup` 技能在用户明确授权后，可绕过 helper 走单独的执行路径，对业务库主表执行**软删 UPDATE**（不通过 `db-verify.ts`，避免污染只读 helper）。除此之外业务库仍 SELECT-only。

**硬性条件（全部满足才能执行）：**

| # | 条件 |
|---|---|
| 1 | 仅 `cleanup` 技能在用户明确指令（如"软删"、"清除测试数据"）后调用 |
| 2 | SQL 形式严格限定：`UPDATE <table> SET DELETE_FLAG='DELETED'[, UPDATE_TIME=NOW()] WHERE <过滤> AND DELETE_FLAG='NOT_DELETE'`，过滤仅允许 3 种形式：①`<name 列> REGEXP '_TS[0-9]+'`；②`<name 列> IN (...)` 精确清单；③**关联表反推**：`<外键列> IN (SELECT 推导自身父表 _TS 命中的 ID 集合)`，仅适用于无 name 字段的子表（如 `minors_task_*`），且推导路径必须可追溯到带 `_TS` 的快照字段（如 `task_person_snapshot.PERSON_NAME` / `task_warning.WARNING_RULE_NAME`）|
| 3 | 永禁 `INSERT / DELETE / DROP / TRUNCATE / ALTER`，永禁修改 `DELETE_FLAG` 以外的业务字段（`UPDATE_TIME` / `UPDATE_USER` 仅作审计辅助） |
| 4 | 执行前必须 SELECT 把待变更 ID 备份到 `/tmp/soft_delete_backup_<yyyymmdd_hhmmss>.tsv`，至少含 `表名 / ID / name / 旧 DELETE_FLAG`，供回滚 |
| 5 | 执行后必须 SELECT 验证：原 WHERE 条件命中数 = 0；今日新软删数 = 备份行数 |
| 6 | 必须同步移除 `docs/cleanup-data.json` 中已软删的条目，并把原 json 备份到 `/tmp/cleanup-data.backup_<ts>.json` |

**回滚方式：** `UPDATE <table> SET DELETE_FLAG='NOT_DELETE' WHERE ID IN (... 从备份 tsv 取)`

**不在例外范围内的（一律拒绝）：** 物理删除主表 / 任何子表 UPDATE / 修改 name 等业务字段 / 跨用户清理 / 没有 TS 标记的精确清单清理 / 未备份就直接 UPDATE。

### DB 执行器接入（推荐：mysql2 直连）

`db-verify.ts` 依赖 `globalThis.__mcpDbExecuteSql` 实现（名字历史遗留，实际不强制走 MCP）。
骨架提供 `tests/setup/db-verify-executor.example.ts`，含 3 种注入方式：

| 方式 | 适用 | 步骤 |
|------|------|------|
| **A：mysql2 直连**（推荐）| 99% 场景，CI 友好 | `npm i mysql2` → 复制 example 为 `db-verify-executor.ts` → `playwright.config.ts` 顶部 `import './tests/setup/db-verify-executor'` |
| B：pg 直连 | PostgreSQL 业务库 | 同 A，换 `pg` 包 |
| C：MCP | Claude Code 直接驱动时 | 注入 `mcp__db__execute_sql` 调用 |

**本项目默认走方式 A**。注入后所有 `assert*` 自动生效，spec 无需任何额外引入。

```typescript
// tests/setup/db-verify-executor.ts（从 example 复制）
import * as mysql from 'mysql2/promise';
import { projectConfig } from '../../project.config';
let pool: mysql.Pool | null = null;
function getPool() { /* 从 projectConfig.databases.app 创建 */ }
(globalThis as any).__mcpDbExecuteSql = async ({ sql, params }) => {
  const [rows] = await getPool().execute(sql, params ?? []);
  return rows;
};
```

---

## 四、白盒测试规范（auto-testing-whitebox）—— 可选附录

> 🔕 **默认不启用**。仅当用户明确要求做白盒测试、覆盖率分析、单元测试时才参考本节。
> 编排器默认跳过本层。
>
> ⚠️ 骨架版本，按语言选择测试框架与覆盖率工具。

### 覆盖率门槛

| 指标         | 最低门槛 | 推荐目标 |
|-------------|---------|---------|
| 语句覆盖率   | 70%     | 85%     |
| 分支覆盖率   | 60%     | 80%     |
| 关键业务逻辑 | 90%     | 100%    |

### Mock 原则

- 必须 Mock 所有外部依赖：DB、HTTP、文件系统、时间、随机数
- 不得连接真实数据库或服务（那是 backend / db-verify 的职责）
- 仅测自己的源码，不测第三方库

---

## 五、执行模式（串行 / 并行）

### 串行模式（默认）

**适用场景：** 用例间有数据依赖、需共享 session、功能测试为主

```bash
npx playwright test tests/ui/<spec>.spec.ts --workers=1
```

```typescript
test.describe.configure({ mode: 'serial' });
test.use({ storageState: 'auth/admin.json' });
const TS = Date.now().toString().slice(-6);
```

### 并行模式

**触发条件：** 用户明确说"并行执行"、"workers=N"

切换并行时必须 **同步修改 spec**，仅改 CLI 参数会导致 session 共享失效：

| 配置项       | 串行 → 并行                                              |
|-------------|---------------------------------------------------------|
| CLI         | `--workers=1` → `--workers=N`                           |
| 模式        | 去掉 `mode: 'serial'`                                   |
| 登录        | `storageState` 复用 → 每条用例独立登录                   |
| 唯一标记    | `Date.now().slice(-6)` → `Date.now().toString(36) + Math.random()` |

---

## 六、执行后清理规范

每次完整执行结束后自动清理临时文件：

```bash
rm -rf .playwright-mcp/
rm -f tests/ui/explore*.spec.ts tests/api/explore*.spec.ts
rm -rf playwright-report/ test-results/
find . -name "__pycache__" -not -path "./node_modules/*" -exec rm -rf {} + 2>/dev/null || true
rm -f docs/screenshots/diag-*.png
```

**不得清理：** 用例截图（`TC_*.png`）、正式 spec 文件、auth 文件、用例 .md、报告 HTML。

测试数据清理由 `cleanup` 技能在执行结束后询问用户触发，本规范不自动清理 DB 数据。

---

## 七、报告规范

报告由编排器汇总各子技能结果生成，单文件 HTML，三栏布局：

- 左侧：总览过滤 + 类型过滤 + 圆环统计
- 中间：按模块分组的用例列表（默认折叠）
- 右侧：用例详情（步骤 / 截图 / db-verify 实际值 / 缺陷）

**所有统计数字必须由 JS 动态计算**，不得在 HTML 硬编码。

字段必须用反引号包裹（避免单/双引号冲突）：
```js
actual: `名称"教育' OR '1'='1"保存成功，无SQL注入`,
```

`</script>` 必须转义为 `<\/script>`。

生成后必须用 `node --check` 自检 JS 语法。

---

## 八、禅道 Bug 写入规范

> 入口脚本：[scripts/write-zentao-bug.ts](../scripts/write-zentao-bug.ts) / API 封装：[tests/setup/zentao-api-client.ts](setup/zentao-api-client.ts)

**混合架构**（禅道 18 开源版的能力限制决定,不是全 API 不是全 DB):

```
┌───────────────────────────────────────────────────────────────┐
│  Playwright 无头浏览器  —— 登录 + KindEditor 粘贴截图          │
│   · 绕开 md5(md5(pwd)+rand)+CSRF 登录模拟的复杂度             │
│   · KindEditor 的 paste 事件触发真实上传(/file-ajaxPasteImg)  │
│                                                                │
│  HTTP REST API(带 session cookie)                             │
│   · 查产品 / 最新项目 / 去重 bug 列表                          │
│   · POST 创建 bug                                              │
│                                                                │
│  受限 DB UPDATE(mysql2 直连禅道库,严格 WHERE)                 │
│   · 绑定 file 到 bug(禅道 API 无此能力)                        │
│   · 写 bug.steps(REST API 会把 {fileId.ext} 实体化为 %7B/%7D) │
└───────────────────────────────────────────────────────────────┘
```

### 触发时机

- **仅在**最终全量执行**全部用例跑完**后触发（不在调试单跑阶段写）
- 入口：**手动运行**脚本(不自动触发;`finish-run.ts` 只输出提示)
- 默认 `--dry-run` 预览,必须显式 `--confirm` 才真写

### 认证与密码管理

**Playwright 驱动浏览器登录**,抽出 session cookie 后 Node fetch 和 DB 操作复用这个会话:

- **账号**: `project.config.ts` 的 `zentao.loginAccount`
- **URL**: `project.config.ts` 的 `zentao.url`(含 `/zentao` 前缀)
- **登录密码**: `.env.local` 的 `ZENTAO_PASSWORD`,**永不进 git**
- **DB 凭据**: `project.config.ts` 的 `zentao.db.{host,port,name,username,password}`

**为什么用 Playwright 登录而不是直接 HTTP**:禅道 18 登录流程是 `md5(md5(password) + rand) + CSRF`,浏览器里 JS 自动完成;直接 HTTP 模拟调试成本高且脆弱。Playwright 每次跑脚本只启**一次**浏览器(登录完立即拿 cookie,但保留浏览器供后续粘贴截图用)。

**浏览器窗口显示**: 环境变量 `ZENTAO_BROWSER=headed` 显示窗口(调试/观察),默认 `headless`。

**首次配置**:

```bash
cp .env.local.example .env.local
# 编辑 .env.local 填入 ZENTAO_PASSWORD=xxx,保存
```

### 数据来源

- 读 `docs/testReport/last-run.json`
- 筛选 `status ∈ {fail, partial, block}` 且 `bug` 字段非空的用例
- 拼接 title / steps;从 md 拿 priority / module / expected / 操作步骤
- 若有 `screenshot` 文件,执行时自动上传并内嵌到对应 bug 的重现步骤

### 字段映射(POST `/api.php/v1/products/{productId}/bugs`)

| 禅道字段 | 来源 | 备注 |
|---|---|---|
| 产品 ID(URL path) | `GET /api.php/v1/products` 按 `zentaoProduct` 名精确反查 | 不存在则抛错,不自动建产品 |
| `project` | `GET /api.php/v1/products/{id}/projects` 取 `openedDate` 最新一个 | 无项目时传 0(禅道接受) |
| `title` | `【{role}】【{module}】{result.bug.title}` | 前缀拼接后限 255 字符,超长截断 `bug.title` 尾部 |
| `steps` | `buildSteps()` 生成(HTML) | 含 `[账号]` / `[结果]` / `[预期]` 三段;截图位先放 `__ZENTAO_SCREENSHOT_SLOT__` 占位符 |
| `type` | 固定 `codeerror` | 常见合法值 `codeerror / others / config / install / security / performance` |
| `severity` | 用例优先级映射 | P0→1 / P1→2 / P2→3 / 默认 3 |
| `pri` | 同 `severity` | 同上 |
| `openedBuild` | 固定 `'trunk'` | 对应禅道"影响版本",trunk=主干 |
| `assignedTo` | `zentao.defaultAssignee` | null 时写 `''`(空串) |
| `openedBy` | 自动(由 session 对应账号决定) | 无需显式传 |

### 角色 fallback 链(3 层,自动回退)

1. **优先级 1 — spec 显式传入**:用例完结后 `record-result.ts --role="<角色中文名>"`,写入 `CaseResult.role`
2. **优先级 2 — md 自动抽取**:从「前置条件」里抽 username(如"以管理员 `admin001` 登录" → `admin001`),在 `projectConfig.accounts` 按 username 反查 role
3. **优先级 3 — 兜底**:都失败 → 写 `未指定角色`

> **`[账号]` 段恒列全部角色**:不论本条用例跑哪个角色,`[账号]` 段始终列 `projectConfig.accounts` 全部(便于跨角色复现)。

### 截图写入流程(Playwright + DB 混合)

禅道 18 开源版的关键限制:Restful API **不支持文件上传**,传统 `/file-ajaxUpload.html` 又要绑定到已有对象才能用。真实可行的路径是**模拟 KindEditor 的粘贴操作**(响应 `<img src="/zentao/file-read-{fileId}.png">`)。但粘贴完后,文件的 `zt_file.objectID=0 / extra=''`,禅道 bug-view 渲染 `{fileId.ext}` 占位符时要求 `objectID=bugId AND extra='editor'`,必须 DB 补齐。

```
步骤  动作                                                 层  实现
────────────────────────────────────────────────────────────────────────
1.    POST /api.php/v1/products/{pid}/bugs                API Node fetch + session cookie
      body: { title, steps(含占位符), severity, pri, ... }      → bugId
2.    Playwright 导航到 /zentao/bug-edit-{bugId}.html     浏览器 page.goto
      等 app-qa iframe + ke-edit-iframe 就绪              浏览器 waitForSelector
3.    在 KindEditor 的 edit iframe body 派发 paste event  浏览器 page.evaluate:
      携带 PNG File 对象                                         dispatchEvent(ClipboardEvent)
      KindEditor 自己 POST /file-ajaxPasteImg-{kuid}.html       监听响应
      响应: <img src="/zentao/file-read-{fileId}.png">
4.    UPDATE zt_file SET objectType='bug',                DB    zentao-api-client.bindFileToBug
      objectID={bugId}, extra='editor'                           (受限 UPDATE,见下方安全门)
      WHERE id={fileId} AND addedBy={loginAccount} AND objectID=0
5.    把 steps 里的 `__ZENTAO_SCREENSHOT_SLOT__` 替换为   本地  String.replace
      `<img src="{fileId.ext}" alt="TC_XXX_NNN" />`
6.    UPDATE zt_bug SET steps={替换后的 steps}           DB    zentao-api-client.updateBugStepsViaDb
      WHERE id={bugId} AND openedBy={loginAccount}              (受限 UPDATE,见下方安全门)
```

**结果**:
- 重现步骤 `[结果]` 段对应出错步骤下方 → 截图内嵌显示
- 附件区 → 同一张截图也会列出(因为 `zt_file.objectID` 绑定到了 bug)

**为什么 Step 6 不用 API `PUT /api.php/v1/bugs/{id}`**:实测禅道 REST API 收到 `{fileId.ext}` 会 HTML 实体化为 `%7BfileId.ext%7D`,占位符失效。DB 直写保留原字符。

### 受限 DB UPDATE 的安全门(硬性)

整个方案只允许 **2 个 DB UPDATE 操作**,全部在 [tests/setup/zentao-api-client.ts](setup/zentao-api-client.ts) 内部封装,SQL 模板硬编码,参数化绑定:

| 方法 | SQL | 安全护栏(WHERE) | 字段白名单 |
|---|---|---|---|
| `bindFileToBug(fileId, bugId)` | `UPDATE zt_file SET objectType='bug', objectID=?, extra='editor' WHERE ...` | `id=? AND addedBy={loginAccount} AND objectID=0` | 仅 `objectType` / `objectID` / `extra` |
| `updateBugStepsViaDb(bugId, steps)` | `UPDATE zt_bug SET steps=? WHERE ...` | `id=? AND openedBy={loginAccount}` | 仅 `steps` |

**保证**:
- 只能改**本次登录账号刚产生的数据**(别人的 file / bug 碰不到)
- 所有 SQL 模板硬编码,不拼接变量
- `affectedRows` 校验 =1,否则抛 `ZentaoApiError`
- 失败会 WARN 但不中止整批(bug 已创建仍算成功)

### emoji / UTF-8 4 字节字符

禅道 `zt_bug.title / steps` 字段字符集是 **utf8**(不是 utf8mb4),**不支持 emoji 和其他 4 字节字符**,插入会抛 "Incorrect string value"。脚本在 `stripSupplementary()` 里统一兜底过滤,写入前去除所有非 BMP 字符并 WARN 打印。规范上**禁止在 bug.title / actual / 用例描述里使用 emoji**。

### 去重策略(创建前精确查重,永不改别人的 bug)

创建前遍历产品下最近 300 条 bugs,客户端精确匹配 `title` + `deleted != '1'`:

- **已存在** → SKIP,不重复创建
- **不存在** → POST 创建
- **只改本用户本次 session 产生的 bug/file**(WHERE 条件保证)

### 输出格式示例

**标题**:`【管理员】【用户管理】保存后列表未刷新`

**steps**(HTML,禅道按 HTML 渲染):

```html
<h3>[账号]</h3>
<ul>
<li>账号1:管理员-张三、admin001、pass123</li>
<li>账号2:...</li>
</ul>

<h3>[结果]</h3>
<p>复现步骤(对应测试用例"操作步骤"):</p>
<ol>
<li>点击「新增」打开表单</li>
<li>逐项填写全部必填字段</li>
<li>点击「保存」
  <div style="color:#d93025">⚠ Bug 现象:保存提示成功但列表未刷新</div>
  <p><img src="{44245.png}" alt="TC_FOCUS_001" /></p>
</li>
</ol>

<h3>[预期]</h3>
<p>弹窗关闭,列表顶部出现新记录...</p>
```

### dry-run 流程
©∫
```bash
# 第一步:预览(默认)
npx tsx scripts/write-zentao-bug.ts

# 第二步:真写入(含创建 bug、粘贴上传截图、绑定 file、写 steps)
npx tsx scripts/write-zentao-bug.ts --confirm

# 调试时显示浏览器窗口:
ZENTAO_BROWSER=headed npx tsx scripts/write-zentao-bug.ts --confirm
```

### 失败处理

- **登录失败** → 立即退出,不做任何写入
- **查重 API 失败** → 跳过本条,继续下一条
- **创建 bug 失败** → 计入 failCount,继续下一条
- **上传截图失败** / **绑定 file 失败** / **写 steps 失败** → bug 已创建仍算成功,但 WARN 提示"需手动补图"
- 最终汇总:`成功 X / 失败 Y / 跳过 Z`

### 已实现组件

- [tests/setup/zentao-api-client.ts](setup/zentao-api-client.ts) —— Playwright 登录、session 管理、产品/项目/bug 查询、创建 bug、Playwright 粘贴上传、`bindFileToBug` / `updateBugStepsViaDb` 受限 DB UPDATE、关闭 bug
- [scripts/write-zentao-bug.ts](../scripts/write-zentao-bug.ts) —— 主脚本,支持 `--dry-run`(默认)/ `--confirm`
- `project.config.ts` 的 `zentao: { url, loginAccount, defaultAssignee, db }` 配置
- `.env.local` 的 `ZENTAO_PASSWORD`(永不进 git)
- [scripts/finish-run.ts](../scripts/finish-run.ts) 尾部提示(不自动触发)

### 触发方式

**只手动触发**,不进入 `auto-testing` 自动流程(避免意外):

```bash
# 执行 /auto-testing 跑完测试后,按需手动运行:
npx tsx scripts/write-zentao-bug.ts             # 默认 dry-run
npx tsx scripts/write-zentao-bug.ts --confirm   # 真写入
```

### Bug 内容质量规范(`--confirm` 前必过的 5 项硬门禁)

> 本节是质量门禁,与上方"技术机制"分离。**任何 bug 在 `--confirm` 写入禅道前,必须 5 项全过**。

#### 门禁 1 — 标题／正文只能用用户视角语言

| 禁用 | 必须替代为 |
|---|---|
| 后端字段名 / camelCase 标识符（如 `xxxId` / `xxxType`）| 同字段在 UI 上的中文控件 label（弹窗里能直接看到的文字）|
| HTTP / 业务码(`code=415` / `500` / `422`) | UI 现象("顶部红色 toast 提示 XXX" / "弹窗保持打开") |
| 技术状态术语(`disabled` / `readonly` / `validation failed`) | 视觉/交互现象("灰色置灰不可点" / "输入框边框变红") |
| 推论结论("前后端约束不一致" / "前端未传 X") | 现象事实("按 UI 提示是非必选项,未填却报 XXX") |

> 推论 / 分析 / 修复建议**只能进 body 的【矛盾点】【修复建议】段**,不能进标题,不能混进操作步骤。

#### 门禁 2 — UI 状态以截图为唯一铁证

凡描述"该字段是否必填 / 是否禁用 / 是否变红",必须从截图直接读,**禁主观判断**:

- **是否必填** → 看字段标签前是否有红色 `*` 星标(无 = 非必填)
- **是否禁用** → 看光标 hover 是否 not-allowed、点击是否能展开/聚焦
- **placeholder 文案** → 直接引用原话(如"分组可不选上级"= 非必填,不要解读成 disabled)
- **报错形态** → 红色 toast / 字段下方红字 / 输入框红边,**逐字抄录报错文案**

不确定时优先级:**重读 placeholder 原文** > **重跑试点交互验证** > **询问用户**。绝不允许凭"颜色看着像"下结论。

#### 门禁 3 — Spec 里 recordFail 当场用用户视角措辞 + 必传 `--role`

spec 内 try/catch 捕 bug 段落写法(模板):

```typescript
recordFail('TC_XXX', time,
  // actual: 现象主体;后端响应只作佐证放尾段
  '【现象】<操作路径> → <每步看到的> → <最终报错原文>。【后端响应(佐证)】<status, code, msg>',
  // bug-title: 现象句式 + 「UI 字段名」 + 报错原文,禁开发语言
  '<操作>:「<UI字段名>」<UI 现象>,<动作>提示"<报错原文>"<后果>',
  // bug-body: 7 段式(必备)
  '【操作路径】...【操作步骤】...【实际结果】...【期望结果】...【矛盾点】...【修复建议】...【影响范围】...',
);
// recordFail 内部 execSync 调 record-result.ts 时,**必须**透传 --role=<中文角色名>。
// 否则 fallback 到「未指定角色」,禅道标题前缀难看,且修复要重跑 record-result CLI。
```

#### 门禁 4 — Dry-run 自检清单(逐条 ✓ 才能 `--confirm`)

```
[ ] 标题不含 camelCase / 英文字段名
[ ] 标题不含 HTTP 状态码 / 业务码
[ ] 标题中所有「XX」字段均能在截图找到对应控件
[ ] role 不是「未指定角色」(若是 → record-result --role=... 修复后重跑 dry-run)
[ ] 截图 docs/screenshots/<TC_ID>.png 存在,且**打开复核了 UI 状态描述**(对照截图字段红星 / placeholder)
```

任一 ✗ → 改完重跑 dry-run,直到 5 条全过再 `--confirm`。

#### 门禁 5 — 改标题 = 创建新 bug(去重副作用预警)

去重靠 **title 精确匹配**(见上方「去重策略」节)。一旦 `--confirm` 写入禅道后再改 `bug.title` 重跑:

- ❌ **不会更新原 bug,会新建一条**禅道 bug
- ❌ 原那条带错标题的 bug 仍在禅道里,需**手动关闭**
- ✅ 正确做法:**首次 dry-run 阶段就把标题打磨到位**,5 项门禁全过再 `--confirm`

---
> 本节修订动因:`auto-testing` 跑通后首次 zentao 写入时,因 spec `recordFail` 用了开发语言（如直接放后端字段名 / 技术状态术语）、且 UI 状态描述凭印象（误把"非必选项"看成"灰色置灰"），经测试人员多轮纠错才修对。本节即沉淀这次教训。
