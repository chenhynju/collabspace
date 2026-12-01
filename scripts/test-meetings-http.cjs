// Local-only real HTTP/JWT/org guard acceptance. Never uses third-party credentials.
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  { randomUUID } = require("node:crypto");
const c = JSON.parse(
  fs.readFileSync(
    process.env.MEETINGS_HTTP_CONFIG || ".test-runs/feature-audit-20261029/config.json",
  ),
);
const base = c.NEXT_PUBLIC_API_URL;
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
assert.equal(new URL(base).port, "14431");
const checks = [];
async function req(route, token, org, method = "GET", body) {
  const r = await fetch(base + route, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: {
      "Content-Type": "application/json",
      ...(token ? { Authorization: "Bearer " + token } : {}),
      ...(org ? { "x-organization-id": org } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  let data;
  try {
    data = await r.json();
  } catch {}
  return { status: r.status, data };
}
async function main() {
  const login = async (email) => {
    const r = await req("/auth/login", null, null, "POST", { email, password: "Passw0rd!" });
    assert.equal(r.status, 201);
    return r.data.accessToken;
  };
  const owner = await login("owner@acme.dev"),
    member = await login("member@acme.dev"),
    foreign = await login("owner@globex.dev");
  assert.equal((await req("/meetings", null, c.TEST_ORG)).status, 401);
  assert.equal(
    (await req("/meetings?projectId=" + c.TEST_PROJECT, foreign, c.TEST_ORG)).status,
    403,
  );
  checks.push("JWT and server org guard reject unauthenticated/foreign actor");
  const body = {
    requestId: randomUUID(),
    projectId: c.TEST_PROJECT,
    title: "Self-test meeting " + Date.now(),
  };
  let r = await req("/meetings", owner, c.TEST_ORG, "POST", body);
  assert.equal(r.status, 201);
  const id = r.data.id;
  assert.equal((await req("/meetings", owner, c.TEST_ORG, "POST", body)).data.id, id);
  assert.equal(
    (await req("/meetings", owner, c.TEST_ORG, "POST", { ...body, title: "changed" })).status,
    409,
  );
  assert.equal(
    (await req("/meetings", owner, c.TEST_ORG, "POST", { ...body, requestId: "invalid" })).status,
    400,
  );
  checks.push("create persists, retries deduplicate, conflicts/invalid input refuse");
  assert.equal((await req("/meetings/" + id + "/end", member, c.TEST_ORG, "POST", {})).status, 403);
  assert.equal(
    (await req("/meetings/" + id + "/join", member, c.TEST_ORG, "POST", {})).status,
    503,
  );
  checks.push("nonhost cannot end; absent media cannot falsely join");
  const msg = { requestId: randomUUID(), text: "<script>literal synthetic text</script>" };
  const sent = await req("/meetings/" + id + "/messages", owner, c.TEST_ORG, "POST", msg);
  assert.equal(sent.status, 201);
  assert.equal(
    (await req("/meetings/" + id + "/messages", owner, c.TEST_ORG, "POST", msg)).data.id,
    sent.data.id,
  );
  assert.equal(
    (await req("/meetings/" + id + "/messages", member, c.TEST_ORG)).data.filter(
      (m) => m.id === sent.data.id,
    ).length,
    1,
  );
  assert.equal((await req("/meetings/" + id + "/messages", foreign, c.TEST_ORG)).status, 403);
  checks.push("durable history visible to member; replay writes once; foreign denied");
  assert.equal(
    (await req("/meetings/" + id + "/end", owner, c.TEST_ORG, "POST", {})).data.status,
    "ENDED",
  );
  assert.equal(
    (await req("/meetings/" + id + "/end", owner, c.TEST_ORG, "POST", {})).data.status,
    "ENDED",
  );
  assert.equal(
    (await req("/meetings/" + id + "/join", member, c.TEST_ORG, "POST", {})).status,
    409,
  );
  assert.equal(
    (
      await req("/meetings/" + id + "/messages", owner, c.TEST_ORG, "POST", {
        requestId: randomUUID(),
        text: "after end",
      })
    ).status,
    409,
  );
  assert.equal((await req("/meetings/" + id + "/messages", member, c.TEST_ORG)).data.length, 1);
  checks.push("end repeat safe; ended admission/send refused; history survives");
  fs.writeFileSync(
    ".test-runs/feature-audit/meetings-http.json",
    JSON.stringify(
      {
        kind: "REAL_LOCAL_HTTP_DATABASE",
        checks,
        scope: "No configured media; provider transport is separately verified",
      },
      null,
      2,
    ),
  );
  console.log("PASS: " + checks.join("; "));
}
main().catch((e) => {
  console.error(e.name + ": " + e.message);
  process.exitCode = 1;
});
