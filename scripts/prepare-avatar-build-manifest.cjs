// Source inventory, never claims to generate a 3D mesh or upload a portrait.
const fs = require("node:fs"),
  path = require("node:path"),
  { createHash } = require("node:crypto");
const root = path.resolve(__dirname, ".."),
  catalog = require("../packages/collab-protocol/persona-catalog.json");
const target = path.join(root, "docs/collaboration/assets/avatar-20-production-manifest.json"),
  old = fs.existsSync(target) ? JSON.parse(fs.readFileSync(target)) : null;
const first = new Set(["知夏", "知行", "明悦"]);
const models = catalog.map((c) => {
  const sha256 = createHash("sha256")
      .update(fs.readFileSync(path.join(root, "apps/web/public", c.poster)))
      .digest("hex"),
    prior = old?.models?.find((m) => m.presetId === c.id);
  if (prior && prior.source.sha256 !== sha256)
    throw Error("Source changed; review rather than overwrite model work: " + c.id);
  return (
    prior || {
      presetId: c.id,
      name: c.name,
      gender: c.gender,
      priority: first.has(c.name) ? 1 : 2,
      source: { poster: c.poster, sha256 },
      status: "SOURCE_READY",
      modelArtifact: null,
      bodyRig: "NOT_BUILT",
      facialRig: "NOT_BUILT",
      mouthPlayback: "BLOCKED_MODEL",
      faceCustomization: "NOT_AVAILABLE",
      appearanceApproval: "PENDING",
    }
  );
});
if (models.length !== 20 || new Set(models.map((m) => m.source.sha256)).size !== 20)
  throw Error("Expected 20 distinct source portraits");
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(
  target,
  JSON.stringify(
    {
      version: 1,
      target:
        "20 distinct animated 3D personas matching source art; fine cartoon, adult proportions",
      firstReview: ["知夏", "知行", "明悦"],
      requiredExpressions: ["blink", "aa", "ih", "ou", "ee", "oh"],
      faceCustomization: "Optional, only supported nonzero facial deformation controls",
      models,
    },
    null,
    2,
  ) + "\n",
);
console.log("Prepared 20 distinct source records; 0 custom models claimed, no upload");
