const { test, expect } = require("@playwright/test");

const site = process.env.OFFICE_AGENT_FIXTURE_URL;
test.skip(!site, "Set OFFICE_AGENT_FIXTURE_URL to the local Next development server");
test.use({
  permissions: ["microphone"],
  launchOptions: { args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"] },
});

test("whiteboard confirms one Yjs update, waits for ACK and can undo the whole proposal", async ({ page }) => {
  const Y = require("../../packages/collab-store/node_modules/yjs");
  const { randomUUID } = require("node:crypto");
  const board = new Y.Doc();
  const id = randomUUID(), shapeId = randomUUID();
  const shape = { type: "rect", text: "Start", geometry: { x: 0, y: 0, w: 100, h: 100 },
    fill: "#ffffff", order: 1 };
  const shapes = board.getMap("shapes");
  shapes.set(shapeId, new Y.Map(Object.entries(shape)));
  let updateCount = 0, ack;
  await page.addInitScript(() => {
    localStorage.setItem("access_token", "synthetic-fixture-token");
    localStorage.setItem("current_org_id", "fixture-org");
  });
  await page.routeWebSocket("**/agent-fixture-ws", (ws) => {
    ws.onMessage((raw) => {
      const m = JSON.parse(raw);
      if (m.type === "auth") ws.send(JSON.stringify({ type: "authenticated", role: "OWNER" }));
      if (m.type === "sync") ws.send(JSON.stringify({
        type: "synced", role: "OWNER", update: Buffer.from(Y.encodeStateAsUpdate(board)).toString("base64"),
      }));
      if (m.type === "update") {
        updateCount++;
        Y.applyUpdate(board, Buffer.from(m.update, "base64"));
        ack = () => ws.send(JSON.stringify({ type: "ack", updateId: m.updateId }));
      }
    });
  });
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname.replace("/api/v1", "");
    let data = [];
    if (path === "/users/me") data = {
      id: "owner", name: "Owner",
      organizations: [{ id: "fixture-org", name: "Fixture", status: "ACTIVE", membershipStatus: "ACTIVE" }],
    };
    if (path === "/organizations/current") data = { perms: ["*"], roleKeys: ["OWNER"] };
    if (path === "/documents/" + id) data = {
      id, title: "Agent board", project_id: "project", role: "OWNER", kind: "BOARD", status: "ACTIVE",
    };
    if (path.endsWith("/session-ticket")) data = { role: "OWNER", ticket: "synthetic",
      wsUrl: site.replace("http:", "ws:") + "/agent-fixture-ws" };
    if (path.endsWith("/agent/plan")) {
      expect(req.postDataJSON().ids).toEqual([shapeId]);
      data = { shapes: [{ ref: "s1", type: shape.type, text: shape.text, geometry: shape.geometry }],
        text: JSON.stringify({ ops: [
          { op: "move", ref: "s1", x: 30, y: 40 },
          { op: "note", ref: "n1", text: "Next", x: 220, y: 40 },
          { op: "connect", from: "s1", to: "n1" },
        ] }) };
    }
    return route.fulfill({ json: data });
  });
  await page.goto(site + "/projects/project/documents/" + id);
  await page.getByRole("button", { name: "自由画布", exact: true }).click();
  await page.getByRole("button", { name: "白板 Agent", exact: true }).click();
  await page.getByLabel("白板修改要求").fill("移动起点，新增下一步并连线");
  await page.getByRole("button", { name: "生成白板预览" }).click();
  const apply = page.getByRole("button", { name: "确认应用到白板" });
  await expect(apply).toBeVisible();
  expect(updateCount).toBe(0);
  await apply.click();
  await expect(page.getByText(/等待服务器确认/)).toBeVisible();
  await expect.poll(() => updateCount).toBe(1);
  expect(shapes.size).toBe(3);
  expect(shapes.get(shapeId).get("geometry").x).toBe(30);
  ack();
  await expect(page.getByText("白板修改已保存到服务器")).toBeVisible();
  await page.getByRole("button", { name: "撤销", exact: true }).click();
  await expect.poll(() => updateCount).toBe(2);
  expect(shapes.size).toBe(1);
  expect(shapes.get(shapeId).get("geometry").x).toBe(0);
  ack();
  board.destroy();
});

