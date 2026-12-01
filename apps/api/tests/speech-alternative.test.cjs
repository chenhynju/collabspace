const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  path = require("node:path");
require("../node_modules/ts-node").register({
  project: path.resolve(__dirname, "../tsconfig.json"),
  transpileOnly: true,
});
const { SpeechProvider } = require("../src/modules/voice/speech-provider");
const settings = {
  SPEECH_PROVIDER: "volcengine",
  VOLC_SPEECH_API_KEY: "synthetic-key",
  VOLC_TTS_RESOURCE_ID: "seed-tts-2.0",
  VOLC_TTS_VOICE_ZH: "synthetic-zh",
  VOLC_TTS_VOICE_EN: "synthetic-en",
};
async function isolated(fn) {
  const original = { ...process.env },
    fetch = global.fetch;
  try {
    Object.assign(process.env, settings);
    await fn();
  } finally {
    for (const k of Object.keys(process.env)) if (!(k in original)) delete process.env[k];
    Object.assign(process.env, original);
    global.fetch = fetch;
  }
}
test("explicit selection, unknown provider fail closed and no implicit Azure fallback", () =>
  isolated(async () => {
    const p = new SpeechProvider();
    assert.equal(p.status().provider, "volcengine");
    assert.equal(p.status().preciseVisemes, false);
    delete process.env.VOLC_SPEECH_API_KEY;
    let calls = 0;
    global.fetch = async () => {
      calls++;
      throw Error("unexpected");
    };
    await assert.rejects(
      p.run("STT", Buffer.from("wav"), "zh-CN", new AbortController().signal),
      (e) => e.getStatus() === 503,
    );
    process.env.SPEECH_PROVIDER = "invalid";
    assert.equal(p.ready, false);
    assert.equal(calls, 0);
  }));
test("ASR uses fixed endpoint, binary base64, checks vendor success and refuses empty transcript", () =>
  isolated(async () => {
    const p = new SpeechProvider();
    let calls = 0;
    global.fetch = async (url, opt) => {
      calls++;
      assert.equal(url, "https://openspeech.bytedance.com/api/v3/auc/bigmodel/recognize/flash");
      assert.equal(opt.headers["X-Api-Key"], "synthetic-key");
      assert.equal(opt.headers["X-Api-Resource-Id"], "volc.bigasr.auc_turbo");
      assert.equal(
        JSON.parse(opt.body).audio.data,
        Buffer.from("synthetic wav").toString("base64"),
      );
      return new Response(JSON.stringify({ result: { text: "你好，协作空间。" } }), {
        headers: { "X-Api-Status-Code": "20000000" },
      });
    };
    assert.equal(
      (await p.run("STT", Buffer.from("synthetic wav"), "zh-CN", new AbortController().signal))
        .text,
      "你好，协作空间。",
    );
    assert.equal(calls, 1);
    global.fetch = async () => new Response("{}", { headers: { "X-Api-Status-Code": "20000003" } });
    await assert.rejects(p.run("STT", Buffer.from("x"), "zh-CN", new AbortController().signal));
  }));
test("TTS assembles SSE PCM into valid WAV; rejects truncated stream, invalid encoding and provider errors without retries", () =>
  isolated(async () => {
    const p = new SpeechProvider(),
      pcm = Buffer.alloc(3200),
      event =
        "data: " +
        JSON.stringify({ code: 0, data: pcm.toString("base64") }) +
        '\n\ndata: {"code":20000000}\n\n';
    let calls = 0;
    global.fetch = async (url, opt) => {
      calls++;
      assert.ok(url.endsWith("/tts/unidirectional/sse"));
      assert.equal(JSON.parse(opt.body).req_params.audio_params.sample_rate, 16000);
      return new Response(event);
    };
    const r = await p.run("TTS", "你好", "zh-CN", new AbortController().signal);
    assert.equal(r.audio.toString("ascii", 0, 4), "RIFF");
    assert.equal(r.audio.length, 3244);
    assert.equal(r.audio.readUInt32LE(40), 3200);
    assert.equal(calls, 1);
    for (const stream of [
      'data: {"code":0,"data":"AAAA"}\n',
      'data: {"code":0,"data":"!!"}\n',
      'data: {"code":45000000}\n',
    ]) {
      global.fetch = async () => new Response(stream);
      await assert.rejects(p.run("TTS", "你好", "zh-CN", new AbortController().signal));
    }
    global.fetch = async () => {
      throw new DOMException("aborted", "AbortError");
    };
    await assert.rejects(
      p.run("TTS", "你好", "zh-CN", new AbortController().signal),
      (e) => e.name === "AbortError",
    );
  }));

