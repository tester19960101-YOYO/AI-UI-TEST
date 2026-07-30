/**
 * 项目配置文件 — 换项目时只需修改此文件，其他文件无需改动
 *
 * 使用方式：
 *   import { projectConfig } from '../project.config';
 *   const { url, accounts, modules, databases } = projectConfig;
 *
 * 本文件由 reset-for-new-project.ts 从 templates/project.config.ts.template 还原；
 * 请用 /init-project 交互式填入真实值，或手动替换所有 <TODO> 占位符。
 */

export const projectConfig = {
  // 项目名称、地址、禅道产品名称
  project: {
    name: '<TODO: 项目中文名>',
    url: '<TODO: 前端 URL，如 http://192.168.0.x:xxxx>',
    zentaoProduct: '<TODO: 禅道产品名（不写 Bug 可留默认）>',
  },

  // 后端服务地址（可选）
  // 全栈项目填写后，auto-testing 编排器会自动启用 backend 子技能；
  // 纯前端项目可保留默认值 ''，编排器会自动跳过 API 测试。
  backend: {
    url: '',
    healthPath: '',
  },

  // 角色、账号、密码、文件（有几个角色，写几条；至少保留管理员）
  accounts: [
    {
      file: 'auth/admin.json',
      username: '<TODO: 管理员账号>',
      password: '<TODO>',
      role: '管理员',
      desc: '<TODO: 管理员职责说明>',
    },
    // 按需增加其他角色：
    // {
    //   file: 'auth/role2.json',
    //   username: '...',
    //   password: '...',
    //   role: '...',
    //   desc: '...',
    // },
  ],

  // 项目中的模块（/init-project 爬取后回填）
  modules: [
    // 示例格式（/init-project 会自动生成）：
    // {
    //   name: '模块中文名',
    //   path: '/module/root-path',
    //   subMenus: [
    //     { name: '子菜单名', path: '/module/sub-path' },
    //   ],
    // },
  ],

  // 业务数据库（db-verify 必需）
  databases: {
    app: {
      host: '<TODO: DB host>',
      port: 3306,
      username: '<TODO>',
      password: '<TODO>',
      name: '<TODO: 业务库名>',
    },
  },

  // 禅道 Bug 写入配置
  // 登录密码不在此文件配置，放到 .env.local 的 ZENTAO_PASSWORD 环境变量（参考 .env.local.example）
  zentao: {
    url: '<TODO: 禅道 Web 根 URL，如 http://10.0.0.10:9090/zentao，含 /zentao 前缀>',
    loginAccount: '<TODO: 登录账号(禅道 username)>',
    defaultAssignee: null,            // 默认指派人的禅道 username；null = 不指派等人认领
    // 禅道 DB 连接(仅用于受限 UPDATE,绑定上传的截图到 bug + 直写 steps)
    // 原因:禅道 Restful API 不支持 (1) 更新 file 的 objectType/objectID/extra 绑定字段;
    //       (2) 保存 bug.steps 时原样保留 {fileId.ext} 占位符(API 会 HTML 实体化成 %7B/%7D)
    // 安全:zentao-api-client 内置严格 WHERE 条件(只改当前登录用户本次 session 产生的数据)
    db: {
      host: '<TODO: 禅道 DB host,通常与 url 同 IP>',
      port: 3306,
      name: 'zentao',
      username: '<TODO: DB 用户名>',
      password: '<TODO: DB 密码>',
    },
  },
};
