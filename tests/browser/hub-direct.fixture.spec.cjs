const { test, expect } = require("@playwright/test");
const site = process.env.HUB_FIXTURE_URL || "";
test.skip(!site, "Local UI fixture only: set HUB_FIXTURE_URL (e.g. http://127.0.0.1:14420)");
test.beforeAll(async ({ request }) => {
  await request.get(site + "/projects/project-one/documents/created-document", { timeout: 300000 });
});
async function setup(page, { failure = false, offline = false } = {}) {
  const posts = [],
    docs = [
      {
        id: "rich",
        title: "Existing rich text",
        kind: "DOCUMENT",
        updated_at: "2026-10-28",
        role: "OWNER",
      },
      {
        id: "markdown",
        title: "Existing Markdown",
        kind: "MARKDOWN",
        updated_at: "2026-10-28",
        role: "OWNER",
      },
    ];
  await page.addInitScript(() => {
    localStorage.setItem("access_token", "synthetic-fixture-token");
    localStorage.setItem("current_org_id", "fixture-org");
  });
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request(),
      url = new URL(req.url()),
      p = url.pathname.replace("/api/v1", "");
    let data = [];
    if (p === "/users/me")
      data = {
        id: "owner",
        name: "Synthetic owner",
        email: "owner@acme.dev",
        organizations: [
          {
            id: "fixture-org",
            name: "Fixture organization",
            status: "ACTIVE",
            membershipStatus: "ACTIVE",
          },
        ],
      };
    else if (p === "/organizations/current") data = { perms: ["*"], roleKeys: ["OWNER"] };
    else if (p === "/projects")
      data = [
        { id: "project-one", name: "Project one" },
        { id: "project-two", name: "Project two" },
      ];
    else if ((p === "/documents" && req.method() === "POST") || p === "/office/create") {
      posts.push({ path: p, data: req.postDataJSON() });
      if (offline) return route.abort();
      if (failure) return route.fulfill({ status: 403, json: { message: "READ_ONLY" } });
      data = { id: p === "/documents" ? "created-document" : "created-office" };
    } else if (p === "/documents") data = docs;
    else if (p.startsWith("/documents/") || p.startsWith("/office/"))
      return route.fulfill({
        status: 404,
        json: { message: "Fixture tests route selection only" },
      });
    return route.fulfill({ json: data });
  });
  return posts;
}
test("project document card opens directly once, without repeating type or project selection", async ({
  page,
}) => {
  const posts = await setup(page);
  await page.goto(site + "/projects/project-one/content");
  const card = page.getByRole("button", { name: "新建 文档", exact: true });
  await expect(card).toBeEnabled();
  await expect(page.getByRole("button", { name: "新建 Markdown", exact: true })).toHaveCount(0);
  await card.dblclick();
  await expect(page).toHaveURL(/projects\/project-one\/documents\/created-document$/);
  expect(posts).toHaveLength(1);
  expect(posts[0].data).toMatchObject({ projectId: "project-one", kind: "DOCUMENT" });
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("one document filter includes rich text and Markdown, and existing Markdown opens its own route", async ({
  page,
}) => {
  await setup(page);
  await page.goto(site + "/projects/project-one/documents");
  await expect(page.getByLabel("内容类型")).toHaveValue("DOCUMENT");
  await expect(page.getByRole("link", { name: /Existing rich text/ })).toBeVisible();
  await expect(page.getByRole("link", { name: /Existing Markdown/ })).toBeVisible();
  await page.getByRole("link", { name: /Existing Markdown/ }).click();
  await expect(page).toHaveURL(/documents\/markdown$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
test("global entry asks for a project with buttons only, then immediately creates in that project", async ({
  page,
}) => {
  const posts = await setup(page);
  await page.goto(site + "/collaboration");
  await page.getByRole("button", { name: "新建 文档", exact: true }).click();
  const modal = page.getByRole("dialog", { name: "选择存放项目" });
  await expect(modal).toBeVisible();
  await expect(modal.getByRole("combobox")).toHaveCount(0);
  expect(posts).toHaveLength(0);
  await modal.getByRole("button", { name: "Project two", exact: true }).click();
  await expect(page).toHaveURL(/projects\/project-two\/documents\/created-document$/);
  expect(posts).toHaveLength(1);
  expect(posts[0].data.projectId).toBe("project-two");
});
for (const [name, extension] of [
  ["Word", "docx"],
  ["Excel", "xlsx"],
  ["PowerPoint", "pptx"],
])
  test(name + " card directly creates and opens the appropriate editor", async ({ page }) => {
    const posts = await setup(page);
    await page.goto(site + "/projects/project-one/content");
    await page.getByRole("button", { name: "新建 " + name, exact: true }).click();
    await expect(page).toHaveURL(/office\/created-office$/);
    expect(posts).toHaveLength(1);
    expect(posts[0].data).toMatchObject({ projectId: "project-one", extension });
    expect(posts[0].data.requestId).toMatch(/^[0-9a-f-]{36}$/);
  });
test("unknown create outcome disables repeated creation until the list is refreshed", async ({
  page,
}) => {
  const posts = await setup(page, { offline: true });
  await page.goto(site + "/projects/project-one/content");
  await page.getByRole("button", { name: "新建 文档", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "创建结果暂未确认" })).toBeVisible();
  await expect(page.getByRole("button", { name: "新建 文档", exact: true })).toBeDisabled();
  expect(posts).toHaveLength(1);
  await expect(page.getByRole("button", { name: "新建", exact: true })).toBeDisabled();
  await expect(page.getByRole("button", { name: "上传文件", exact: true })).toBeDisabled();
  await page.getByRole("button", { name: "重新加载", exact: true }).click();
  await expect(page.getByRole("button", { name: "新建 文档", exact: true })).toBeEnabled();
});
test("permission rejection stays on the list and shows the server error without opening an editor", async ({
  page,
}) => {
  const posts = await setup(page, { failure: true });
  await page.goto(site + "/projects/project-one/content");
  await page.getByRole("button", { name: "新建 文档", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "READ_ONLY" })).toBeVisible();
  await expect(page).toHaveURL(/project-one\/content$/);
  expect(posts).toHaveLength(1);
  await expect(page.getByRole("button", { name: "新建 文档", exact: true })).toBeEnabled();
});
