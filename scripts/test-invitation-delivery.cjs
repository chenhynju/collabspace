const fs = require("fs"),
  assert = require("assert/strict"),
  path = require("path"),
  { createRequire } = require("module");
if (!process.env.INVITATION_TEST_CONFIG) throw Error("Explicit isolated configuration required");
const c = JSON.parse(fs.readFileSync(process.env.INVITATION_TEST_CONFIG)),
  actors = JSON.parse(
    fs.readFileSync(process.env.INVITATION_TEST_ACTORS || ".test-runs/invitations/actors.json"),
  );
if (!["localhost", "127.0.0.1"].includes(new URL(c.DATABASE_ADMIN_URL).hostname))
  throw Error("This synthetic delivery test is local only");
Object.assign(process.env, c);
const req = createRequire(path.resolve("apps/api/package.json"));
const { PrismaService } = req("./dist/prisma/prisma.service"),
  { ConfigService } = req("@nestjs/config"),
  { NotificationsService } = req("./dist/modules/notifications/notifications.service"),
  { InvitationsService } = req("./dist/modules/invitations/invitations.service"),
  { AuditService } = req("./dist/modules/audit/audit.service"),
  { Client } = createRequire(path.resolve("packages/collab-store/package.json"))("pg");
(async () => {
  const db = new Client({ connectionString: c.DATABASE_ADMIN_URL }),
    prisma = new PrismaService();
  await db.connect();
  let target,
    attempts = [];
  const mail = {
      isLive: false,
      sendInvitationEmail: async (email, url, org, id) => {
        if (id !== target) return { provider: "console" };
        attempts.push(id);
        if (attempts.length === 1) throw Error("Synthetic provider unavailable");
        return { provider: "resend", id: "synthetic-provider-id" };
      },
    },
    events = [],
    notifications = new NotificationsService(prisma, new ConfigService(c), mail, {
      emitToUser: (...x) => events.push(x),
    }),
    service = new InvitationsService(
      prisma,
      new ConfigService(c),
      new AuditService(prisma),
      notifications,
      mail,
    ),
    s = actors.sender;
  try {
    const role = await prisma.withOrg(s.org, (tx) =>
      tx.role.findFirst({ where: { organizationId: s.org, key: "MEMBER" } }),
    );
    const i = await service.create(
      s.org,
      s,
      { email: "invite-delivery-" + Date.now() + "@example.invalid", roleId: role.id },
      { traceId: "synthetic-delivery-retry" },
    );
    target = i.id;
    await notifications.dispatch();
    let d = (await db.query("SELECT * FROM invitation_delivery WHERE invitation_id=$1", [target]))
      .rows[0];
    assert.equal(d.status, "RETRY");
    assert.equal(d.attempts, 1);
    assert.equal(d.last_error, "DELIVERY_FAILED");
    assert.ok(!d.payload.includes("invite-delivery-"));
    await db.query(
      "UPDATE invitation_delivery SET next_attempt_at=now()-interval '1 minute' WHERE invitation_id=$1",
      [target],
    );
    await notifications.dispatch();
    d = (await db.query("SELECT * FROM invitation_delivery WHERE invitation_id=$1", [target]))
      .rows[0];
    assert.equal(d.status, "SENT");
    assert.equal(d.attempts, 2);
    assert.deepEqual(attempts, [target, target]);
    await notifications.dispatch();
    assert.equal(attempts.length, 2);
    const broken = new InvitationsService(
      prisma,
      new ConfigService(c),
      {
        record: async () => {
          throw Error("Synthetic transaction failure");
        },
      },
      notifications,
      mail,
    );
    const before = (await db.query("SELECT count(*)::int AS n FROM personal_notification")).rows[0]
      .n;
    await assert.rejects(
      broken.create(
        s.org,
        s,
        { email: actors.outsider.email, roleId: role.id },
        { traceId: "synthetic-rollback" },
      ),
      /Synthetic transaction failure/,
    );
    assert.equal(
      (await db.query("SELECT count(*)::int AS n FROM personal_notification")).rows[0].n,
      before,
    );
    assert.equal(events.length, 0);
    console.log(
      "PASSED real-PG encrypted outbox: provider failure RETRY → SENT, stable idempotency ID, no duplicate send; failed transaction creates no notification/event",
    );
  } finally {
    await Promise.allSettled([db.end(), prisma.$disconnect()]);
  }
})().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
