const { test, expect } = require("@playwright/test"),
  fs = require("node:fs"),
  path = require("node:path");
test.skip(
  process.env.RTC_VOICE_REAL_TEST !== "1",
  "Requires explicit opt-in to two real speech calls",
);
test.use({
  permissions: ["microphone"],
  launchOptions: {
    args: [
      "--use-fake-ui-for-media-stream",
      "--use-fake-device-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--use-file-for-fake-audio-capture=" + path.resolve(".test-runs/speech-live/en-US.wav"),
    ],
  },
});
test("real microphone recorder ASR returns editable draft; real TTS plays and stops", async ({
  page,
  request,
}) => {
  const c = JSON.parse(fs.readFileSync(process.env.COLLAB_BROWSER_CONFIG));
  expect(new URL(c.NEXT_PUBLIC_API_URL).port).toBe("14431");
  for (const value of [c.WEB_URL, c.NEXT_PUBLIC_API_URL])
    expect(["localhost", "127.0.0.1"]).toContain(new URL(value).hostname);
  const login = await request.post(c.NEXT_PUBLIC_API_URL + "/auth/login", {
    data: { email: "owner@acme.dev", password: "Passw0rd!" },
  });
  expect(login.ok()).toBeTruthy();
  const token = (await login.json()).accessToken;
  const r = await request.post(c.NEXT_PUBLIC_API_URL + "/conversations/direct", {
    headers: { Authorization: "Bearer " + token, "x-organization-id": c.TEST_ORG },
    data: { userId: c.TEST_MEMBER },
  });
  expect(r.ok()).toBeTruthy();
  const id = (await r.json()).id;
  await page.addInitScript(
    ({ token, org }) => {
      localStorage.setItem("access_token", token);
      localStorage.setItem("current_org_id", org);
      window.__speechPlays = 0;
      window.__speechPauses = 0;
      const play = HTMLMediaElement.prototype.play,
        pause = HTMLMediaElement.prototype.pause;
      HTMLMediaElement.prototype.play = function () {
        window.__speechPlays++;
        return play.call(this);
      };
      HTMLMediaElement.prototype.pause = function () {
        window.__speechPauses++;
        return pause.call(this);
      };
    },
    { token, org: c.TEST_ORG },
  );
  let speech = 0,
    messages = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/voice/jobs")) speech++;
    if (r.method() === "POST" && r.url().endsWith("/messages")) messages++;
  });
  await page.goto(c.WEB_URL + "/im?c=" + id);
  const draft = page.getByPlaceholder("输入消息...");
  await expect(draft).toBeVisible();
  await page.getByLabel("听写语言").selectOption("en-US");
  await page.getByRole("button", { name: "语音输入", exact: true }).click();
  await expect(page.getByRole("meter", { name: "麦克风音量" })).toBeVisible();
  await page.waitForTimeout(4500);
  await page.getByRole("button", { name: "确认转写", exact: true }).click();
  await expect(draft).toHaveValue(/work together/i, { timeout: 90000 });
  expect(messages).toBe(0);
  await draft.fill("Hello. This is an editable test draft.");
  await page.getByRole("button", { name: "语音选项", exact: true }).click();
  await page.getByLabel("语音语言", { exact: true }).selectOption("en-US");
  await page.getByRole("button", { name: "生成语音朗读", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__speechPlays), { timeout: 90000 })
    .toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "停止语音", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "停止语音", exact: true }).click();
  expect(await page.evaluate(() => window.__speechPauses)).toBeGreaterThan(0);
  expect(speech).toBe(2);
  expect(messages).toBe(0);
});
