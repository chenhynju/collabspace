const { test, expect } = require("@playwright/test"),
  { randomBytes } = require("node:crypto"),
  fs = require("node:fs"),
  path = require("node:path"),
  config = require("./config.cjs");
test.use({
  actionTimeout: 30000,
  ...(process.env.COLLAB_BROWSER_HTTP1 === "1"
    ? { launchOptions: { args: ["--disable-http2", "--disable-quic"] } }
    : {}),
});
test("account security: UI change, stale-token denial, target-identity rejection and restore demo password", async ({
  browser,
  request,
}) => {
  test.skip(
    process.env.PASSWORD_BROWSER_TEST !== "1",
    "Explicit synthetic-account password acceptance only",
  );
  test.setTimeout(300000);
  const api = config.NEXT_PUBLIC_API_URL,
    email = config.TEST_MEMBER_EMAIL,
    original = config.TEST_PASSWORD,
    temporary = "Collab-Test-" + randomBytes(12).toString("base64url") + "9!",
    recovery = path.resolve(".test-runs/password-acceptance/recovery.json");
  fs.mkdirSync(path.dirname(recovery), { recursive: true });
  const login = (password) => request.post(api + "/auth/login", { data: { email, password } });
  let ctx;
  try {
    const r = await login(original);
    expect(r.ok()).toBeTruthy();
    const token = (await r.json()).accessToken,
      h = { Authorization: "Bearer " + token };
    expect(
      (
        await request.post(api + "/auth/change-password", {
          data: { currentPassword: "wrong", newPassword: temporary, confirmPassword: temporary },
        })
      ).status(),
    ).toBe(401);
    expect(
      (
        await request.post(api + "/auth/change-password", {
          headers: h,
          data: {
            currentPassword: original,
            newPassword: temporary,
            confirmPassword: temporary,
            userId: config.TEST_ADMIN,
          },
        })
      ).status(),
    ).toBe(400);
    ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    await ctx.addInitScript(
      ({ token, org }) => {
        localStorage.setItem("access_token", token);
        localStorage.setItem("current_org_id", org);
      },
      { token, org: config.TEST_ORG },
    );
    const p = await ctx.newPage();
    await p.goto(config.WEB_URL + "/account/security", { timeout: 120000 });
    await expect(p.getByRole("heading", { name: "账号安全", exact: true })).toBeVisible();
    await expect(p.getByText("当前账号：" + email)).toBeVisible();
    await p.getByLabel("当前密码", { exact: true }).fill("Wrong-Password-123!");
    await p.getByLabel("新密码", { exact: true }).fill(temporary);
    await p.getByLabel("确认新密码", { exact: true }).fill(temporary);
    await p.getByRole("button", { name: "修改密码并重新登录", exact: true }).click();
    await expect(p.locator("p[role=alert]")).toContainText("当前密码错误");
    await p.getByLabel("当前密码", { exact: true }).fill(original);
    await p.getByLabel("确认新密码", { exact: true }).fill(temporary + "x");
    await p.getByRole("button", { name: "修改密码并重新登录", exact: true }).click();
    await expect(p.locator("p[role=alert]")).toContainText("两次输入的新密码不一致");
    await p.getByLabel("确认新密码", { exact: true }).fill(temporary);
    fs.writeFileSync(recovery, JSON.stringify({ email, temporary }), { mode: 0o600 });
    const [changed] = await Promise.all([
      p.waitForResponse(
        (r) => r.url().endsWith("/auth/change-password") && r.request().method() === "POST",
      ),
      p.getByRole("button", { name: "修改密码并重新登录", exact: true }).click(),
    ]);
    expect(changed.ok()).toBeTruthy();
    await expect(p).toHaveURL(/\/login(?:\?password_changed=1)?$/);
    await expect(p.getByRole("status")).toContainText("密码已修改");
    expect((await request.get(api + "/users/me", { headers: h })).status()).toBe(401);
    expect((await login(original)).status()).toBe(401);
    const fresh = await login(temporary);
    expect(fresh.ok()).toBeTruthy();
    await p.locator("input[type=email]").fill(email);
    await p.locator("input[type=password]").fill(temporary);
    await p.getByRole("button", { name: "登录", exact: true }).click();
    await expect(p).toHaveURL(/dashboard/);
    await p.getByRole("link", { name: "账号安全 · 修改密码", exact: true }).click();
    await expect(p.getByRole("heading", { name: "账号安全", exact: true })).toBeVisible();
    await p.screenshot({
      path: "evidence/collaboration/account-security-online.png",
      fullPage: true,
    });
    await p.getByLabel("当前密码", { exact: true }).fill(temporary);
    await p.getByLabel("新密码", { exact: true }).fill(original);
    await p.getByLabel("确认新密码", { exact: true }).fill(original);
    await p.getByRole("button", { name: "修改密码并重新登录", exact: true }).click();
    await expect(p).toHaveURL(/\/login(?:\?password_changed=1)?$/);
    expect((await login(original)).ok()).toBeTruthy();
    expect((await login(temporary)).status()).toBe(401);
    await p.screenshot({
      path: "evidence/collaboration/account-password-changed-online.png",
      fullPage: true,
    });
    console.log(
      "UI password change, wrong/mismatch/forged-target, stale-token denial and original demo credential restoration passed",
    );
  } finally {
    if (ctx) await ctx.close();
    const restored = await login(original);
    if (!restored.ok()) {
      const fresh = await login(temporary);
      if (!fresh.ok()) throw Error("Demo password restoration needs private recovery record");
      const token = (await fresh.json()).accessToken,
        back = await request.post(api + "/auth/change-password", {
          headers: { Authorization: "Bearer " + token },
          data: { currentPassword: temporary, newPassword: original, confirmPassword: original },
        });
      if (!back.ok() || !(await login(original)).ok())
        throw Error("Demo password restoration failed; private recovery record retained");
    }
    fs.rmSync(recovery, { force: true });
  }
});
