const { test, expect } = require("@playwright/test");
const { randomUUID } = require("node:crypto");
const config = require("./config.cjs");
test.skip(process.env.VOICE_ONLINE_ACCEPTANCE !== "1", "Explicit synthetic online acceptance only");
const proxy = process.env.COLLAB_ACCEPTANCE_PROXY
  ? { server: process.env.COLLAB_ACCEPTANCE_PROXY }
  : undefined;
test.use({
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
  permissions: ["microphone"],
  ...(proxy ? { proxy } : {}),
});
async function session(request, email) {
  const r = await request.post(`${config.NEXT_PUBLIC_API_URL}/auth/login`, {
    data: { email, password: config.TEST_PASSWORD },
  });
  expect(r.ok()).toBeTruthy();
  return {
    Authorization: `Bearer ${(await r.json()).accessToken}`,
    "x-organization-id": config.TEST_ORG,
  };
}
async function login(page, email) {
  await page.goto(`${config.WEB_URL}/login`);
  await page.locator("input[type=email]").fill(email);
  await page.locator("input[type=password]").fill(config.TEST_PASSWORD);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL("**/dashboard");
}
test("formal domain: two synthetic users exchange private voice; 3D preference persists; cloud disabled; mail stays preview only", async ({
  page,
  request,
  browser,
}) => {
  test.setTimeout(1200000);
  expect(new URL(config.WEB_URL).hostname).toBe("collabspace.purelamp.uk");
  expect(config.DATABASE_ADMIN_URL).toBeUndefined();
  const headers = await session(request, config.TEST_OWNER_EMAIL),
    status = await request.get(`${config.NEXT_PUBLIC_API_URL}/voice/status`, { headers });
  expect(status.ok()).toBeTruthy();
  const capability = await status.json();
  expect(capability.configured).toBe(false);
  expect(capability.realistic.configured).toBe(false);
  const profile = await request.get(`${config.NEXT_PUBLIC_API_URL}/voice/persona`, { headers });
  expect(profile.ok()).toBeTruthy();
  const original = await profile.json();
  let peerContext;
  try {
    const created = await request.post(`${config.NEXT_PUBLIC_API_URL}/conversations/direct`, {
      headers,
      data: { userId: config.TEST_MEMBER },
    });
    expect(created.ok()).toBeTruthy();
    const { id } = await created.json();
    await login(page, config.TEST_OWNER_EMAIL);
    await page.goto(`${config.WEB_URL}/im?c=${id}`);
    await expect(page.getByPlaceholder("输入消息...")).toBeVisible();
    await page.getByRole("button", { name: "我的数字分身", exact: true }).click();
    const language = page.getByRole("group", { name: "形象默认语言" });
    const legacyLanguage = page.getByRole("combobox", { name: "形象默认语言" });
    await expect(language.or(legacyLanguage)).toBeVisible({ timeout: 90000 });
    await expect(page.getByLabel("本人素材草稿授权")).toBeVisible();
    await expect(page.getByLabel("形象风格")).toHaveCount(0);
    await expect(page.getByLabel("3D卡通预览")).toHaveCount(0);
    const targetLocale = original.locale === "en-US" ? "zh-CN" : "en-US";
    const targetButton = language.getByRole("button", {
      name: targetLocale === "en-US" ? "English" : "中文",
      exact: true,
    });
    const usesButtons = await language.isVisible();
    if (usesButtons) await targetButton.click();
    else await legacyLanguage.selectOption(targetLocale);
    const saved = page.waitForResponse(
      (r) => r.url().endsWith("/voice/persona") && r.request().method() === "PUT",
    );
    await page.getByRole("button", { name: "保存形象偏好" }).click();
    expect((await saved).ok()).toBeTruthy();
    const savedProfile = await (
      await request.get(`${config.NEXT_PUBLIC_API_URL}/voice/persona`, { headers })
    ).json();
    expect(savedProfile.locale).toBe(targetLocale);
    await page.reload();
    await page.getByRole("button", { name: "我的数字分身", exact: true }).click();
    if (usesButtons) await expect(targetButton).toHaveAttribute("aria-pressed", "true");
    else await expect(legacyLanguage).toHaveValue(targetLocale, { timeout: 90000 });
    await page.screenshot({
      path: "evidence/collaboration/voice-persona-online-persona.png",
      fullPage: true,
    });
    const text = `Synthetic voice acceptance ${randomUUID()}`;
    await page.getByPlaceholder("输入消息...").fill(text);
    await page.getByText("语音选项", { exact: true }).click();
    await expect(page.getByRole("button", { name: "生成语音朗读", exact: true })).not.toBeVisible();
    await page.getByRole("button", { name: /^录音/ }).click();
    await expect(page.getByRole("button", { name: /^结束录音/ })).toBeVisible();
    await page.waitForTimeout(1100);
    await page.getByRole("button", { name: /^结束录音/ }).click();
    await expect(page.getByLabel("录音试听")).toBeVisible();
    await expect(page.getByRole("button", { name: "转写到正文" })).not.toBeVisible();
    const sent = page.waitForResponse(
      (r) => r.url().endsWith(`/conversations/${id}/messages`) && r.request().method() === "POST",
    );
    await page.getByRole("button", { name: "发送语音和当前文字" }).click();
    const response = await sent;
    expect(response.ok()).toBeTruthy();
    const message = await response.json();
    expect(message.content).toBe(text);
    expect(message.attachment.mimeType).toBe("audio/wav");
    await expect(page.getByLabel("录音试听")).toHaveCount(0);
    const memberHeaders = await session(request, config.TEST_MEMBER_EMAIL);
    const media = await request.get(
      `${config.NEXT_PUBLIC_API_URL}/messages/attachments/${message.attachment.id}/download`,
      { headers: memberHeaders },
    );
    expect(media.ok()).toBeTruthy();
    const pcm = await media.body();
    expect(pcm.toString("ascii", 0, 4)).toBe("RIFF");
    expect(pcm.readUInt32LE(24)).toBe(16000);
    const rejected = await request.get(
      `${config.NEXT_PUBLIC_API_URL}/messages/attachments/${message.attachment.id}/download`,
      { headers: { ...headers, "x-organization-id": "voice-test-foreign-org" } },
    );
    expect(rejected.ok()).toBeFalsy();
    const replay = await request.post(
      `${config.NEXT_PUBLIC_API_URL}/conversations/${id}/messages`,
      {
        headers,
        data: {
          requestId: message.id,
          type: "FILE",
          content: text,
          attachmentId: message.attachment.id,
        },
      },
    );
    expect(replay.ok()).toBeTruthy();
    expect((await replay.json()).id).toBe(message.id);
    peerContext = await browser.newContext(proxy ? { proxy } : {});
    const peer = await peerContext.newPage();
    await login(peer, config.TEST_MEMBER_EMAIL);
    await peer.goto(`${config.WEB_URL}/im?c=${id}`);
    await expect(peer.getByText(text, { exact: true })).toBeVisible();
    await peer.getByRole("button", { name: "加载语音（鉴权）" }).last().click();
    await expect(peer.getByLabel("语音消息").last()).toBeVisible();
    await peer.screenshot({
      path: "evidence/collaboration/voice-persona-online-peer.png",
      fullPage: true,
    });
    let mailPosts = 0;
    await page.route("**/assistant/mail", (route) => {
      if (route.request().method() === "POST") {
        mailPosts++;
        return route.abort();
      }
      return route.continue();
    });
    await page.goto(`${config.WEB_URL}/assistant`);
    await page.getByRole("button", { name: /写邮件/ }).click();
    await page.getByLabel("项目", { exact: true }).selectOption(config.TEST_PROJECT);
    await expect(page.getByLabel("可修改结果")).toBeVisible();
    await page.getByLabel("可修改结果").fill("Synthetic preview only. Do not send.");
    await expect(
      page.getByRole("button", { name: "生成语音朗读", exact: true }).last(),
    ).not.toBeVisible();
    await page.locator("input[type=email]").fill(config.TEST_OWNER_EMAIL);
    await page.getByRole("button", { name: "预览并发送邮件" }).click();
    await expect(page.getByRole("button", { name: "确认发送", exact: true })).toBeVisible();
    expect(mailPosts).toBe(0);
    await page.screenshot({
      path: "evidence/collaboration/voice-persona-online-mail-preview.png",
      fullPage: true,
    });
  } finally {
    await peerContext?.close().catch(() => {});
    try {
      const restored = await request.put(`${config.NEXT_PUBLIC_API_URL}/voice/persona`, {
        headers,
        data: { style: original.style, locale: original.locale },
      });
      if (!restored.ok()) console.error("persona restore returned", restored.status());
    } catch (e) {
      console.error("persona restore failed", e);
    }
  }
});
