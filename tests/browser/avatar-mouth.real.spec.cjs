const { test, expect } = require("@playwright/test"),
  fs = require("node:fs");
test.skip(process.env.RTC_VOICE_REAL_TEST !== "1", "Explicit isolated local test opt-in");
test.use({ launchOptions: { args: ["--autoplay-policy=no-user-gesture-required"] } });
test("existing real TTS drives VRM mouth, pause/replay/leave clears it and another actor cannot derive it", async ({
  page,
  request,
}) => {
  const c = JSON.parse(fs.readFileSync(process.env.COLLAB_BROWSER_CONFIG));
  for (const u of [c.WEB_URL, c.NEXT_PUBLIC_API_URL])
    expect(["localhost", "127.0.0.1"]).toContain(new URL(u).hostname);
  expect(new URL(c.NEXT_PUBLIC_API_URL).port).toBe("14431");
  const login = async (email) => {
    const r = await request.post(c.NEXT_PUBLIC_API_URL + "/auth/login", {
      data: { email, password: "Passw0rd!" },
    });
    expect(r.ok()).toBeTruthy();
    return (await r.json()).accessToken;
  };
  const owner = await login("owner@acme.dev"),
    member = await login("member@acme.dev"),
    headers = { Authorization: "Bearer " + owner, "x-organization-id": c.TEST_ORG };
  const history = await request.get(
    c.NEXT_PUBLIC_API_URL + "/voice/jobs?projectId=" + c.TEST_PROJECT,
    { headers },
  );
  expect(history.ok()).toBeTruthy();
  const job = (await history.json()).find(
    (j) => j.kind === "TTS" && j.status === "SUCCEEDED" && j.hasAudio,
  );
  expect(job, "Reuse audit synthetic TTS; do not synthesize again").toBeTruthy();
  expect(
    (
      await request.post(c.NEXT_PUBLIC_API_URL + "/voice/jobs/" + job.id + "/mouth-track", {
        headers: { Authorization: "Bearer " + member, "x-organization-id": c.TEST_ORG },
        data: {},
      })
    ).status(),
  ).toBe(404);
  await page.addInitScript(
    ({ token, org }) => {
      localStorage.setItem("access_token", token);
      localStorage.setItem("current_org_id", org);
      window.__playedAudio = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        window.__playedAudio.push(this);
        return play.call(this);
      };
    },
    { token: owner, org: c.TEST_ORG },
  );
  let paidJobs = 0;
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().endsWith("/voice/jobs")) paidJobs++;
  });
  await page.goto(c.WEB_URL + "/personas/studio");
  await page.getByLabel("口型预览项目").selectOption(c.TEST_PROJECT);
  await expect(page.getByText("骨骼人物已就绪", { exact: true })).toBeVisible({ timeout: 60000 });
  await page.getByLabel("选择已有朗读").selectOption(job.id);
  await page.getByRole("button", { name: "分析口型并播放", exact: true }).click();
  const mouth = page.getByLabel("人物口型状态"),
    audio = page.getByLabel("口型预览音频");
  await expect(audio).toBeVisible();
  await expect(mouth).toHaveText("发音中");
  await audio.evaluate((a) => a.pause());
  await expect(mouth).toHaveText("嘴部静止");
  await audio.evaluate(async (a) => {
    a.currentTime = 0.1;
    await a.play();
  });
  await expect(mouth).toHaveText("发音中");
  await page.screenshot({ path: ".test-runs/rtc-r3/avatar-mouth-preview.png", fullPage: true });
  const result = await request.get(c.NEXT_PUBLIC_API_URL + "/voice/jobs/" + job.id, { headers });
  const data = await result.json();
  expect(data.visemes.length).toBeGreaterThan(3);
  expect(
    data.visemes.every((f) => f.source === "rhubarb-phonetic-v1" && f.endMs > f.offsetMs),
  ).toBe(true);
  const repeated = await request.post(
    c.NEXT_PUBLIC_API_URL + "/voice/jobs/" + job.id + "/mouth-track",
    { headers, data: {} },
  );
  expect((await repeated.json()).visemes).toEqual(data.visemes);
  expect(paidJobs).toBe(0);
  if (process.env.AVATAR_RECORD_DEMO === "1") {
    const video = await audio.evaluate(async (a) => {
      a.pause();
      a.loop = false;
      a.currentTime = 0;
      const canvas = document.querySelector('canvas[aria-label="完整骨骼人物三维场景"]'),
        capture = canvas.captureStream(25),
        context = new AudioContext(),
        source = context.createMediaElementSource(a),
        destination = context.createMediaStreamDestination();
      source.connect(context.destination);
      source.connect(destination);
      await context.resume();
      const combined = new MediaStream([
          ...capture.getVideoTracks(),
          ...destination.stream.getAudioTracks(),
        ]),
        mime = "video/webm;codecs=vp8,opus",
        recorder = new MediaRecorder(combined, { mimeType: mime }),
        parts = [];
      try {
        const done = new Promise((resolve, reject) => {
          recorder.ondataavailable = (e) => {
            if (e.data.size) parts.push(e.data);
          };
          recorder.onstop = resolve;
          recorder.onerror = reject;
          a.addEventListener("ended", () => recorder.stop(), { once: true });
        });
        recorder.start();
        await a.play();
        await done;
        return Array.from(new Uint8Array(await new Blob(parts, { type: mime }).arrayBuffer()));
      } finally {
        combined.getTracks().forEach((t) => t.stop());
        await context.close();
      }
    });
    fs.writeFileSync("evidence/collaboration/avatar-mouth-r3.webm", Buffer.from(video));
    console.log(
      "Saved local synthetic speech + VRM demonstration; third-party sample, not original 20 avatars",
    );
  }
  await audio.evaluate(async (a) => {
    a.loop = true;
    a.currentTime = 0.05;
    await a.play();
  });
  expect(await audio.evaluate((a) => a.paused)).toBe(false);
  await page.getByRole("link", { name: "项目", exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => window.__playedAudio.every((a) => a.paused)))
    .toBe(true);
});
