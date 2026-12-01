const { test, expect } = require("@playwright/test"),
  fs = require("node:fs"),
  path = require("node:path"),
  { randomUUID, createHash } = require("node:crypto");
test.skip(process.env.RTC_VOICE_REAL_TEST !== "1", "Explicit real-provider test opt-in");
test("provider disconnect retries with fresh server authorization and revoked membership cannot rejoin", async ({
  browser,
  request,
}) => {
  const root = path.resolve(__dirname, "../.."),
    c = JSON.parse(fs.readFileSync(process.env.COLLAB_BROWSER_CONFIG));
  for (const u of [c.WEB_URL, c.NEXT_PUBLIC_API_URL])
    expect(["localhost", "127.0.0.1"]).toContain(new URL(u).hostname);
  expect(new URL(c.NEXT_PUBLIC_API_URL).port).toBe("14431");
  const env = require(path.join(root, "apps/api/node_modules/dotenv")).parse(
      fs.readFileSync(path.join(root, ".test-runs/private/third-party.env")),
    ),
    { RoomServiceClient } = require(path.join(root, "apps/api/node_modules/livekit-server-sdk"));
  const cloud = new RoomServiceClient(
    env.LIVEKIT_URL.replace(/^ws/, "http"),
    env.LIVEKIT_API_KEY,
    env.LIVEKIT_API_SECRET,
    { requestTimeout: 10, failover: false },
  );
  const { Client } = require(path.join(root, "packages/collab-store/node_modules/pg")),
    db = new Client({ connectionString: c.DATABASE_ADMIN_URL });
  await db.connect();
  const contexts = [];
  let id,
    suspended = false;
  const login = async (email) => {
    const r = await request.post(c.NEXT_PUBLIC_API_URL + "/auth/login", {
      data: { email, password: "Passw0rd!" },
    });
    expect(r.ok()).toBeTruthy();
    return (await r.json()).accessToken;
  };
  const a = await login("owner@acme.dev"),
    b = await login("member@acme.dev"),
    headers = { Authorization: "Bearer " + a, "x-organization-id": c.TEST_ORG };
  try {
    const title = "R3 recovery " + Date.now(),
      r = await request.post(c.NEXT_PUBLIC_API_URL + "/meetings", {
        headers,
        data: { requestId: randomUUID(), projectId: c.TEST_PROJECT, title },
      });
    expect(r.ok()).toBeTruthy();
    id = (await r.json()).id;
    const pages = [];
    for (const token of [a, b]) {
      const context = await browser.newContext();
      contexts.push(context);
      await context.addInitScript(
        ({ token, org }) => {
          localStorage.setItem("access_token", token);
          localStorage.setItem("current_org_id", org);
        },
        { token, org: c.TEST_ORG },
      );
      const p = await context.newPage();
      pages.push(p);
      await p.goto(c.WEB_URL + "/projects/" + c.TEST_PROJECT + "/meetings");
      await p
        .locator("li")
        .filter({ hasText: title })
        .getByRole("button", { name: "加入会议", exact: true })
        .click();
      await expect(p.getByRole("region", { name: "会议通话" })).toContainText("已连接");
    }
    const room =
      "rtc_" +
      createHash("sha256")
        .update(JSON.stringify([c.TEST_ORG, id]))
        .digest("hex");
    await cloud.deleteRoom(room);
    for (const p of pages)
      await expect(p.getByRole("button", { name: "重新验证并入会", exact: true })).toBeVisible();
    const changed = await db.query(
      "UPDATE org_membership SET status='SUSPENDED' WHERE organization_id=$1 AND user_id=$2 AND status='ACTIVE' RETURNING id",
      [c.TEST_ORG, c.TEST_MEMBER],
    );
    expect(changed.rowCount).toBe(1);
    suspended = true;
    const refused = pages[1].waitForResponse(
      (r) => r.url().endsWith("/meetings/" + id + "/join") && r.request().method() === "POST",
    );
    await pages[1].getByRole("button", { name: "重新验证并入会", exact: true }).click();
    expect([403, 404]).toContain((await refused).status());
    await expect(pages[1].getByRole("region", { name: "会议通话" })).toContainText("加入失败");
    const fresh = pages[0].waitForResponse(
      (r) => r.url().endsWith("/meetings/" + id + "/join") && r.request().method() === "POST",
    );
    await pages[0].getByRole("button", { name: "重新验证并入会", exact: true }).click();
    expect((await fresh).ok()).toBeTruthy();
    await expect(pages[0].getByRole("region", { name: "会议通话" })).toContainText("已连接");
    expect((await cloud.listParticipants(room)).length).toBe(1);
  } finally {
    if (suspended)
      await db.query(
        "UPDATE org_membership SET status='ACTIVE' WHERE organization_id=$1 AND user_id=$2 AND status='SUSPENDED'",
        [c.TEST_ORG, c.TEST_MEMBER],
      );
    if (id) {
      const end = await request.post(c.NEXT_PUBLIC_API_URL + "/meetings/" + id + "/end", {
        headers,
        data: {},
      });
      expect(end.ok()).toBeTruthy();
      expect((await end.json()).status).toBe("ENDED");
    }
    for (const context of contexts) await context.close();
    await db.end();
  }
});
