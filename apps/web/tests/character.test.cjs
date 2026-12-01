const { test } = require("node:test"),
  assert = require("node:assert/strict"),
  fs = require("node:fs"),
  vm = require("node:vm"),
  ts = require("typescript"),
  path = require("node:path");
function load(file) {
  const out = {};
  vm.runInNewContext(
    ts.transpileModule(
      fs.readFileSync(path.join(__dirname, "../src/components/personas", file), "utf8"),
      { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } },
    ).outputText,
    {
      exports: out,
      Map,
      Set,
      Symbol,
      require: (id) => {
        if (id !== "@collabspace/protocol/personas") throw Error(id);
        return require("../../../packages/collab-protocol/personas");
      },
    },
  );
  return out;
}
test("mouth track uses audio clock, silence/closures, bounded weights and stop/seek behavior", () => {
  const { mouthAt } = load("character-catalog.ts"),
    track = [
      { offsetMs: 0, id: 1 },
      { offsetMs: 120, id: 0 },
      { offsetMs: 200, id: 21 },
      { offsetMs: 300, id: 8 },
    ];
  assert.ok(mouthAt(track, 0.08, true).aa > 0);
  assert.equal(mouthAt(track, 0.15, true).aa, 0);
  assert.equal(mouthAt(track, 0.25, true).aa, 0);
  assert.ok(mouthAt(track, 0.36, true).oh > 0);
  for (const t of [NaN, -1, 2])
    assert.ok(Object.values(mouthAt(track, t, true)).every((v) => v === 0));
  assert.ok(Object.values(mouthAt(track, 0.36, false)).every((v) => v === 0));
  assert.ok(mouthAt(track, 0.08, true).aa > 0);
});
test("offline phonetic vowels hold for real cue duration and stop at closure, seek and pause", () => {
  const { mouthAt } = load("character-catalog.ts"),
    track = [
      { offsetMs: 0, endMs: 700, id: 7, source: "rhubarb-phonetic-v1" },
      { offsetMs: 700, endMs: 1000, id: 21, source: "rhubarb-phonetic-v1" },
    ];
  assert.ok(mouthAt(track, 0.5, true).ou > 0);
  assert.ok(Object.values(mouthAt(track, 0.8, true)).every((v) => v === 0));
  assert.ok(Object.values(mouthAt(track, 1.1, true)).every((v) => v === 0));
  assert.ok(Object.values(mouthAt(track, 0.5, false)).every((v) => v === 0));
  assert.ok(mouthAt(track, 0.3, true).ou > 0);
});
test("character playback isolates identities and an old release never stops a new session", () => {
  const { observeCharacter, publishCharacter } = load("character-playback.ts");
  let pausesA = 0,
    pausesB = 0,
    statesA = [],
    statesB = [];
  const stopA = observeCharacter("org-A", (p) => statesA.push(p)),
    stopB = observeCharacter("org-B", (p) => statesB.push(p));
  const a = { audio: { pause: () => pausesA++ }, track: [] },
    b = { audio: { pause: () => pausesB++ }, track: [] };
  const releaseA = publishCharacter("org-A", a),
    releaseB = publishCharacter("org-B", b);
  assert.equal(pausesA, 1);
  assert.equal(statesA.at(-1), null);
  assert.equal(statesB.at(-1), b);
  releaseA();
  assert.equal(statesB.at(-1), b);
  assert.equal(pausesB, 0);
  releaseB();
  assert.equal(statesB.at(-1), null);
  assert.equal(pausesB, 1);
  stopA();
  stopB();
});
test("quick replay of the same media element neither pauses itself nor lets an old release stop it", () => {
  const { observeCharacter, publishCharacter } = load("character-playback.ts");
  let pauses = 0,
    latest;
  const audio = { pause: () => pauses++ },
    stop = observeCharacter("scope", (p) => (latest = p)),
    old = publishCharacter("scope", { audio, track: [] }),
    next = { audio, track: [{ offsetMs: 0, id: 1 }] },
    current = publishCharacter("scope", next);
  assert.equal(pauses, 0);
  old();
  assert.equal(pauses, 0);
  assert.equal(latest, next);
  current();
  assert.equal(pauses, 1);
  assert.equal(latest, null);
  stop();
});

test("the public character catalog only accepts available preset IDs and bounded configuration revisions", () => {
  const {
    CHARACTER_CATALOG,
    appearanceInput,
  } = require("../../../packages/collab-protocol/personas");
  assert.equal(new Set(CHARACTER_CATALOG.map((c) => c.id)).size, CHARACTER_CATALOG.length);
  for (const c of CHARACTER_CATALOG) {
    assert.equal(c.representation, "portrait");
    assert.equal(c.modelUrl, null);
    assert.ok(fs.statSync(path.join(__dirname, "../public", c.poster)).size > 1000);
    assert.equal(appearanceInput({ mode: "preset", presetId: c.id, revision: 0 }).presetId, c.id);
  }
  for (const b of [
    { mode: "custom", presetId: "lan-v1", revision: 0 },
    { mode: "preset", presetId: "not-delivered", revision: 0 },
    { mode: "preset", presetId: "lan-v1", revision: 2147483647 },
    { mode: "preset", presetId: "lan-v1", revision: 0, poster: "https://example.test/image.png" },
  ])
    assert.throws(() => appearanceInput(b));
  assert.ok(Object.isFrozen(CHARACTER_CATALOG));
  assert.ok(Object.isFrozen(CHARACTER_CATALOG[0]));
});
