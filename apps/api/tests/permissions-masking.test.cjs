/**
 * 新增测试：权限码匹配与审计脱敏（apps/api/src/common/util）
 * 对应 AGENTS.md 约束：权限边界 + 审计敏感字段脱敏。
 * 运行：node --test tests/permissions-masking.test.cjs（在 apps/api 下）
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTs(rel) {
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  vm.runInNewContext(compiled, { exports, require, module: { exports }, Date, BigInt });
  return exports;
}

const { hasPermission, hasAny } = loadTs("src/common/util/perms.ts");
const { maskSensitive, normalizeForJson, MASKED } = loadTs("src/common/util/mask.ts");

test("hasPermission: 超通配 '*' 命中任意权限码", () => {
  assert.equal(hasPermission(["*"], "project:edit"), true);
  assert.equal(hasPermission(["*"], "billing:manage"), true);
});

test("hasPermission: 精确匹配命中，未授权不命中", () => {
  assert.equal(hasPermission(["doc:read", "doc:edit"], "doc:edit"), true);
  assert.equal(hasPermission(["doc:read"], "doc:edit"), false);
  assert.equal(hasPermission([], "doc:read"), false);
});

test("hasPermission: 模块级通配 'project:*' 只命中同模块前缀", () => {
  assert.equal(hasPermission(["project:*"], "project:edit"), true);
  assert.equal(hasPermission(["project:*"], "project:delete"), true);
  // 前缀必须带冒号边界，不能误伤相似模块名
  assert.equal(hasPermission(["project:*"], "projectx:edit"), false);
  assert.equal(hasPermission(["project:*"], "doc:edit"), false);
  // 通配授予不是模块名本身
  assert.equal(hasPermission(["project:*"], "project"), false);
});

test("hasAny: 任一所需权限命中即放行", () => {
  assert.equal(hasAny(["doc:read"], ["doc:edit", "doc:read"]), true);
  assert.equal(hasAny(["doc:read"], ["doc:edit", "doc:delete"]), false);
  assert.equal(hasAny([], ["*"]), false);
});

test("maskSensitive: 命中敏感键名的值被替换，普通字段保持原样", () => {
  const before = {
    name: "alice",
    password: "p@ss",
    nested: { accessToken: "tok", profile: { clientSecret: "sec" } },
    list: [{ apiKey: "k1" }, { note: "ok" }],
  };
  const out = maskSensitive(before);
  assert.equal(out.name, "alice");
  assert.equal(out.password, MASKED);
  assert.equal(out.nested.accessToken, MASKED);
  assert.equal(out.nested.profile.clientSecret, MASKED);
  assert.equal(out.list[0].apiKey, MASKED);
  assert.equal(out.list[1].note, "ok");
  // 不修改入参
  assert.equal(before.password, "p@ss");
});

test("maskSensitive: 大小写不敏感并覆盖 cookie/authorization 等键", () => {
  const out = maskSensitive({ Authorization: "Bearer x", COOKIE: "c", PasswordHash: "h" });
  assert.equal(out.Authorization, MASKED);
  assert.equal(out.COOKIE, MASKED);
  assert.equal(out.PasswordHash, MASKED);
});

test("maskSensitive: Date 实例不被当作普通对象展开", () => {
  const d = new Date("2026-11-22T00:00:00Z");
  const out = maskSensitive({ at: d, token: "t" });
  assert.equal(out.at, d);
  assert.equal(out.token, MASKED);
});

test("normalizeForJson: BigInt 转字符串，数组与嵌套对象递归处理，Date 保留", () => {
  const d = new Date("2026-11-22T00:00:00Z");
  const out = normalizeForJson({ id: 9007199254740993n, items: [1n, { total: 2n }], at: d });
  assert.equal(out.id, "9007199254740993");
  assert.equal(out.items[0], "1");
  assert.equal(out.items[1].total, "2");
  assert.equal(out.at, d);
  // 序列化不再抛错
  assert.doesNotThrow(() => JSON.stringify(out));
});
