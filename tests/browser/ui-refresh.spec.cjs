const { test, expect } = require("@playwright/test"),
  c = require("./config.cjs");
test("Tailwind workspace desktop and mobile navigation", async ({ browser, request }) => {
  test.setTimeout(300000);
  const r = await request.post(c.NEXT_PUBLIC_API_URL + "/auth/login", {
    data: { email: c.TEST_OWNER_EMAIL, password: c.TEST_PASSWORD },
  });
  expect(r.ok()).toBeTruthy();
  const token = (await r.json()).accessToken,
    ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await ctx.addInitScript(
    ({ token, org }) => {
      localStorage.setItem("access_token", token);
      localStorage.setItem("current_org_id", org);
    },
    { token, org: c.TEST_ORG },
  );
  const p = await ctx.newPage();
  try {
    for (const route of ["/collaboration", "/files", "/account/security"]) {
      const endpoint =
        route === "/files" ? "/files" : route === "/collaboration" ? "/projects" : "/users/me";
      const response = p.waitForResponse(
        (r) => r.url() === c.NEXT_PUBLIC_API_URL + endpoint && r.request().method() === "GET",
      );
      await p.goto(c.WEB_URL + route, { timeout: 120000 });
      expect((await response).ok()).toBeTruthy();
      await expect(p.locator("nav")).toBeVisible();
      await expect(p.locator("h1").first()).toBeVisible();
      await p.screenshot({
        path: ".test-runs/ui-" + route.split("/").pop() + ".png",
        fullPage: true,
      });
    }
    await p.setViewportSize({ width: 390, height: 844 });
    await p.goto(c.WEB_URL + "/files");
    const open = p.getByRole("button", { name: "打开导航", exact: true });
    await expect(open).toBeVisible();
    await open.click();
    await expect(p.getByRole("link", { name: "协作空间", exact: true })).toBeVisible();
    await p.getByRole("link", { name: "协作空间", exact: true }).click();
    await expect(p).toHaveURL(/collaboration/);
    await expect(p.getByRole("heading", { name: "协作空间", exact: true })).toBeVisible();
    await expect(open).toHaveAttribute("aria-expanded", "false");
    await p.screenshot({ path: ".test-runs/ui-mobile.png", fullPage: true });
  } finally {
    await ctx.close();
  }
});
