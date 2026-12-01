const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  { randomUUID } = require("node:crypto");
const path = require("node:path"),
  fs = require("node:fs"),
  http = require("node:http");
const { OfficeStore, verify } = require("../office.cjs");
const { convertPdf } = require("../office-pdf.cjs");
const { zipSync, unzipSync } = require("fflate");
const { listParagraphs, replaceParagraph, textHash } = require("../office-agent-docx.cjs");
const mainPart = "word/document.xml";
function sampleDocx() {
  const files = unzipSync(fs.readFileSync(path.join(__dirname, "../templates/blank.docx")));
  files[mainPart] = Buffer.from(
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>' +
      '<w:p><w:pPr><w:keepNext/></w:pPr><w:r><w:rPr><w:b/></w:rPr><w:t>Old &amp; bold</w:t></w:r></w:p>' +
      '<w:p><w:r><w:rPr><w:i/></w:rPr><w:t>Two</w:t></w:r><w:r><w:rPr><w:b/></w:rPr><w:t xml:space="preserve"> runs</w:t></w:r></w:p>' +
      '<w:p><w:r><w:t>Keep unchanged</w:t></w:r></w:p></w:body></w:document>',
  );
  return Buffer.from(zipSync(files));
}
test("DOCX proposal replaces only the approved plain paragraph, preserves styles and rejects stale targets", () => {
  const input = sampleDocx();
  assert.deepEqual(listParagraphs(input), [
    { index: 0, text: "Old & bold" },
    { index: 1, text: "Two runs" },
    { index: 2, text: "Keep unchanged" },
  ]);
  const output = replaceParagraph(input, 0, textHash("Old & bold"), " 新的 <内容> & 样式 ");
  const before = unzipSync(input);
  const after = unzipSync(output);
  for (const name of Object.keys(before)) if (name !== mainPart) assert.deepEqual(after[name], before[name]);
  const xml = Buffer.from(after[mainPart]).toString("utf8");
  assert.match(xml, /<w:keepNext\/>/);
  assert.match(xml, /<w:b\/>/);
  assert.match(xml, /xml:space="preserve"/);
  assert.deepEqual(listParagraphs(output), [
    { index: 0, text: " 新的 <内容> & 样式 " },
    { index: 1, text: "Two runs" },
    { index: 2, text: "Keep unchanged" },
  ]);
  assert.throws(() => replaceParagraph(input, 0, textHash("wrong"), "Valid"), {
    code: "OFFICE_AGENT_TARGET_CHANGED",
  });
  const multi = replaceParagraph(input, 1, textHash("Two runs"), "Three runs");
  assert.match(Buffer.from(unzipSync(multi)[mainPart]).toString(), /<w:i\/><\/w:rPr><w:t>Three<\/w:t>/);
  assert.match(Buffer.from(unzipSync(multi)[mainPart]).toString(), /<w:b\/><\/w:rPr><w:t xml:space="preserve"> runs<\/w:t>/);
  assert.throws(() => replaceParagraph(input, 0, textHash("Old & bold"), "invalid\nline"), {
    code: "OFFICE_AGENT_REPLACEMENT",
  });
  const unsafe = unzipSync(input);
  unsafe[mainPart] = Buffer.concat([Buffer.from('<!DOCTYPE w:document>'), unsafe[mainPart]]);
  assert.throws(() => listParagraphs(Buffer.from(zipSync(unsafe))), { code: "OFFICE_AGENT_XML" });
});
test("PDF supplier contract rejects JSON errors and never follows a redirect", async () => {
  const original = global.fetch;
  let options;
  try {
    global.fetch = async (url, o) => {
      assert.equal(new URL(url).pathname, "/converter/from-file");
      options = o;
      const params = JSON.parse(o.body.get("token"));
      assert.equal(params.operation, "converter");
      assert.equal(params.outputtype, "pdf");
      assert.equal(params.url, undefined);
      return new Response('{"error":-7}');
    };
    await assert.rejects(
      convertPdf({
        bytes: Buffer.from("fixture"),
        extension: "docx",
        title: "Synthetic.docx",
        versionId: "v",
        org: "o",
        id: "d",
        internalUrl: "http://localhost:3390",
        signToken: JSON.stringify,
      }),
      { code: "OFFICE_EXPORT_INVALID" },
    );
    assert.equal(options.redirect, "error");
  } finally {
    global.fetch = original;
  }
});
test(
  "real nonprivileged PostgreSQL: three formats rename/copy/export, replay, isolation and revocation",
  { skip: !process.env.OFFICE_PRODUCT_CONFIG },
  async () => {
    const config = JSON.parse(
        fs.readFileSync(path.resolve(process.env.OFFICE_PRODUCT_CONFIG), "utf8"),
      ),
      url = new URL(config.COLLAB_TEST_DATABASE_URL || config.DATABASE_URL);
    assert.ok(["localhost", "127.0.0.1"].includes(url.hostname));
    assert.equal(url.port, "5571");
    const root = fs.mkdtempSync(path.resolve(".test-runs") + path.sep + "office-product-"),
      ctx = { org: config.TEST_ORG, user: config.TEST_OWNER },
      peer = { org: ctx.org, user: config.TEST_MEMBER };
    let count = 0,
      delay;
    const server = http.createServer(async (req, res) => {
      try {
        assert.equal(req.url, "/converter/from-file");
        const chunks = [];
        for await (const chunk of req) chunks.push(chunk);
        const form = await new Request("http://localhost/converter/from-file", {
          method: "POST",
          headers: req.headers,
          body: Buffer.concat(chunks),
        }).formData();
        const params = verify(form.get("token"), "synthetic");
        assert.equal(params.operation, "converter");
        assert.equal(params.url, undefined);
        assert.ok(["docx", "xlsx", "pptx"].includes(params.filetype));
        assert.ok(form.get("file").size > 100);
        count++;
        if (delay) await delay();
        res.setHeader("Content-Type", "application/pdf");
        res.end("%PDF-1.4\nSynthetic supplier stub only\n%%EOF");
      } catch {
        res.statusCode = 500;
        res.end("stub failed");
      }
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const internal = "http://127.0.0.1:" + server.address().port;
    const store = new OfficeStore(url.href, {
      OFFICE_PUBLIC_URL: internal,
      OFFICE_INTERNAL_URL: internal,
      OFFICE_JWT_SECRET: "synthetic",
      OFFICE_CAPABILITY_SECRET: "synthetic",
      UPLOAD_ROOT: root,
    });
    try {
      await store.assertOfficeRuntime();
      const Y = require("yjs");
      const board = await store.create(ctx, config.TEST_PROJECT, { title: "Agent board", kind: "BOARD" });
      const shapeId = randomUUID(), ydoc = new Y.Doc();
      const geometry = { x: 10, y: 20, w: 180, h: 120 };
      ydoc.getMap("shapes").set(shapeId, new Y.Map(Object.entries({
        type: "note", geometry, text: "Source for planning", fill: "#fef3c7", order: 1,
      })));
      await store.update(ctx, board.id, {
        updateId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(ydoc)).toString("base64"),
      });
      ydoc.destroy();
      assert.deepEqual((await store.boardAgentScope(ctx, board.id, [shapeId])).shapes, [
        { ref: "s1", type: "note", text: "Source for planning", geometry },
      ]);
      await store.grant(ctx, board.id, { userId: peer.user, role: "VIEWER" });
      await assert.rejects(store.boardAgentScope(peer, board.id, [shapeId]), { code: "READ_ONLY" });
      await assert.rejects(store.boardAgentScope(ctx, board.id, [randomUUID()]), { code: "BOARD_TARGET_CHANGED" });
      const original = sampleDocx(), fileId = randomUUID();
      fs.writeFileSync(path.join(root, fileId), original);
      await store.tx(ctx, (c) =>
        c.query(
          "INSERT INTO prj_file(id,organization_id,project_id,name,object_key,size,mime_type,version,uploaded_by,created_at) VALUES($1,$2,$3,$4,$5,$6,'application/octet-stream',1,$7,now())",
          [fileId, ctx.org, config.TEST_PROJECT, "proposal.docx", fileId, original.length, ctx.user],
        ),
      );
      const source = await store.importFile(ctx, fileId);
      const versionId = (await store.heartbeat(ctx, source.id)).versions[0].id;
      const { paragraphs } = await store.agentParagraphs(ctx, source.id, versionId);
      const replacement = "Approved paragraph";
      const proposal = store.agentProposal(ctx, source.id, versionId, paragraphs[0], replacement);
      const collaboratorEdit = replaceParagraph(
        original,
        0,
        textHash(paragraphs[0].text),
        "A newer saved paragraph",
      );
      await store.tx(ctx, async (c) => {
        const head = await store.head(c, ctx, source.id);
        await c.query("INSERT INTO collab_office_version VALUES($1,$2,$3,2,$4,$5,$6,now())", [
          ctx.org, source.id, randomUUID(), head.generation, "fixture-peer-save", collaboratorEdit,
        ]);
        await c.query(
          "UPDATE collab_office SET revision=2 WHERE organization_id=$1 AND document_id=$2",
          [ctx.org, source.id],
        );
      });
      await store.grant(ctx, source.id, { userId: peer.user, role: "VIEWER" });
      await assert.rejects(store.agentParagraphs(peer, source.id, versionId), { code: "READ_ONLY" });
      await assert.rejects(store.agentCopy(peer, source.id, proposal, replacement), { code: "OFFICE_AGENT_PROPOSAL" });
      await assert.rejects(store.agentCopy(ctx, source.id, proposal, "Tampered"), { code: "OFFICE_AGENT_PROPOSAL" });
      const [created, replay] = await Promise.all([
        store.agentCopy(ctx, source.id, proposal, replacement),
        store.agentCopy(ctx, source.id, proposal, replacement),
      ]);
      assert.equal(created.id, replay.id);
      assert.deepEqual((await store.bytes(ctx, source.id, versionId)).bytes, original);
      assert.deepEqual((await store.bytes(ctx, source.id)).bytes, collaboratorEdit);
      assert.equal(listParagraphs((await store.bytes(ctx, created.id)).bytes)[0].text, replacement);
      await assert.rejects(store.agentCopy(ctx, source.id, proposal, replacement, true), {
        code: "OFFICE_AGENT_VERSION_CHANGED",
      });
      const newest = (await store.heartbeat(ctx, source.id)).versions.find((v) => v.revision === 2);
      const latestText = (await store.agentParagraphs(ctx, source.id, newest.id)).paragraphs[0];
      const writeback = store.agentProposal(ctx, source.id, newest.id, latestText, replacement);
      const setPhase = (phase) => store.tx(ctx, (c) =>
        c.query("UPDATE collab_office SET phase=$3 WHERE organization_id=$1 AND document_id=$2", [ctx.org, source.id, phase]));
      await setPhase("OPEN");
      await assert.rejects(store.agentCopy(ctx, source.id, writeback, replacement, true), {
        code: "OFFICE_AGENT_EDITOR_ACTIVE",
      });
      await setPhase("CLOSED");
      const writes = await Promise.all([
        store.agentCopy(ctx, source.id, writeback, replacement, true),
        store.agentCopy(ctx, source.id, writeback, replacement, true),
      ]);
      assert.deepEqual(writes[0], writes[1]);
      assert.equal(writes[0].revision, 3);
      assert.equal(listParagraphs((await store.bytes(ctx, source.id)).bytes)[0].text, replacement);
      await assert.rejects(store.detail(peer, created.id), { code: "NOT_FOUND" });
      await store.grant(ctx, source.id, { userId: peer.user, role: "EDITOR" });
      const peerProposal = store.agentProposal(peer, source.id, versionId, paragraphs[0], replacement);
      await store.grant(ctx, source.id, { userId: peer.user, role: "REMOVE" });
      await assert.rejects(store.agentCopy(peer, source.id, peerProposal, replacement), { code: "NOT_FOUND" });
      for (const extension of ["docx", "xlsx", "pptx"]) {
        const d = await store.createBlank(ctx, config.TEST_PROJECT, {
            title: "Product " + randomUUID(),
            extension,
            requestId: randomUUID(),
          }),
          before = await store.heartbeat(ctx, d.id);
        await store.grant(ctx, d.id, { userId: peer.user, role: "VIEWER" });
        await assert.rejects(
          store.renameOffice(peer, d.id, { title: "Denied", expectedTitle: before.title }),
          { code: "READ_ONLY" },
        );
        const rename = { title: "Renamed " + randomUUID(), expectedTitle: before.title };
        const named = await store.renameOffice(ctx, d.id, rename);
        assert.ok(named.title.endsWith("." + extension));
        assert.equal((await store.heartbeat(ctx, d.id)).revision, 1);
        assert.equal(
          (
            await store.tx(ctx, (c) =>
              c.query("SELECT name FROM prj_file WHERE organization_id=$1 AND id=$2", [
                ctx.org,
                d.fileId,
              ]),
            )
          ).rows[0].name,
          named.title,
        );
        await assert.rejects(store.renameOffice(ctx, d.id, rename), {
          code: "OFFICE_NAME_CONFLICT",
        });
        await assert.rejects(store.rename(ctx, d.id, { title: "Bypass", revision: 1 }), {
          code: "OFFICE_METADATA_REQUIRED",
        });
        const versionId = before.versions.find((v) => v.revision === 1).id,
          input = { title: "Copy " + randomUUID(), versionId, requestId: randomUUID() };
        const copies = await Promise.all([
          store.copyOffice(ctx, d.id, input),
          store.copyOffice(ctx, d.id, input),
          store.copyOffice(ctx, d.id, input),
        ]);
        assert.equal(new Set(copies.map((c) => c.id)).size, 1);
        await assert.rejects(store.copyOffice(ctx, d.id, { ...input, title: "Changed intent" }), {
          code: "OFFICE_RESTORE_CONFLICT",
        });
        assert.deepEqual(
          (await store.bytes(ctx, copies[0].id)).bytes,
          (await store.bytes(ctx, d.id)).bytes,
        );
        await assert.rejects(store.detail(peer, copies[0].id), { code: "NOT_FOUND" });
        await assert.rejects(store.copyOffice(peer, d.id, { ...input, requestId: randomUUID() }), {
          code: "READ_ONLY",
        });
        const result = await store.exportPdf(peer, d.id, versionId);
        assert.equal(result.revision, 1);
        assert.equal(result.bytes.subarray(0, 5).toString(), "%PDF-");
        await assert.rejects(store.exportPdf(ctx, d.id, "-".repeat(36)), {
          code: "OFFICE_EXPORT_VERSION",
        });
        await assert.rejects(
          store.exportPdf(
            { org: config.TEST_OTHER_ORG, user: config.TEST_OTHER_USER },
            d.id,
            versionId,
          ),
          { code: "NOT_FOUND" },
        );
        let entered, release;
        const started = new Promise((r) => (entered = r)),
          gate = new Promise((r) => (release = r));
        delay = async () => {
          entered();
          await gate;
        };
        const pending = store.exportPdf(peer, d.id, versionId);
        await started;
        await assert.rejects(store.exportPdf(peer, d.id, versionId), {
          code: "OFFICE_EXPORT_BUSY",
        });
        await store.grant(ctx, d.id, { userId: peer.user, role: "REMOVE" });
        release();
        await assert.rejects(pending, { code: "NOT_FOUND" });
        delay = null;
        assert.equal(store.exportJobs.size, 0);
        assert.equal((await store.heartbeat(ctx, d.id)).revision, 1);
      }
      assert.equal(count, 6);
      assert.throws(() => store.officeTitle("../escape", "docx"), { code: "OFFICE_NAME_INVALID" });
      assert.throws(() => store.officeTitle("change.xlsx", "docx"), {
        code: "OFFICE_NAME_EXTENSION",
      });
    } finally {
      await store.close();
      await new Promise((r) => server.close(r));
      assert.ok(root.startsWith(path.resolve(".test-runs") + path.sep));
      fs.rmSync(root, { recursive: true, force: true });
    }
  },
);
