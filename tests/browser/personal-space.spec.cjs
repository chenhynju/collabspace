const { test, expect } = require("@playwright/test"),
  fs = require("fs"),
  { execFileSync } = require("child_process"),
  { randomBytes } = require("crypto"),
  c = require("./config.cjs");
test.use({ launchOptions: { args: ["--disable-http2", "--disable-quic"] } });
test("blank organization registration repairs stale account context and preserves tenant isolation", async ({
  browser,
  request,
}) => {
  test.skip(process.env.PERSONAL_SIGNUP_TEST !== "1", "Explicit synthetic signup only");
  test.setTimeout(300000);
  const email =
      "personal-space-" + Date.now() + "-" + randomBytes(3).toString("hex") + "@example.invalid",
    password = "Personal-" + randomBytes(15).toString("base64url") + "1!",
    local = new URL(c.WEB_URL).hostname === "localhost";
  const old = await request.post(c.NEXT_PUBLIC_API_URL + "/auth/login", {
    data: { email: c.TEST_OWNER_EMAIL, password: c.TEST_PASSWORD },
  });
  expect(old.ok()).toBeTruthy();
  const oldToken = (await old.json()).accessToken,
    oldHeaders = { Authorization: "Bearer " + oldToken, "x-organization-id": c.TEST_ORG };
  const foreign = await request.post(c.NEXT_PUBLIC_API_URL + "/documents", {
    headers: oldHeaders,
    data: { projectId: c.TEST_PROJECT, title: "组织隔离验收 " + Date.now(), kind: "DOCUMENT" },
  });
  expect(foreign.ok()).toBeTruthy();
  const foreignDoc = await foreign.json();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addInitScript(
    ({ token, org }) => {
      if (!sessionStorage.getItem("personal-signup-seeded")) {
        localStorage.setItem("access_token", token);
        localStorage.setItem("current_org_id", org);
        sessionStorage.setItem("personal-signup-seeded", "1");
      }
    },
    { token: oldToken, org: c.TEST_ORG },
  );
  try {
    const p = await ctx.newPage();
    await p.goto(c.WEB_URL + "/register", { timeout: 120000 });
    await p.locator("input[name=name]").fill("个人协作验收");
    await p.locator("input[name=email]").fill(email);
    await p.locator("input[name=password]").fill(password);
    await expect(p.getByLabel("团队或组织名称")).toHaveValue("");
    const [r] = await Promise.all([
      p.waitForResponse(
        (r) => r.url().endsWith("/auth/register") && r.request().method() === "POST",
      ),
      p.getByRole("button", { name: "注册", exact: true }).click(),
    ]);
    expect(r.ok()).toBeTruthy();
    const data = await r.json();
    if (data.requireEmailVerification) {
      await expect(p).toHaveURL(/check-email/);
      let url;
      if (local) {
        const raw = fs.readFileSync(".test-runs/figma-local/api.log", "utf8"),
          part = raw.slice(raw.lastIndexOf("[verify] " + email));
        url = part.match(/https?:\/\/[^\s]+\/verify-email\?token=[\w-]+/)?.[0];
      } else {
        url = execFileSync("python", [".test-runs/personal-mail.py", email], {
          encoding: "utf8",
          timeout: 60000,
        }).trim();
      }
      if (!url) throw Error("Synthetic console verification message unavailable");
      const token = new URL(url).searchParams.get("token");
      await p.goto(c.WEB_URL + "/verify-email?token=" + encodeURIComponent(token), {
        timeout: 120000,
      });
    }
    await expect(p).toHaveURL(/dashboard/, { timeout: 90000 });
    const token = await p.evaluate(() => localStorage.getItem("access_token"));
    const me = await request.get(c.NEXT_PUBLIC_API_URL + "/users/me", {
      headers: { Authorization: "Bearer " + token },
    });
    expect(me.ok()).toBeTruthy();
    const profile = await me.json();
    expect(profile.email).toBe(email);
    expect(profile.organizations).toHaveLength(1);
    const org = profile.organizations[0];
    expect(org.id).not.toBe(c.TEST_ORG);
    expect(org.roleKeys).toContain("OWNER");
    expect(await p.evaluate(() => localStorage.getItem("current_org_id"))).toBe(org.id);
    const h = { Authorization: "Bearer " + token, "x-organization-id": org.id };
    const ws = await request.post(c.NEXT_PUBLIC_API_URL + "/workspaces", {
      headers: h,
      data: { name: "个人协作空间" },
    });
    expect(ws.ok()).toBeTruthy();
    const workspace = await ws.json();
    const project = await request.post(c.NEXT_PUBLIC_API_URL + "/projects", {
      headers: h,
      data: { name: "个人项目", workspaceId: workspace.id },
    });
    expect(project.ok()).toBeTruthy();
    const pr = await project.json(),
      dr = await request.post(c.NEXT_PUBLIC_API_URL + "/documents", {
        headers: h,
        data: { projectId: pr.id, title: "无公司名也可协作", kind: "BOARD" },
      });
    expect(dr.ok()).toBeTruthy();
    const doc = await dr.json();
    expect(
      (
        await request.post(c.NEXT_PUBLIC_API_URL + "/documents/" + doc.id + "/session-ticket", {
          headers: h,
        })
      ).ok(),
    ).toBeTruthy();
    await p.goto(c.WEB_URL + "/projects/" + pr.id + "/documents/" + doc.id);
    await p
      .getByLabel("协作 Mermaid 源码")
      .fill("flowchart LR\n Personal[个人空间] --> Saved[正常保存]");
    await expect(p.getByRole("status").filter({ hasText: "已保存到服务器" })).toBeVisible({
      timeout: 90000,
    });
    await p.reload();
    await expect(p.getByLabel("协作 Mermaid 源码")).toHaveValue(/正常保存/);
    expect(
      (
        await request.get(c.NEXT_PUBLIC_API_URL + "/projects", {
          headers: { ...h, "x-organization-id": c.TEST_ORG },
        })
      ).status(),
    ).toBe(403);
    for (const [id, headers] of [
      [foreignDoc.id, h],
      [doc.id, oldHeaders],
    ]) {
      const rr = await request.get(c.NEXT_PUBLIC_API_URL + "/documents/" + id, { headers });
      expect([403, 404]).toContain(rr.status());
      const ticket = await request.post(
        c.NEXT_PUBLIC_API_URL + "/documents/" + id + "/session-ticket",
        { headers },
      );
      expect([403, 404]).toContain(ticket.status());
    }
    await p.evaluate((oldOrg) => localStorage.setItem("current_org_id", oldOrg), c.TEST_ORG);
    await p.reload();
    await expect(p.getByLabel("协作 Mermaid 源码")).toHaveValue(/正常保存/);
    expect(await p.evaluate(() => localStorage.getItem("current_org_id"))).toBe(org.id);
    await p.screenshot({ path: ".test-runs/personal-space-acceptance.png", fullPage: true });
    console.log(
      "Blank-company signup, own OWNER workspace/project/doc, persistent WS edit, stale-cache repair and bidirectional foreign HTTP/ticket denial passed",
    );
  } finally {
    await ctx.close();
  }
});
