---
name: auto-testing-backend
description: 后端 API 自动化测试子技能（curl/HTTP 客户端执行器）。两种触发方式：(1) 由 auto-testing 编排器委托；(2) 用户直接调用 /auto-testing-backend、"只跑 API 测试"、"只测接口"、"接口测试"、"API 自动化"、"测一下接口"等指令。负责：HTTP 请求构造（GET/POST/PUT/DELETE）、认证 token 注入、请求参数构造、响应 schema 校验、状态码断言、异常路径验证（401/403/404/500）、批量并发测试。具体执行细节遵循 tests/CLAUDE.md 中「API 测试规范」章节。数据变更类接口（POST/PUT/DELETE）调用完毕后必须配合 db-verify 校验数据库实际写入。骨架版本不含具体 HTTP 客户端实现，落地全栈项目时需补充工具脚本（推荐 axios/got/Playwright APIRequestContext）。
---

# 后端 API 测试

本技能是 `auto-testing` 编排器的 API 测试执行单元，**也支持用户直接调用**。

> ⚠️ **本技能为骨架版本**，落地全栈项目时需补充：
> - HTTP 客户端工具（推荐 Playwright `request` fixture 或 axios）
> - API 测试 spec 模板（`tests/api/*.spec.ts`）
> - 认证 token 获取与刷新机制

## 两种触发方式

| 触发                          | 调用者          | 适用场景                            |
|-----------------------------|----------------|-----------------------------------|
| 由 `auto-testing` 编排器委托 | 编排器自动调度  | 用户跑全套 / `/auto-testing api`  |
| 用户直接 `/auto-testing-backend` 或自然语言 | 用户          | 只想测接口、临时验证某个接口        |

---

## 适用场景

| 场景             | 是否适用 |
|-----------------|---------|
| REST API 接口测试 | ✅ 适用 |
| GraphQL 查询测试  | ✅ 适用 |
| 认证/授权流程测试 | ✅ 适用 |
| 异常状态码验证   | ✅ 适用 |
| 浏览器 UI 操作   | ❌ 用 frontend |
| 数据库写入校验   | ❌ 用 db-verify |

---

## 执行流程（被编排器调用时）

```
编排器委托 → auto-testing-backend
         │
         ▼
┌────────────────────────────────────┐
│ Step 1  认证准备                    │
│ · 读取 project.config.ts 账号       │
│ · 调用 /login 接口获取 token        │
│ · 缓存 token 供后续请求使用         │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 2  构造请求矩阵                │
│ · 正常路径用例（200）                │
│ · 边界用例（最大长度、特殊字符）     │
│ · 异常路径（401/403/404/422/500）   │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 3  执行请求 + 断言             │
│ · HTTP 客户端发请求                  │
│ · 状态码断言                        │
│ · 响应 schema 校验                  │
│ · 关键字段值断言                    │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 4  数据变更类接口委托 db-verify │
│ · POST/PUT/DELETE 后立即 SELECT     │
│ · 校验数据库实际写入是否符合预期     │
└──────────────┬─────────────────────┘
               ▼
┌────────────────────────────────────┐
│ Step 5  返回编排器                   │
│ · 接口通过率                        │
│ · 失败接口的请求/响应详情            │
└────────────────────────────────────┘
```

---

## 推荐技术选型（落地时选择）

| 方案                              | 适用                  | 说明                    |
|----------------------------------|----------------------|------------------------|
| Playwright `APIRequestContext`   | 已有 Playwright 项目  | 与 UI 测试共享 context |
| axios + jest/vitest              | 独立 API 测试套       | 主流 Node 生态         |
| got + tap                        | 轻量场景              | 启动快                 |
| curl + bash                      | 一次性验证            | 不推荐持续维护          |

---

## 关键约束

- **API 范式（请求构造、断言、异常验证）遵循 `tests/CLAUDE.md` 中「API 测试规范」**
- 数据变更类接口（POST/PUT/PATCH/DELETE）必须配合 db-verify
- 测试 token 必须用真实账号登录获取，不得伪造
- 异常路径覆盖率不得低于正常路径（每个接口至少 1 条 401、1 条 422）
- **每条用例执行完毕必须立即调用 `record-result`**（通过或失败均要登记），失败时必须带 `--bug-title / --bug-body`。不登记就会被报告层判为 fail。示例：<br>`npx tsx scripts/record-result.ts --id=TC_API_001 --status=pass --time=0.3s --actual="200 OK，返回体符合 schema"`

---

## 使用示例

```
/auto-testing-backend                → 全部 API 接口跑一遍
/auto-testing-backend 用户管理        → 只跑指定模块的 API
/auto-testing-backend --no-db        → API 跑完不做 DB 验证（不推荐）
"只跑 API 测试"                       → 等价于 /auto-testing-backend
"只测接口"                            → 等价于 /auto-testing-backend
"测下用户管理接口"                     → 等价于 /auto-testing-backend 用户管理
```
