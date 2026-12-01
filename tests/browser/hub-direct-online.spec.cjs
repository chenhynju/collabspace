const { test, expect } = require("@playwright/test"),
  { randomUUID } = require("node:crypto"),
  c = require("./config.cjs");
test.skip(
  process.env.HUB_DIRECT_ONLINE !== "1" ||
    c.WEB_URL !== "https://collabspace.purelamp.uk" ||
    c.TEST_OWNER_EMAIL !== "owner@acme.dev",
  "Explicit canonical synthetic acceptance only",
);
async function enter(page, request, path) {
  const r = await request.post(c.NEXT_PUBLIC_API_URL + "/auth/login", {
    data: { email: c.TEST_OWNER_EMAIL, password: c.TEST_PASSWORD },
  });
  expect(r.ok()).toBeTruthy();
  const h = {
    Authorization: "Bearer " + (await r.json()).accessToken,
    "x-organization-id": c.TEST_ORG,
  };
  await page.addInitScript(
    ({ token, org }) => {
      localStorage.setItem("access_token", token);
      localStorage.setItem("current_org_id", org);
    },
    { token: h.Authorization.slice(7), org: c.TEST_ORG },
  );
  await page.goto(c.WEB_URL + path);
  return h;
}
test("formal site: one document entry directly opens rich text and existing Markdown without another selector", async ({
  page,
  request,
}) => {
  const h = await enter(page, request, `/projects/${c.TEST_PROJECT}/content`),
    suffix = randomUUID().slice(0, 8);
  await expect(page.getByRole("button", { name: "新建 Markdown", exact: true })).toHaveCount(0);
  const created = page.waitForResponse(
    (r) => r.url().endsWith("/documents") && r.request().method() === "POST",
  );
  await page.getByRole("button", { name: "新建 文档", exact: true }).click();
  const r = await created;
  expect(r.ok()).toBeTruthy();
  const rich = await r.json();
  await expect(page).toHaveURL(c.WEB_URL + `/projects/${c.TEST_PROJECT}/documents/${rich.id}`);
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "协作文档正文", exact: true })).toBeVisible({
    timeout: 90000,
  });
  const title = "Synthetic direct rich " + suffix;
  page.once("dialog", (dialog) => dialog.accept(title));
  const renamed = page.waitForResponse(
    (r) => r.url().endsWith("/documents/" + rich.id) && r.request().method() === "PATCH",
  );
  await page.getByRole("button", { name: "重命名", exact: true }).click();
  expect((await renamed).ok()).toBeTruthy();
  await expect(page.getByRole("heading", { name: title, exact: true })).toBeVisible();
  const source =
    "# Synthetic Markdown " + suffix + "\n\nOriginal **Markdown** source remains unchanged.";
  const m = await request.post(c.NEXT_PUBLIC_API_URL + "/documents", {
    headers: h,
    data: {
      projectId: c.TEST_PROJECT,
      title: "Synthetic existing Markdown " + suffix,
      kind: "MARKDOWN",
      source,
    },
  });
  expect(m.ok()).toBeTruthy();
  const md = await m.json();
  await page.goto(c.WEB_URL + `/projects/${c.TEST_PROJECT}/documents`);
  await expect(page.getByLabel("内容类型")).toHaveValue("DOCUMENT");
  await expect(page.getByRole("link", { name: new RegExp(title) })).toBeVisible();
  const link = page.getByRole("link", {
    name: new RegExp("Synthetic existing Markdown " + suffix),
  });
  await expect(link).toBeVisible();
  await page.screenshot({
    path: "evidence/collaboration/hub-unified-online-20261028.png",
    fullPage: true,
  });
  await link.click();
  await expect(page).toHaveURL(c.WEB_URL + `/projects/${c.TEST_PROJECT}/documents/${md.id}`);
  await expect(page.getByLabel("协作 Markdown 源码")).toHaveValue(source, { timeout: 90000 });
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await page.screenshot({
    path: "evidence/collaboration/hub-markdown-direct-online-20261028.png",
    fullPage: true,
  });
  console.log(
    JSON.stringify({
      status: "PASSED",
      rich: rich.id,
      markdown: md.id,
      scope: "synthetic acceptance project",
      sourceConverted: false,
    }),
  );
});
for (const [name, extension] of [
  ["Word", "docx"],
  ["Excel", "xlsx"],
  ["PowerPoint", "pptx"],
])
  test(
    "formal site: " + name + " card directly creates the correct document and opens Office route",
    async ({ page, request }) => {
      const h = await enter(page, request, `/projects/${c.TEST_PROJECT}/content`),
        pending = page.waitForResponse(
          (r) => r.url().endsWith("/office/create") && r.request().method() === "POST",
        );
      await page.getByRole("button", { name: "新建 " + name, exact: true }).click();
      const r = await pending;
      expect(r.ok()).toBeTruthy();
      expect(r.request().postDataJSON()).toMatchObject({ projectId: c.TEST_PROJECT, extension });
      const d = await r.json();
      await expect(page).toHaveURL(c.WEB_URL + "/office/" + d.id);
      const meta = await request.get(c.NEXT_PUBLIC_API_URL + "/documents/" + d.id, { headers: h });
      expect(meta.ok()).toBeTruthy();
      expect(await meta.json()).toMatchObject({ kind: "OFFICE", project_id: c.TEST_PROJECT });
      await expect(page.getByRole("dialog")).toHaveCount(0);
      console.log(
        JSON.stringify({ status: "PASSED", extension, document: d.id, editorRoute: true }),
      );
    },
  );
