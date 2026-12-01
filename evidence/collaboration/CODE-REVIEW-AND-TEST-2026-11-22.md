# 代码审查、测试与线上行为测试报告（2026-11-22）

执行人：Kimi Work Agent ｜ 范围：仓库全量代码 + 生产站点 https://collabspace.purelamp.uk

## 一、功能清单（代码盘点结果）

### 1. 架构组成

| 模块 | 位置 | 职责 |
| --- | --- | --- |
| Web 前端 | `apps/web` | Next.js 14 App Router，48 个页面（登录/注册/找回密码 + 24 个应用内模块） |
| API 服务 | `apps/api` | NestJS 10，29 个业务模块 |
| 协作 WS 服务 | `apps/collab` | 独立 Node WebSocket + Yjs CRDT + durable ACK |
| 协作协议包 | `packages/collab-protocol` | 帧定义（zod 强校验）、白板图元 schema、连接线路径、脑图布局 |
| 协作存储包 | `packages/collab-store` | 文档 SQL、快照、Office 存储、权限边界 |

### 2. API 业务模块（29 个）

agent、assistant、audit、auth、billing、depts、documents、files、groups、health、im、invitations、mail、meetings、memberships、monitor、notices、notifications、organizations、projects、provisioning、realtime、roles、search、system、tasks、users、voice、workspaces

### 3. 功能域

- **身份与租户**：注册/登录/邮箱验证/忘记密码/OAuth、多组织切换、成员/角色/部门/岗位、邀请。
- **协作内容**：富文本、Markdown、白板（40 种图元 schema，目录 35 项）、Mermaid、Word/Excel/PPT（ONLYOFFICE）。
- **白板交互**：箭头拖线（绑定/自由）、多选/框选、智能参考线、层级顺序、对齐分布、图元评论/评审、AI 生成流程图。
- **实时协作**：在线成员、评论、命名版本、自动快照、断线重连与离线续写。
- **IM**：单聊/群聊、已读、输入中、附件、语音听写。
- **AI**：摘要/行动项/翻译/写邮件/项目问答；写操作走「计划 → 确认 → 应用」，幂等 + 审计。
- **语音**：ElevenLabs Scribe v2 听写 + multilingual v2 合成，失败不自动重试。
- **治理**：审计（敏感字段脱敏）、登录日志、公告、系统配置、监控、套餐沙盒。
- **安全机制**：服务端组织上下文 + PostgreSQL FORCE RLS、资源 ACL、最后一个 OWNER 保护（`memberships.controller.ts` assertNotLastOwner/assertAnotherActiveOwner）、权限码匹配（`*` 与 `module:*` 通配）。

## 二、新增测试用例（本次编写）

| 文件 | 用例数 | 覆盖点 |
| --- | --- | --- |
| `apps/api/tests/permissions-masking.test.cjs` | 8 | `hasPermission` 超通配/精确/模块通配/前缀边界；`hasAny`；`maskSensitive` 嵌套/数组/大小写/Date；`normalizeForJson` BigInt 序列化 |
| `packages/collab-store/tests/protocol-frames.test.cjs` | 8 | auth 帧票据/版本/docId 强校验；update/sync/presence 边界；连接器约束（无端点/自连/错挂/挂连接器）；脑图 parent 与成环；connectorPath 三线型 + 重叠退化 + 菱形/椭圆边界；layoutMindmap 方向性/确定性/空间不足报错 |

同时修复一处**过时断言**（非本次新写代码引入）：`palette.test.cjs` 把图元目录数量写死为 8，实际已演进到 35。按测试原意图改为「目录非空 + 类型唯一 + 逐个落在 boardShape 白名单」，不再写死数量。已把 `protocol-frames.test.cjs` 注册进 `scripts/test-collab.cjs`。

## 三、本地测试结果

| 套件 | 结果 |
| --- | --- |
| `apps/api`（22 个文件） | 84 例：76 通过 / 0 失败 / 8 跳过（跳过项需外部真实服务凭据） |
| `apps/web`（10 个文件） | 33 例：33 通过 |
| `scripts/test-collab.cjs`（14 个文件，含本地 Postgres 集成） | 44 例：44 通过（修复 palette 过时断言后） |
| **合计** | **161 例，153 通过，8 跳过，0 失败** |

## 四、线上功能与行为测试（生产站点）

测试方式：内置浏览器操作 + 网络抓包 + API 直连。无演示账号，已认证流程不在本次范围。

### 通过项（符合预期）

| # | 场景 | 结果 |
| --- | --- | --- |
| 1 | 登录页/找回密码页/注册页渲染 | 正常，文案与可访问性角色完整 |
| 2 | 错误凭据登录 | API 返回 401，失败关闭 |
| 3 | 连续错误登录 | 第 6 次起返回 429，限流生效 |
| 4 | 未登录访问 /dashboard | 重定向回 /login，受保护页面失败关闭 |
| 5 | 无 token / 假 token 访问 /api/v1/documents | 均 401 |
| 6 | /api/v1/health | 200，database/redis 均 up |
| 7 | 忘记密码（不存在的邮箱） | 201 + 统一文案「如果该邮箱已注册…」，无用户枚举 |
| 8 | 注册接口非法输入 | 400 + 结构化错误（code/message[]/request_id/retryable） |
| 9 | OAuth providers 端点 | 200 |

### 发现的问题

**P1 缺陷：登录失败后错误提示被页面重载销毁（用户看不到失败原因）**

