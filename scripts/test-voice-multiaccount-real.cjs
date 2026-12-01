// Explicit opt-in, isolated local application; two bounded paid synthetic requests, no retry.
const fs = require("node:fs"),
  assert = require("node:assert/strict"),
  { randomUUID } = require("node:crypto");
assert.equal(process.env.RTC_VOICE_REAL_TEST, "1");
const c = JSON.parse(fs.readFileSync(process.env.COLLAB_BROWSER_CONFIG));
const base = c.NEXT_PUBLIC_API_URL;
assert.equal(new URL(base).port, "14431");
assert.ok(["localhost", "127.0.0.1"].includes(new URL(base).hostname));
const checks = [];
async function run() {
  const tokens = [];
  for (const email of ["owner@acme.dev", "member@acme.dev"]) {
    const r = await fetch(base + "/auth/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password: "Passw0rd!" }),
    });
    assert.equal(r.status, 201);
    tokens.push((await r.json()).accessToken);
  }
  const h = (t) => ({ Authorization: "Bearer " + t, "x-organization-id": c.TEST_ORG });
  for (let n = 0; n < 2; n++) {
    const id = randomUUID(),
      form = new FormData();
    form.set("requestId", id);
    form.set("projectId", c.TEST_PROJECT);
    form.set("locale", "en-US");
    form.set("kind", n ? "STT" : "TTS");
    if (n)
      form.set(
        "file",
        new Blob([fs.readFileSync(".test-runs/speech-live/en-US.wav")], { type: "audio/wav" }),
        "synthetic.wav",
      );
    else form.set("text", "Hello. We can work together today.");
    const post = await fetch(base + "/voice/jobs", {
      method: "POST",
      headers: h(tokens[n]),
      body: form,
    });
    assert.equal(post.status, 201);
    let job = await post.json();
    for (let k = 0; k < 100 && ["QUEUED", "RUNNING"].includes(job.status); k++) {
      await new Promise((r) => setTimeout(r, 1000));
      const r = await fetch(base + "/voice/jobs/" + id, { headers: h(tokens[n]) });
      assert.equal(r.status, 200);
      job = await r.json();
    }
    assert.equal(job.status, "SUCCEEDED", JSON.stringify(job));
    const denied = await fetch(base + "/voice/jobs/" + id, { headers: h(tokens[1 - n]) });
    assert.equal(denied.status, 404);
    if (n) assert.match(job.text, /work together/i);
    else {
      const audio = await fetch(base + "/voice/jobs/" + id + "/audio", { headers: h(tokens[n]) });
      assert.equal(audio.status, 200);
      const bytes = Buffer.from(await audio.arrayBuffer());
      assert.equal(bytes.toString("ascii", 0, 4), "RIFF");
      fs.writeFileSync(".test-runs/feature-audit/application-tts.wav", bytes);
      assert.equal(
        (await fetch(base + "/voice/jobs/" + id + "/audio", { headers: h(tokens[1 - n]) })).status,
        404,
      );
    }
    checks.push({ kind: n ? "STT" : "TTS", status: job.status, otherActorRead: 404 });
  }
  fs.writeFileSync(
    ".test-runs/feature-audit/voice-multiaccount.json",
    JSON.stringify(
      {
        scope:
          "Real local auth/database/application and ElevenLabs; synthetic audio, two paid requests, no retries",
        checks,
      },
      null,
      2,
    ),
  );
  console.log("PASS real application TTS/STT and per-account result/audio isolation");
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
