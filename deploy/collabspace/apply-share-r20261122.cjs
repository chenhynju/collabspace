/* Applies the additive share/mention schema as the database administrator. */
const fs = require("node:fs");
const { Client } = require("/app/packages/collab-store/node_modules/pg");
(async () => {
  const client = new Client({ connectionString: process.env.DATABASE_ADMIN_URL });
  await client.connect();
  await client.query(fs.readFileSync("/tmp/collab-share.sql", "utf8"));
  await client.end();
  console.log("share schema applied");
})().catch((error) => {
  console.error(String(error.message).replace(/postgres(?:ql)?:\/\/\S+/g, "[redacted]"));
  process.exit(1);
});
