---
name: test-data-faker
description: 测试数据生成子技能（Node @faker-js/faker 模拟数据）。被 auto-testing 编排器或测试人员直接调用。负责使用 @faker-js/faker 库生成 Excel/CSV/JSON 格式的模拟数据，用于：批量导入测试、性能测试数据准备、列表分页测试、唯一性约束测试。支持中文姓名、身份证、手机号、地址、企业名等本地化数据（zh_CN locale）。模板已提供 scripts/faker/user.ts 示例脚本，新增业务实体时复制该脚本并改字段即可。生成的数据放在 docs/dataFile/，文件名带 TS 时间戳后缀避免重复。
---

# 测试数据生成（Faker）

本技能负责生成测试用的模拟数据文件。**基于 Node 生态**，无需 Python 环境。

依赖已内置：
- `@faker-js/faker` —— 假数据生成（中文 locale）
- `exceljs` —— Excel 流式写入
- `tsx` —— 直接跑 TS 脚本无需编译

新增业务实体只需：复制 `scripts/faker/user.ts` → 改字段 → 跑。

---

## 适用场景

| 场景                    | 是否适用 |
|------------------------|---------|
| 批量导入功能测试         | ✅ 适用 |
| 列表分页/排序/筛选测试   | ✅ 适用 |
| 性能测试数据准备         | ✅ 适用 |
| 唯一性约束测试           | ✅ 适用 |
| 单条用例的小数据         | ❌ 直接 spec 内 `${TS}` 即可 |
| 真实生产数据脱敏         | ❌ 用其他工具 |

---

## 输出格式

| 格式  | 用途                              | 示例文件名                       |
|------|----------------------------------|--------------------------------|
| XLSX | UI 批量导入 / 列表对照             | `user_import_TS123456.xlsx`    |
| CSV  | 接口批量提交 / 数据库直接 LOAD     | `user_seed_TS123456.csv`       |
| JSON | API 测试 fixture / Mock 响应      | `mock_orders_TS123456.json`    |

输出路径：`docs/dataFile/`（与禅道、报告附件保持同目录规范）。

---

## 执行流程

```
被调用 → test-data-faker
         │
         ▼
┌────────────────────────────────────┐
│ Step 1  确定实体类型                │
│ · 用户 / 订单 / 商品 / 报表 等      │
│ · 字段清单 + 约束                   │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 2  调用对应 faker 脚本         │
│ scripts/faker/{entity}.ts          │
│ · 生成指定数量的本地化数据           │
│ · 字段约束（长度/范围/正则）         │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 3  写入 docs/dataFile/         │
│ · 文件名带 TS 后缀                  │
│ · 同步生成 .meta.json 描述结构       │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 4  返回调用方                  │
│ · 文件路径                          │
│ · 生成条数                          │
│ · 字段清单                          │
└────────────────────────────────────┘
```

---

## Faker 脚本骨架（已提供示例）

模板内置 `scripts/faker/user.ts` 作为参考实现。核心结构：

```typescript
import { faker } from '@faker-js/faker/locale/zh_CN';
import ExcelJS from 'exceljs';
import * as fs from 'fs';
import * as path from 'path';

const count = Number(process.argv[2] ?? 100);
const format = process.argv[3] ?? 'xlsx';
const TS = Date.now().toString().slice(-6);
const outDir = path.resolve(__dirname, '../../docs/dataFile');
fs.mkdirSync(outDir, { recursive: true });

const rows = Array.from({ length: count }, () => ({
  姓名: faker.person.fullName(),
  手机号: '1' + faker.helpers.arrayElement(['3','4','5','6','7','8','9']) + faker.string.numeric(9),
  身份证: faker.string.numeric(18),  // 注：faker 未实现 GB11643 校验位
  地址: faker.location.streetAddress(),
}));

// 输出 xlsx / csv / json —— 详见 scripts/faker/user.ts
```

使用：

```bash
npx tsx scripts/faker/user.ts                # 默认 100 条 xlsx
npx tsx scripts/faker/user.ts 500            # 500 条 xlsx
npx tsx scripts/faker/user.ts 100 csv        # 100 条 csv
npx tsx scripts/faker/user.ts 10000 json     # 10000 条 json
```

---

## 关键约束

- 文件名必须带 TS 时间戳后缀，避免覆盖已有数据
- 生成的中文数据必须用 `@faker-js/faker/locale/zh_CN` 本地化导入
- 涉及唯一字段（手机号、身份证、邮箱）必须本地去重
- 大批量数据（>10000 条）使用 streaming 写入避免内存爆
- 生成完后必须调用方确认行数符合预期

---

## 使用示例

本技能可由编排器自动调用，也可手动触发：

```
/test-data-faker 用户 100 条       → 生成 100 条用户数据
/test-data-faker 订单 5000 条 csv  → 生成 5000 条订单 CSV
```
