const { test, expect } = require("@playwright/test"),
  { randomUUID } = require("crypto"),
  c = require("./config.cjs");
test.use({ launchOptions: { args: ["--disable-http2", "--disable-quic"] } });
test("math formulas: two-user source edits, real drag, offline reconnect, persistence and viewer refusal", async ({
  browser,
  request,
}) => {
  test.setTimeout(420000);
  const api = c.NEXT_PUBLIC_API_URL,
    ctxs = [],
    headersFor = (t) => ({ Authorization: "Bearer " + t, "x-organization-id": c.TEST_ORG });
  const login = async (email) => {
    const r = await request.post(api + "/auth/login", {
      data: { email, password: c.TEST_PASSWORD },
    });
    expect(r.ok()).toBeTruthy();
    return (await r.json()).accessToken;
  };
  const owner = await login(c.TEST_OWNER_EMAIL),
    peer = await login(c.TEST_MEMBER_EMAIL),
    viewer = await login(c.TEST_ADMIN_EMAIL),
    headers = headersFor(owner);
  const dr = await request.post(api + "/documents", {
    headers,
    data: {
      projectId: c.TEST_PROJECT,
      title: "Math release " + randomUUID().slice(0, 8),
      kind: "DOCUMENT",
    },
  });
  expect(dr.ok()).toBeTruthy();
  const d = await dr.json();
  for (const [userId, role] of [
    [c.TEST_MEMBER, "EDITOR"],
    [c.TEST_ADMIN, "VIEWER"],
  ])
    expect(
      (
        await request.put(api + "/documents/" + d.id + "/grants", {
          headers,
          data: { userId, role },
        })
      ).ok(),
    ).toBeTruthy();
  const open = async (token) => {
    const ctx = await browser.newContext({ viewport: { width: 1600, height: 1100 } });
    ctxs.push(ctx);
    await ctx.addInitScript(
      ({ token, org }) => {
        localStorage.setItem("access_token", token);
        localStorage.setItem("current_org_id", org);
      },
      { token, org: c.TEST_ORG },
    );
    const p = await ctx.newPage();
    await p.goto(c.WEB_URL + "/projects/" + c.TEST_PROJECT + "/documents/" + d.id, {
      timeout: 120000,
    });
    await expect(p.getByRole("textbox", { name: "协作文档正文" })).toBeVisible();
    return p;
  };
  const source = (p) => p.getByLabel("LaTeX 公式源码"),
    body = (p) => p.getByRole("textbox", { name: "协作文档正文" }),
    annotations = (p) => body(p).locator(".node-documentFormula annotation"),
    saved = (p) =>
      expect(p.getByRole("status").filter({ hasText: "已保存到服务器" })).toBeVisible({
        timeout: 90000,
      });
  try {
    const a = await open(owner),
      b = await open(peer),
      v = await open(viewer);
    await saved(a);
    await a.getByRole("button", { name: "数学公式", exact: true }).click();
    const initial = "\\frac{a}{b}";
    await source(a).fill(initial);
    await a.getByRole("button", { name: "插入 / 更新选中公式", exact: true }).click();
    await expect(annotations(a)).toHaveText([initial]);
    await expect(annotations(b)).toHaveText([initial]);
    await saved(a);
    await body(a).locator(".node-documentFormula").first().click();
    const updated = "\\int_0^1 x^2 dx";
    await source(a).fill(updated);
    await a.getByRole("button", { name: "插入 / 更新选中公式", exact: true }).click();
    await expect(annotations(b)).toHaveText([updated]);
    await saved(a);
    await body(a).locator(".node-documentFormula").first().click();
    await source(a).fill("\\frac{");
    await a.getByRole("button", { name: "插入 / 更新选中公式", exact: true }).click();
    await expect(a.getByRole("alert").filter({ hasText: "公式无效或过长" })).toBeVisible();
    await expect(annotations(b)).toHaveText([updated]);
    const offline = "\\begin{bmatrix}a&b\\\\c&d\\end{bmatrix}";
    await a.context().setOffline(true);
    await source(a).fill(offline);
    await a.getByRole("button", { name: "插入 / 更新选中公式", exact: true }).click();
    await expect(annotations(a)).toHaveText([offline]);
    await a.waitForTimeout(500);
    await a.context().setOffline(false);
    await expect(annotations(b)).toHaveText([offline], { timeout: 90000 });
    await saved(a);
    await a.reload();
    await expect(annotations(a)).toHaveText([offline]);
    await saved(a);
    await a.getByRole("button", { name: "数学公式", exact: true }).click();
    const card = a.getByRole("button", { name: /正弦/ }).first();
    await card.dragTo(body(a), { targetPosition: { x: 80, y: 15 } });
    await expect(annotations(a)).toHaveCount(2);
    await expect(annotations(b)).toHaveCount(2);
    await saved(a);
    await expect(v.getByRole("button", { name: "数学公式", exact: true })).toBeDisabled();
    await expect(annotations(v)).toHaveCount(2);
    await a.screenshot({ path: ".test-runs/math-mail-acceptance.png", fullPage: true });
    console.log(
      "Real formula source update, invalid rejection, mouse drag, offline merge, refresh persistence and VIEWER refusal passed",
    );
  } finally {
    for (const ctx of ctxs) await ctx.close();
  }
});
