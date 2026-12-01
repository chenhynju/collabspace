const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm"),
  ts = require("typescript");
const source = fs.readFileSync(
    require("node:path").join(__dirname, "../src/lib/invitation-return.ts"),
    "utf8",
  ),
  output = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText,
  ctx = { exports: {}, URLSearchParams };
vm.runInNewContext(output, ctx);
const { invitationReturn } = ctx.exports;
test("login returns only to local invitation routes and rejects external/control-character redirects", () => {
  assert.equal(
    invitationReturn("?next=" + encodeURIComponent("/invite/accept?token=synthetic")),
    "/invite/accept?token=synthetic",
  );
  assert.equal(
    invitationReturn("?next=" + encodeURIComponent("/invite/accept?id=synthetic")),
    "/invite/accept?id=synthetic",
  );
  for (const next of [
    "https://evil.invalid",
    "//evil.invalid",
    "/dashboard",
    "/invite/accept?x=\nhttps://evil.invalid",
    "/invite/accept?x=\\evil.invalid",
  ])
    assert.equal(invitationReturn("?next=" + encodeURIComponent(next)), "/dashboard");
  assert.equal(invitationReturn(""), "/dashboard");
});