- 复现：登录页输入错误凭据 → POST /auth/login 返回 401 → 紧接着整页 GET /login 重载 → 表单清空、`role="alert"` 错误条消失。
- 根因：`apps/web/src/lib/api.ts:23-29` 的 axios 响应拦截器对**任何** 401 都执行 `window.location.href = "/login"`，包括登录请求自身的 401。`login/page.tsx:58` 设置的 `error` 状态尚未被用户看到，页面已重载。
- 修复建议：拦截器中对 `/auth/login`、`/auth/register`、`/auth/forgot-password` 等公开端点跳过重定向（按 `err.config.url` 判断），仅对带 token 的已认证请求 401 执行登出跳转。

**P3 体验问题：前端表单校验失败静默无反馈**

- 登录页空表单/非法邮箱、注册页弱密码（< 8 位）提交时被 react-hook-form + zod 拦截，不发请求，但页面**无任何校验提示文案**（两个页面的源码均未渲染字段级 `errors`）。
- 修复建议：在表单字段下渲染 `formState.errors` 的提示文本。

**观察项：前端域连通性抖动**

- 测试期间 collabspace.purelamp.uk（Vercel，76.76.21.21）曾两次从本机网络超时（curl 全 000），数分钟后自愈；API 域（腾讯云）全程正常。倾向于是本地到 Vercel 的链路抖动，建议用外部可用性监控确认是否为站点侧问题。

## 五、缺陷修复（2026-11-22 完成）

### P1：登录失败错误提示被整页重载销毁

**改动**：`apps/web/src/lib/api.ts` — 新增 `isPublicAuthRequest()`，401 拦截器对公开认证端点（`/auth/login`、`/auth/register`、`/auth/forgot-password`、`/auth/reset-password`、`/auth/verify-email`、`/auth/resend-verification`、`/auth/oauth/*`）跳过强制登出跳转；其余已认证请求的 401 行为不变（清会话 + 广播 `collabspace:logout` + 跳 `/login`）。

**回归测试**：`apps/web/tests/api-401-interceptor.test.cjs`（5 例）——公开端点判定全覆盖；登录 401 不跳转/不清会话/错误原样抛回；忘记密码/重置/OAuth 401 不触发登出；业务请求 401 仍清会话并跳转；非 401 不触发。

### P3：表单校验失败静默无反馈

**改动**：`apps/web/src/app/login/page.tsx` 与 `apps/web/src/app/register/page.tsx` — zod schema 增加中文提示（"请输入有效邮箱"、"密码至少 8 位"、"请输入姓名"）；每个输入框下渲染字段级 `role="alert"` 错误文本并加 `aria-invalid` 标记（红色边框）。

**端到端验证**（本地 `next dev`）：登录页空提交 → 邮箱+密码各显示对应错误；合法邮箱+短密码 → 仅密码报错；注册页姓名/邮箱合法+弱密码 → 仅密码字段报错，无误报。

### 验证汇总

前端套件 38/38 通过，`tsc --noEmit` 通过。生产站点仍为旧构建，部署后需复测「登录失败停留并显示原因」与「空表单显示校验提示」两条路径。

## 七、UI/UX 统一改造（2026-11-22 完成）

范围：白板（`Whiteboard.tsx`）、文档编辑（`documents/[docId]/page.tsx` + `CollaborationHub.tsx`）、Office 在线编辑（`office/[id]/page.tsx`）。

**字号规范**：三处界面的 meta/label 层级统一为 `text-[11px]`（与既有设计系统 Field/Badge 一致），正文 `text-sm`、小字 `text-xs`；清除全部 9px/10px 离群值（白板 7 处、协作中心 2 处、Office 头像 2 处、文档状态行 1 处）。

**统一组件**：白板 Mermaid 源码面板的 4 个原生样式按钮替换为共享 `Button` 组件（secondary/primary/ghost），主按钮从 `bg-blue-600` 统一为 slate-900 主色；「Frame」英文标签改为「容器」；面板标题补 `text-sm`。

**去除冗余元素**：Office 页头移除与底部状态行重复的服务器版本号与文件类型标签（底部 `role=status` 行为唯一实时状态源），页头只保留身份（角色徽标/连接状态/在线头像）。

**验证**：`tsc --noEmit` 通过，前端 38/38 测试通过。视觉截图受客户端渲染限制（面板遮挡时渲染冻结）未能取证，以类型检查与 DOM 断言为准。

## 八、协作空间与项目空间微调（2026-11-22 完成）

**项目空间**（`projects/page.tsx`）：
- 移除项目卡片左上角的装饰性 `P01` 序号（无功能，制造视觉噪音）
- 工作区名称从卡片底部移到卡片顶部状态徽标旁（元信息与状态徽标同行，布局更紧凑）
- 卡片标题 `1.4rem` → `text-xl`（1.25rem），与全站小节标题一致
- 工作区筛选条的项目计数 `10px` → `11px`

**项目详情页**（`projects/[id]/page.tsx`）：2 处 `10px` 版本号/计数 → `11px`。

**协作空间**（`CollaborationHub.tsx`）：页面主标题 `2.4–3rem` → `2rem / 2.55rem`，与 `PageHeader` 标准对齐，消除页面间标题尺寸漂移。

**验证**：`tsc --noEmit` 通过，前端 38/38 测试通过。

## 六、结论

代码结构清晰，权限/审计/租户隔离等核心领域规则有真实实现且有测试覆盖；本地 166 例测试全绿（修复 1 处过时断言、新增 21 例后）。生产站点安全行为（401/429/无枚举/受保护重定向）全部符合预期。P1（登录失败错误被重载销毁）与 P3（表单校验静默）均已修复并通过回归测试与端到端验证，待部署后线上复测。
