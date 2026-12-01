const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  { randomUUID, createHash } = require("node:crypto");
const { credentialVersion, credentialMatches } = require("../dist/modules/auth/credential-version"),
  { ChangePasswordDto } = require("../dist/modules/auth/dto/change-password.dto"),
  { validate } = require("class-validator");
test("credential stamps are opaque, reject legacy/malformed and change with the password hash", () => {
  const s = credentialVersion("synthetic-hash", "synthetic-secret");
  assert.equal(credentialMatches(s, "synthetic-hash", "synthetic-secret"), true);
  assert.equal(credentialMatches(s, "other-hash", "synthetic-secret"), false);
  assert.equal(credentialMatches(undefined, "synthetic-hash", "synthetic-secret"), false);
  assert.equal(credentialMatches("密".repeat(43), "synthetic-hash", "synthetic-secret"), false);
  assert.ok(!s.includes("synthetic-hash"));
});
test("change-password DTO rejects weak input and client-selected target identity", async () => {
  const dto = Object.assign(new ChangePasswordDto(), {
    currentPassword: "old",
    newPassword: "short",
    confirmPassword: "short",
    userId: "other",
  });
  const errors = await validate(dto, { whitelist: true, forbidNonWhitelisted: true });
  assert.ok(errors.some((e) => e.property === "newPassword"));
  assert.ok(errors.some((e) => e.property === "userId"));
});
test(
  "real nonprivileged PG: change password CAS, stale JWT/WS/ticket, reset invalidation, tenant audit and Office lease expiry",
  { skip: !process.env.PASSWORD_TEST_DATABASE_URL },
  async () => {
    process.env.DATABASE_URL = process.env.PASSWORD_TEST_DATABASE_URL;
    const { PrismaService } = require("../dist/prisma/prisma.service"),
      { AuthService } = require("../dist/modules/auth/auth.service"),
      { JwtStrategy } = require("../dist/modules/auth/strategies/jwt.strategy"),
      { AuditService } = require("../dist/modules/audit/audit.service"),
      { ConfigService } = require("@nestjs/config"),
      { JwtService } = require("@nestjs/jwt"),
      bcrypt = require("bcryptjs"),
      { Store } = require("../../../packages/collab-store");
    const prisma = new PrismaService(),
      store = new Store(process.env.PASSWORD_TEST_DATABASE_URL),
      config = new ConfigService({
        JWT_SECRET: "password-test-synthetic",
        JWT_ACCESS_EXPIRES_IN: "1h",
      }),
      audit = new AuditService(prisma),
      jwt = new JwtService({ secret: "password-test-synthetic" }),
      auth = new AuthService(prisma, jwt, config, {}, {}, audit, {}),
      strategy = new JwtStrategy(config, prisma);
    const org = process.env.TEST_ORG,
      project = process.env.TEST_PROJECT,
      id = "pw-" + randomUUID(),
      email = id + "@example.test",
      old = "Synthetic-Old-123!",
      next = "Synthetic-New-456!",
      meta = { traceId: randomUUID(), ip: "127.0.0.1" };
    let doc, app, ws;
    try {
      await prisma.user.create({
        data: {
          id,
          email,
          name: "Password acceptance",
          passwordHash: await bcrypt.hash(old, 12),
          emailVerifiedAt: new Date(),
        },
      });
      await prisma.withOrg(org, (tx) =>
        tx.membership.create({ data: { organizationId: org, userId: id, status: "ACTIVE" } }),
      );
      const ctx = { org, user: id };
      doc = await store.create(ctx, project, { title: "Password acceptance", kind: "MARKDOWN" });
      const { once } = require("node:events"),
        WebSocket = require("../../../apps/collab/node_modules/ws"),
        Y = require("../../../packages/collab-store/node_modules/yjs"),
        { start } = require("../../../apps/collab/src/server.cjs");
      app = start({
        store: new Store(process.env.PASSWORD_TEST_DATABASE_URL),
        port: 0,
        origins: ["http://localhost:3010"],
      });
      await once(app.server, "listening");
      const stale = await store.ticket(ctx, doc.id),
        active = await store.ticket(ctx, doc.id),
        info = await store.consume(ctx, doc.id, active.ticket),
        connected = { ...ctx, credentialState: info.credentialState };
      await store.sync(connected, doc.id, Buffer.from([0]).toString("base64"));
      const network = await store.ticket(ctx, doc.id);
      ws = new WebSocket("ws://127.0.0.1:" + app.server.address().port + "/collab", {
        origin: "http://localhost:3010",
      });
      const messages = [];
      ws.on("message", (r) => messages.push(JSON.parse(r)));
      await once(ws, "open");
      const authenticated = once(ws, "message");
      ws.send(
        JSON.stringify({
          v: 1,
          type: "auth",
          docSchema: 3,
          org,
          user: id,
          docId: doc.id,
          ticket: network.ticket,
        }),
      );
      await authenticated;
      const closed = once(ws, "close");
      await prisma.withUser(id, (tx) =>
        tx.passwordResetToken.create({
          data: {
            userId: id,
            tokenHash: createHash("sha256").update(randomUUID()).digest("hex"),
            expiresAt: new Date(Date.now() + 60000),
          },
        }),
      );
      const office = await store.tx(ctx, async (c) => {
        const d = await store.insert(c, ctx, project, "Lease.docx", undefined, "OFFICE"),
          generation = randomUUID();
        await c.query(
          "INSERT INTO collab_office(organization_id,document_id,file_id,extension,generation,phase) VALUES($1,$2,$3,'docx',$4,'OPEN')",
          [org, d.id, randomUUID(), generation],
        );
        await c.query(
          "INSERT INTO collab_office_lease(organization_id,document_id,user_id,generation,role,expires_at,id) VALUES($1,$2,$3,$4,'OWNER',now()+interval '60 seconds',$5)",
          [org, d.id, id, generation, randomUUID()],
        );
        return d.id;
      });
      const login = await auth.login({ email, password: old }, meta),
        claims = jwt.decode(login.accessToken);
      await strategy.validate(claims);
      await assert.rejects(
        auth.changePassword(
          id,
          { currentPassword: "incorrect", newPassword: next, confirmPassword: next },
          meta,
        ),
        (e) => e.getResponse().code === "CURRENT_PASSWORD_INVALID",
      );
      await assert.rejects(
        auth.changePassword(
          id,
          { currentPassword: old, newPassword: next, confirmPassword: "different" },
          meta,
        ),
        (e) => e.getResponse().code === "PASSWORD_MISMATCH",
      );
      assert.deepEqual(
        await auth.changePassword(
          id,
          { currentPassword: old, newPassword: next, confirmPassword: next },
          meta,
        ),
        { ok: true, reauthenticate: true },
      );
      const dirty = new Y.Doc();
      dirty.getText("markdown").insert(0, "STALE MUST NOT COMMIT");
      if (ws.readyState === WebSocket.OPEN)
        ws.send(
          JSON.stringify({
            v: 1,
            type: "update",
            updateId: randomUUID(),
            update: Buffer.from(Y.encodeStateAsUpdate(dirty)).toString("base64"),
          }),
        );
      await Promise.race([
        closed,
        new Promise((_, reject) => {
          const timer = setTimeout(() => reject(Error("Stale WS not closed")), 15000);
          timer.unref();
        }),
      ]);
      dirty.destroy();
      assert.ok(!messages.some((m) => m.type === "ack"));
      assert.equal(Number((await store.detail(ctx, doc.id)).seq), 0);
      await assert.rejects(strategy.validate(claims), (e) => e.getStatus() === 401);
      await assert.rejects(
        auth.login({ email, password: old }, meta),
        (e) => e.getStatus() === 401,
      );
      await strategy.validate(
        jwt.decode((await auth.login({ email, password: next }, meta)).accessToken),
      );
      await assert.rejects(store.sync(connected, doc.id, Buffer.from([0]).toString("base64")), {
        code: "SESSION_EXPIRED",
      });
      await assert.rejects(store.consume(ctx, doc.id, stale.ticket), { code: "INVALID_TICKET" });
      const expired = await store.tx(ctx, (c) =>
        c.query(
          "SELECT expires_at<now() AS expired FROM collab_office_lease WHERE organization_id=$1 AND document_id=$2 AND user_id=$3",
          [org, office, id],
        ),
      );
      assert.equal(expired.rows[0].expired, true);
      assert.equal(
        await prisma.withUser(id, (tx) =>
          tx.passwordResetToken.count({ where: { userId: id, consumedAt: null } }),
        ),
        0,
      );
      const logs = await prisma.withOrg(org, (tx) =>
        tx.operLog.findMany({ where: { actorId: id, action: "auth:change-password" } }),
      );
      assert.equal(logs.length, 1);
      assert.equal(logs[0].traceId, meta.traceId);
      assert.ok(!JSON.stringify(logs).includes(next));
      const outcomes = await Promise.allSettled(
        ["Concurrent-A-123!", "Concurrent-B-456!"].map((p) =>
          auth.changePassword(
            id,
            { currentPassword: next, newPassword: p, confirmPassword: p },
            meta,
          ),
        ),
      );
      assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
      const user = await prisma.user.findUnique({ where: { id } });
      assert.equal(user.isPlatformAdmin, false);
      for (let n = 0; n < 4; n++)
        await assert.rejects(
          auth.changePassword(
            id,
            { currentPassword: "bad", newPassword: next, confirmPassword: next },
            meta,
          ),
          (e) => e.getResponse().code === "CURRENT_PASSWORD_INVALID",
        );
      await assert.rejects(
        auth.changePassword(
          id,
          { currentPassword: "bad", newPassword: next, confirmPassword: next },
          meta,
        ),
        (e) => e.getStatus() === 429,
      );
      await assert.rejects(
        auth.changePassword(
          id,
          {
            currentPassword: "bad",
            newPassword: "密".repeat(25),
            confirmPassword: "密".repeat(25),
          },
          meta,
        ),
        (e) => e.getResponse().code === "PASSWORD_TOO_LONG",
      );
    } finally {
      if (ws) ws.terminate();
      if (app) await app.close();
      await store.tx({ org, user: id }, async (c) => {
        await c.query("DELETE FROM collab_document WHERE organization_id=$1 AND created_by=$2", [
          org,
          id,
        ]);
        await c.query("DELETE FROM sys_oper_log WHERE organization_id=$1 AND actor_id=$2", [
          org,
          id,
        ]);
        await c.query("DELETE FROM org_membership WHERE organization_id=$1 AND user_id=$2", [
          org,
          id,
        ]);
      });
      await prisma.withUser(id, (tx) =>
        tx.passwordResetToken.deleteMany({ where: { userId: id } }),
      );
      await prisma.loginLog.deleteMany({ where: { userId: id } });
      await prisma.user.deleteMany({ where: { id } });
      await store.close();
      await prisma.$disconnect();
    }
  },
);
