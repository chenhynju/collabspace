# 2026-11-17 协作空间、IM、语音和数字人回归

本地前端把 IM 听写语言和个人数字分身默认语言改为并列按钮。固定域名测试在当前线上版本执行。此次未发布本地 UI 变更。

| 结果 | 环境 | 验收 |
| --- | --- | --- |
| PASSED | 固定域名，合成账号，6 项 | 双账号 IM 各收一条且刷新历史一致，私有语音收发，数字人偏好保存及刷新，Agent 预设显示及恢复，私有素材隔离与撤销，DOCX 临时解析，富文本和既有 Markdown 从统一入口直达编辑器。邮件停留在确认预览。用例有复用，表内行为数多于用例数。 |
| PASSED | 本地 Edge 和隔离数据库，14 个独立用例 | 听写语言切换与延迟载入的偏好竞争，明确确认后上传 PCM，转写回填可编辑草稿并经手动确认发送，取消释放麦克风，异常保留草稿和录音，超时限制。用测试替身验证 STT/TTS，覆盖播放、停止和编辑后清除旧音频。另验收数字人语言保存及刷新，20 个静态预设筛选保存和权限冲突，WebGL 动作与授权 VRM 样例的表情，以及邮件预览与麦克风拒绝。 |
| PASSED | 本地 | Web 30 项自动化测试和 TypeScript 检查通过。 |
| 有首轮失败 | 本地 API 自动化 | 65 通过、8 跳过、1 失败。DOCX 解析在全量并发测试中超时，针对该用例单独复跑通过，固定域名的 DOCX 用例也通过。全量 API 套件本轮未再次运行。 |
| BLOCKED | 固定域名 | `/voice/status` 返回 Azure `configured: false`。真实 Azure STT/TTS、Azure 精确口型和真人照片或视频生成尚无法验收。真人私有素材覆盖上传、隔离和撤回。 |
| NOT_RUN | 生产 | 本地新按钮的线上验收、真实邮件发送、Stripe/PayPal 交易、20 款正式 VRM 模型及具备供应商凭据的 Agent 外部执行。 |

## 复现

- 固定域名使用既有脱敏合成测试配置，通过 `COLLAB_BROWSER_CONFIG` 传给 Playwright，分别运行 `im.spec.cjs`、`voice-persona-online.spec.cjs`、`persona-online.spec.cjs` 和 `hub-direct-online.spec.cjs -g 'one document entry'`。激活 `VOICE_ONLINE_ACCEPTANCE`、`PERSONA_ONLINE_UI` 和 `HUB_DIRECT_ONLINE`。
- 本地使用 `scripts/local-up.cjs` 新建独立环境，单独启动 127.0.0.1:6399 的 Redis。Playwright 运行 `im-dictation.spec.cjs`、`voice-persona.spec.cjs`、`voice-boundaries.spec.cjs`、`persona-catalog.spec.cjs`、`persona-motion.fixture.spec.cjs`。VRM 测试使用 `PERSONA_MOTION_FIXTURE_URL` 指向本地 Web。
- 本地首轮 API 未就绪，补齐 Redis 后开始有效回归。前端冷编译超时后预热页面，修正两处落后的测试断言（语音未配置提示和 VRM 模型状态定位），分别复跑两项通过。
- Web 自动化 `pnpm --filter @teamspace/web test`。Web 类型 `pnpm --filter @teamspace/web exec tsc --noEmit --incremental false`。API 自动化 `pnpm --filter @teamspace/api test`。
