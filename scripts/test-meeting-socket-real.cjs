// Real local JWT/DB/Socket.IO acceptance. No vendor media or speech requests.
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  { randomUUID } = require("node:crypto");
assert.equal(process.env.RTC_VOICE_REAL_TEST, "1");
const c = JSON.parse(fs.readFileSync(process.env.COLLAB_BROWSER_CONFIG)),
  base = c.NEXT_PUBLIC_API_URL;
assert.equal(new URL(base).port, "14431");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const { io } = require(path.resolve("apps/web/node_modules/socket.io-client"));
const sockets = [];
let id, owner;
async function req(route, token, method = "GET", body) {
  return fetch(base + route, {
    method,
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: "Bearer " + token,
      "x-organization-id": c.TEST_ORG,
      "Content-Type": "application/json",
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}
async function run() {
  const tokens = [];
  for (const email of ["owner@acme.dev", "member@acme.dev", "owner@globex.dev"]) {
    const r = await fetch(base + "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Passw0rd!" }),
    });
    assert.equal(r.status, 201);
    tokens.push((await r.json()).accessToken);
  }
  owner = tokens[0];
  const created = await req("/meetings", owner, "POST", {
    requestId: randomUUID(),
    projectId: c.TEST_PROJECT,
    title: "R3 socket " + Date.now(),
  });
  assert.equal(created.status, 201);
  id = (await created.json()).id;
  for (const token of tokens) {
    const socket = io(new URL(base).origin, {
      auth: { token },
      transports: ["websocket"],
      autoConnect: false,
      reconnection: false,
      timeout: 10000,
    });
    sockets.push(socket);
    await new Promise((resolve, reject) => {
      socket.once("connect", resolve);
      socket.once("connect_error", reject);
      socket.connect();
    });
  }
  const open = (socket) =>
    new Promise((resolve, reject) =>
      socket
        .timeout(10000)
        .emit(
          "project:open",
          { organizationId: c.TEST_ORG, projectId: c.TEST_PROJECT },
          (error, reply) => (error ? reject(error) : resolve(reply)),
        ),
    );
  assert.equal((await open(sockets[0])).ok, true);
  assert.equal((await open(sockets[1])).ok, true);
  assert.equal((await open(sockets[2])).ok, false);
  let leaked = 0;
  sockets[2].on("meeting:changed", () => leaked++);
  const hint = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error("Meeting push timed out")), 10000);
    sockets[1].once("meeting:changed", (value) => {
      clearTimeout(timer);
      resolve(value);
    });
  });
  const text = "Synthetic committed socket message " + randomUUID(),
    sent = await req("/meetings/" + id + "/messages", owner, "POST", {
      requestId: randomUUID(),
      text,
    });
  assert.equal(sent.status, 201);
  const payload = await hint;
  assert.deepEqual(payload, {
    organizationId: c.TEST_ORG,
    projectId: c.TEST_PROJECT,
    meetingId: id,
  });
  assert.ok(!JSON.stringify(payload).includes(text));
  const history = await req("/meetings/" + id + "/messages", tokens[1]);
  assert.equal(history.status, 200);
  assert.ok((await history.json()).some((m) => m.body === text));
  await new Promise((r) => setTimeout(r, 500));
  assert.equal(leaked, 0);
  const result = {
    scope: "REAL_LOCAL_JWT_DATABASE_SOCKET_IO; no polling or route mocks, no vendor calls",
    checks: [
      "owner/member project rooms authorized",
      "foreign project join refused",
      "member received commit hint without message body",
      "hint corresponds to durable message",
      "foreign socket received no hint",
    ],
  };
  fs.writeFileSync(".test-runs/rtc-r3/socket-result.json", JSON.stringify(result, null, 2));
  console.log("PASS real meeting commit push, persistent history and foreign socket isolation");
}
run()
  .catch((e) => {
    console.error(e.name + ": " + e.message);
    process.exitCode = 1;
  })
  .finally(async () => {
    for (const socket of sockets) socket.disconnect();
    if (id && owner) {
      const end = await req("/meetings/" + id + "/end", owner, "POST", {});
      if (end.status !== 201 || (await end.json()).status !== "ENDED") {
        console.error("Synthetic meeting cleanup not confirmed");
        process.exitCode = 1;
      }
    }
  });
