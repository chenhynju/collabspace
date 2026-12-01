/**
 * 回归测试：401 拦截器不得吞掉公开认证端点的失败反馈。
 * 缺陷背景：登录请求自身 401（密码错误）时，拦截器整页跳转 /login，
 * 把页面刚渲染的错误提示随重载销毁。修复后仅对已认证请求的 401 跳转。
 * 运行：node --test tests/api-401-interceptor.test.cjs（在 apps/web 下）
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function fixture() {
  let responseHandler;
  const store = new Map([
    ["access_token", "tok"],
    ["current_org_id", "org1"],
  ]);
  const localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  const location = { href: "https://collabspace.purelamp.uk/login" };
  const events = [];
  const fakeAxios = {
    create: () => ({
      interceptors: {
        request: { use() {} },
        response: { use: (_ok, fail) => (responseHandler = fail) },
      },
    }),
  };
  fakeAxios.default = fakeAxios; // 兼容 TS 转译后的 axios_1.default 访问
  const exports = {};
  const source = fs.readFileSync(path.join(__dirname, "..", "src/lib/api.ts"), "utf8");
  const compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  vm.runInNewContext(compiled, {
    exports,
    localStorage,
    window: { dispatchEvent: (e) => events.push(e.type), location },
    Event: class Event {
      constructor(type) {
        this.type = type;
      }
    },
    Date,
    Promise,
    process: { env: {} },
    require: (id) =>
      id === "axios"
        ? fakeAxios
        : id === "./document-provider"
          ? { clearDocumentCaches: async () => {} }
          : require(id),
  });
  return { exports, responseHandler, store, location, events };
}

const err401 = (url) => ({ response: { status: 401 }, config: { url } });

test("isPublicAuthRequest: 覆盖全部公开认证端点，业务接口不误判", () => {
  const { isPublicAuthRequest } = fixture().exports;
  for (const p of [
    "/auth/login",
    "/auth/register",
    "/auth/forgot-password",
    "/auth/reset-password",
    "/auth/verify-email",
    "/auth/resend-verification",
    "/auth/oauth/providers",
    "/auth/oauth/google/url",
    "/auth/oauth/exchange",
    "https://collabspace-api.purelamp.uk/api/v1/auth/login",
  ])
    assert.equal(isPublicAuthRequest(p), true, p);
  for (const p of ["/documents", "/auth/profile", "/auth/change-password", undefined, ""])
    assert.equal(isPublicAuthRequest(p), false, String(p));
});

test("登录请求自身 401：不跳转、不清会话，错误原样抛回页面", async () => {
  const f = fixture();
  await assert.rejects(f.responseHandler(err401("/auth/login")), { response: { status: 401 } });
  assert.equal(f.location.href, "https://collabspace.purelamp.uk/login");
  assert.equal(f.store.get("access_token"), "tok");
  assert.equal(f.store.get("current_org_id"), "org1");
  assert.deepEqual(f.events, []);
});

test("忘记密码/重置密码/OAuth 交换 401：同样不触发强制登出", async () => {
  const f = fixture();
  for (const url of ["/auth/forgot-password", "/auth/reset-password", "/auth/oauth/exchange"]) {
    await assert.rejects(f.responseHandler(err401(url)));
  }
  assert.equal(f.store.get("access_token"), "tok");
  assert.equal(f.events.length, 0);
});

test("已认证业务请求 401：清会话、广播登出事件并跳转登录页", async () => {
  const f = fixture();
  await assert.rejects(f.responseHandler(err401("/documents")));
  await new Promise((r) => setImmediate(r));
  assert.equal(f.location.href, "/login");
  assert.equal(f.store.has("access_token"), false);
  assert.equal(f.store.has("current_org_id"), false);
  assert.deepEqual(f.events, ["collabspace:logout"]);
});

test("非 401 错误不触发登出跳转", async () => {
  const f = fixture();
  await assert.rejects(f.responseHandler({ response: { status: 500 }, config: { url: "/documents" } }));
  await assert.rejects(f.responseHandler({ response: { status: 400 }, config: { url: "/auth/register" } }));
  assert.equal(f.location.href, "https://collabspace.purelamp.uk/login");
  assert.equal(f.store.get("access_token"), "tok");
});