test("routing fingerprint changes on provider, voice and cloud switch", () =>
  isolated(async () => {
    const p = new SpeechProvider(),
      a = p.route;
    process.env.VOLC_TTS_VOICE_ZH = "different-voice";
    assert.notEqual(p.route, a);
    process.env.SPEECH_PROVIDER = "azure";
    process.env.AZURE_SPEECH_CLOUD = "global";
    const b = p.route;
    assert.notEqual(b, a);
    process.env.AZURE_SPEECH_CLOUD = "china";
    assert.notEqual(p.route, b);
  }));

test("queued voice job never submits after its recorded routing changes", () =>
  isolated(async () => {
    const { VoiceService } = require("../src/modules/voice/voice.service");
    let calls = 0,
      finished;
    const provider = new SpeechProvider();
    provider.run = async () => {
      calls++;
      throw Error("must not send");
    };
    const service = new VoiceService(
      { withOrgUser: async (o, u, fn) => fn({ $executeRaw: async () => 1 }) },
      {},
      {},
      provider,
    );
    service.load = async () => ({
      speech_route: "old-route",
      kind: "STT",
      input_audio: Buffer.from("private"),
      locale: "zh-CN",
    });
    service.finish = async (o, u, id, status) => {
      finished = status;
    };
    await service.process("org", "actor", "job");
    assert.equal(calls, 0);
    assert.equal(finished, "UNKNOWN");
  }));

const overseas = {
  SPEECH_PROVIDER: "elevenlabs",
  ELEVENLABS_API_KEY: "synthetic-overseas",
  ELEVENLABS_VOICE_ID_ZH: "voice-zh",
  ELEVENLABS_VOICE_ID_EN: "voice-en",
};
test("ElevenLabs explicit overseas route and multipart ASR contract", () =>
  isolated(async () => {
    Object.assign(process.env, overseas);
    const p = new SpeechProvider();
    assert.equal(p.ready, true);
    assert.equal(p.status().cloud, "global");
    assert.equal(p.status().preciseVisemes, false);
    let calls = 0;
    global.fetch = async (url, opt) => {
      calls++;
      assert.equal(url, "https://api.elevenlabs.io/v1/speech-to-text");
      assert.equal(opt.headers["xi-api-key"], "synthetic-overseas");
      assert.ok(opt.body instanceof FormData);
      assert.equal(opt.body.get("model_id"), "scribe_v2");
      assert.equal(opt.body.get("language_code"), "en");
      assert.equal(await opt.body.get("file").text(), "synthetic recording");
      return new Response(JSON.stringify({ text: "Meeting starts now." }));
    };
    assert.equal(
      (
        await p.run(
          "STT",
          Buffer.from("synthetic recording"),
          "en-US",
          new AbortController().signal,
        )
      ).text,
      "Meeting starts now.",
    );
    assert.equal(calls, 1);
    const route = p.route;
    process.env.ELEVENLABS_VOICE_ID_EN = "other";
    assert.notEqual(p.route, route);
  }));
test("ElevenLabs PCM TTS wraps WAV and uses language voice and fixed output format", () =>
  isolated(async () => {
    Object.assign(process.env, overseas);
    const p = new SpeechProvider();
    global.fetch = async (url, opt) => {
      assert.equal(
        url,
        "https://api.elevenlabs.io/v1/text-to-speech/voice-zh?output_format=pcm_16000",
      );
      assert.equal(JSON.parse(opt.body).model_id, "eleven_multilingual_v2");
      assert.equal(JSON.parse(opt.body).language_code, "zh");
      return new Response(Buffer.alloc(3200), { headers: { "content-type": "audio/pcm" } });
    };
    const r = await p.run("TTS", "你好", "zh-CN", new AbortController().signal);
    assert.equal(r.audio.length, 3244);
    assert.equal(r.audio.toString("ascii", 0, 4), "RIFF");
  }));
test("ElevenLabs refuses missing credentials, unsafe voice, HTTP errors, empty text and non-audio without fallback", () =>
  isolated(async () => {
    Object.assign(process.env, overseas);
    const p = new SpeechProvider();
    process.env.ELEVENLABS_VOICE_ID_EN = "../unsafe";
    assert.equal(p.ready, false);
    Object.assign(process.env, overseas);
    for (const response of [
      new Response("denied", { status: 401 }),
      new Response("{}", { headers: { "content-type": "application/json" } }),
      new Response(Buffer.from("odd"), { headers: { "content-type": "audio/pcm" } }),
    ]) {
      let calls = 0;
      global.fetch = async () => {
        calls++;
        return response;
      };
      await assert.rejects(p.run("TTS", "hello", "en-US", new AbortController().signal));
      assert.equal(calls, 1);
    }
    global.fetch = async () => new Response('{"text":""}');
    await assert.rejects(
      p.run("STT", Buffer.from("recording"), "en-US", new AbortController().signal),
    );
  }));
