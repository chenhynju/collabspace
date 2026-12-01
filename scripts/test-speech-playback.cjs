// Decode and control already-generated vendor audio; no new external requests.
const fs = require("node:fs"),
  path = require("node:path"),
  assert = require("node:assert/strict"),
  { chromium } = require("@playwright/test");
(async () => {
  const browser = await chromium.launch({
    channel: "msedge",
    headless: true,
    args: ["--autoplay-policy=no-user-gesture-required"],
  });
  const checks = [];
  try {
    for (const lang of ["zh-CN", "en-US"]) {
      const page = await browser.newPage();
      const bytes = fs.readFileSync(
        path.join(__dirname, "../.test-runs/speech-live", lang + ".wav"),
      );
      await page.setContent(
        '<audio id="speech" src="data:audio/wav;base64,' +
          bytes.toString("base64") +
          '" preload="auto"></audio>',
      );
      await page.waitForFunction(() => speech.readyState >= 2);
      await page.evaluate(() => speech.play());
      await page.waitForFunction(() => speech.currentTime > 0.15 && !speech.paused);
      const before = await page.evaluate(() => {
        speech.pause();
        return speech.currentTime;
      });
      await page.waitForFunction(() => speech.paused);
      const paused = await page.evaluate(() => speech.currentTime);
      assert.equal(paused, before);
      await page.evaluate(async () => {
        speech.currentTime = 0;
        await speech.play();
      });
      await page.waitForFunction(() => speech.currentTime > 0.1 && !speech.paused);
      checks.push({ language: lang, decode: true, play: true, pause: true, replay: true });
      await page.close();
    }
    fs.writeFileSync(
      path.join(__dirname, "../.test-runs/speech-live/playback.json"),
      JSON.stringify(
        {
          kind: "REAL_BROWSER_VENDOR_AUDIO_PLAYBACK",
          checks,
          scope:
            "Actual WAV decoder and audio element controls; no subjective listening quality or full app acceptance",
        },
        null,
        2,
      ),
    );
    console.log(JSON.stringify(checks));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.name + ": " + e.message);
  process.exitCode = 1;
});