test("wider Office workspace and DOCX preview keep the editor mounted and only copy after confirmation", async ({ page }) => {
  const writes = [];
  let phase = "OPEN", speech = 0;
  const versionId = "23cad191-94b5-4b67-8b58-58e16e96f542";
  await page.addInitScript(() => {
    localStorage.setItem("access_token", "synthetic-fixture-token");
    localStorage.setItem("current_org_id", "fixture-org");
    window.editorStarts = 0;
    window.DocsAPI = {
      DocEditor: class {
        constructor(id, options) {
          window.editorStarts++;
          this.target = document.getElementById(id);
          this.target.textContent = "Synthetic editor";
          options.events.onDocumentReady();
        }
        destroyEditor() { this.target.textContent = ""; }
      },
    };
  });
  await page.route("**/api/v1/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname.replace("/api/v1", "");
    let data = [];
    if (path === "/users/me") {
      data = {
        id: "owner",
        name: "Synthetic owner",
        organizations: [{ id: "fixture-org", name: "Fixture", status: "ACTIVE", membershipStatus: "ACTIVE" }],
      };
    } else if (path === "/organizations/current") data = { perms: ["*"], roleKeys: ["OWNER"] };
    else if (path === "/office/file/config") data = { sessionId: "fixture", config: {}, role: "OWNER" };
    else if (path === "/office/file/state") {
      data = { projectId: "project", title: "Source.docx", extension: "docx", role: "OWNER", phase, revision: 1, versions: [{ id: versionId, revision: 1 }], users: [] };
    } else if (path === "/voice/status") data = { configured: true, provider: "azure", cloud: "global" };
    else if (path === "/voice/jobs") {
      speech++;
      expect(req.postData()).toContain('name="projectId"\r\n\r\nproject');
      expect(req.postData()).not.toContain('name="conversationId"');
      data = { id: "fixture-job" };
    } else if (path.startsWith("/voice/jobs/")) {
      data = { status: "SUCCEEDED", text: "Voice input" };
    } else if (path.endsWith("/agent/paragraphs")) {
      expect(new URL(req.url()).searchParams.get("versionId")).toBe(versionId);
      data = { revision: 1, paragraphs: [{ index: 0, text: "Source paragraph" }] };
    } else if (path.endsWith("/agent/propose")) {
      expect(req.postDataJSON()).toEqual({ versionId, paragraph: 0, instruction: "Make the timeline clearer." });
      data = { revision: 1, before: "Source paragraph", after: "Revised paragraph", proposal: "fixture-token" };
    } else if (path.endsWith("/agent/copy")) {
      writes.push(req.postDataJSON());
      data = { id: "new-copy" };
    } else if (path.endsWith("/agent/apply")) {
      expect(phase).toBe("CLOSED");
      expect(req.postDataJSON()).toEqual({ proposal: "fixture-token", after: "Revised paragraph" });
      data = { id: "revision-id", revision: 2 };
    }
    return route.fulfill({ json: data });
  });

  await page.goto(site + "/office/file");
  const editor = page.locator("[data-office-ready=true]");
  await expect(editor).toBeVisible();
  const wide = await editor.boundingBox();
  const navigation = page.getByRole("button", { name: "打开导航", exact: true });
  await navigation.click();
  await expect(page.getByRole("button", { name: "收起导航", exact: true })).toBeVisible();
  const narrower = await editor.boundingBox();
  expect(wide.width - narrower.width).toBeGreaterThan(180);
  await page.getByRole("button", { name: "收起导航", exact: true }).click();
  const toggle = page.getByRole("button", { name: "AI 协作", exact: true });
  await toggle.click();
  const panel = page.getByRole("complementary", { name: "Office AI 协作" });
  await panel.getByRole("button", { name: "语音输入", exact: true }).click();
  await expect(panel.getByRole("meter")).toBeVisible();
  await page.waitForTimeout(800);
  expect(speech).toBe(0);
  await panel.getByRole("button", { name: "确认转写", exact: true }).click();
  await expect(panel.getByLabel("提示词草稿")).toHaveValue("Voice input");
  expect(speech).toBe(1);
  await panel.getByLabel("提示词草稿").fill("Make the timeline clearer.");
  await panel.getByRole("button", { name: "读取已保存段落" }).click();
  await panel.getByRole("radio", { name: "Source paragraph" }).check();
  await panel.getByRole("button", { name: "生成段落修改预览" }).click();
  await expect(panel.getByText("改后　Revised paragraph")).toBeVisible();
  expect(writes).toHaveLength(0);
  await toggle.click();
  await expect(panel).toBeHidden();
  await toggle.click();
  await expect(panel.getByText("改后　Revised paragraph")).toBeVisible();
  await panel.getByRole("button", { name: "确认并另存私有副本" }).click();
  await expect(panel.getByRole("link", { name: "在新标签页打开修改副本" })).toHaveAttribute("href", "/office/new-copy");
  expect(writes).toEqual([{ proposal: "fixture-token", after: "Revised paragraph" }]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(editor).toBeVisible();
  expect((await editor.boundingBox()).width).toBeGreaterThan(350);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  expect(await page.evaluate(() => window.editorStarts)).toBe(1);
  const apply = panel.getByRole("button", { name: "确认写回原文件" });
  await expect(apply).toBeDisabled();
  await page.getByRole("button", { name: "退出原编辑器，等待最终保存" }).click();
  await expect(apply).toBeDisabled();
  phase = "CLOSED";
  await apply.click();
  await expect(panel.getByText("已写回原文件 · v2")).toBeVisible();
});
