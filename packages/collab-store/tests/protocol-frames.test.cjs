/**
 * 新增测试：协作协议帧校验与图几何（packages/collab-protocol）
 * 覆盖既有 board/diagram 测试未覆盖的规则：
 *  - auth 帧的票据/版本/docId 强校验
 *  - sync/update/presence 帧边界
 *  - validateBoard 的连接器与思维导图树约束
 *  - connectorPath 三种线型与重叠退化
 *  - layoutMindmap 布局方向、确定性与空间不足报错
 * 运行：node --test tests/protocol-frames.test.cjs（在 packages/collab-store 下）
 */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const {
  auth,
  frame,
  validateBoard,
  connectorPath,
  layoutMindmap,
} = require("@collabspace/protocol");

const ticket = "a".repeat(64);
const docId = randomUUID();

const baseAuth = { v: 1, type: "auth", org: "acme", user: "u1", docId, ticket };

test("auth 帧：合法帧通过；版本、票据与 docId 被强校验", () => {
  assert.doesNotThrow(() => auth.parse(baseAuth));
  assert.throws(() => auth.parse({ ...baseAuth, v: 2 }));
  assert.throws(() => auth.parse({ ...baseAuth, type: "auth2" }));
  // 票据必须恰好 64 位小写十六进制
  assert.throws(() => auth.parse({ ...baseAuth, ticket: "a".repeat(63) }));
  assert.throws(() => auth.parse({ ...baseAuth, ticket: "G".repeat(64) }));
  assert.throws(() => auth.parse({ ...baseAuth, ticket: "A".repeat(64) }));
  // docId 必须是 uuid
  assert.throws(() => auth.parse({ ...baseAuth, docId: "not-a-uuid" }));
  // org/user 不能为空
  assert.throws(() => auth.parse({ ...baseAuth, org: "" }));
  // strict：多余字段被拒绝
  assert.throws(() => auth.parse({ ...baseAuth, admin: true }));
  // docSchema 可选但只允许 2/3/4
  assert.doesNotThrow(() => auth.parse({ ...baseAuth, docSchema: 3 }));
  assert.throws(() => auth.parse({ ...baseAuth, docSchema: 5 }));
});

test("update/sync 帧：合法帧通过；超长载荷被拒绝", () => {
  const updateId = randomUUID();
  assert.doesNotThrow(() =>
    frame.parse({ v: 1, type: "update", updateId, update: "AQID" }),
  );
  assert.throws(() =>
    frame.parse({ v: 1, type: "update", updateId, update: "x".repeat(350001) }),
  );
  assert.throws(() => frame.parse({ v: 1, type: "update", updateId: "bad", update: "AQID" }));
  assert.doesNotThrow(() => frame.parse({ v: 1, type: "sync", vector: "AA==" }));
  assert.throws(() => frame.parse({ v: 1, type: "sync", vector: "x".repeat(90001) }));
});

test("presence 帧：空选区合法；越界坐标被拒绝", () => {
  assert.doesNotThrow(() => frame.parse({ v: 1, type: "presence", selection: null }));
  assert.doesNotThrow(() =>
    frame.parse({
      v: 1,
      type: "presence",
      selection: { anchor: "a", head: "b" },
      cursor: { x: -10000, y: 10000 },
    }),
  );
  assert.throws(() =>
    frame.parse({
      v: 1,
      type: "presence",
      selection: null,
      cursor: { x: 10001, y: 0 },
    }),
  );
  assert.throws(() =>
    frame.parse({ v: 1, type: "presence", selection: null, cursor: { x: NaN, y: 0 } }),
  );
});

const rect = (over = {}) => ({
  type: "rect",
  geometry: { x: 0, y: 0, w: 180, h: 120 },
  text: "n",
  fill: "#ffffff",
  order: 1,
  ...over,
});

test("validateBoard：连接器必须绑定图元或带自由端点；禁止自连与错挂 binding", () => {
  const a = randomUUID(),
    b = randomUUID();
  const shapes = { [a]: rect(), [b]: rect({ order: 2 }) };
  assert.doesNotThrow(() => validateBoard(shapes));
  // 连接器既无 binding 也无 points → 拒绝
  assert.throws(
    () => validateBoard({ ...shapes, [randomUUID()]: rect({ type: "connector", order: 3 }) }),
    /INVALID_CONNECTOR/,
  );
  // 自连 → 拒绝
  assert.throws(
    () =>
      validateBoard({
        ...shapes,
        [randomUUID()]: rect({
          type: "connector",
          order: 3,
          binding: { from: a, to: a, style: "straight" },
        }),
      }),
    /INVALID_CONNECTOR/,
  );
  // 非连接器挂 binding → 拒绝
  assert.throws(
    () =>
      validateBoard({
        ...shapes,
        [randomUUID()]: rect({ order: 3, binding: { from: a, to: b, style: "elbow" } }),
      }),
    /INVALID_CONNECTOR/,
  );
  // 自由箭头（points）合法；且不允许挂到 connector 上
  assert.doesNotThrow(() =>
    validateBoard({
      ...shapes,
      [randomUUID()]: rect({
        type: "connector",
        order: 3,
        points: { x1: 0, y1: 0, x2: 100, y2: 100 },
      }),
    }),
  );
  const conn = randomUUID();
  assert.throws(
    () =>
      validateBoard({
        ...shapes,
        [conn]: rect({
          type: "connector",
          order: 3,
          binding: { from: a, to: b, style: "curve" },
        }),
        [randomUUID()]: rect({
          type: "connector",
          order: 4,
          binding: { from: a, to: conn, style: "curve" },
        }),
      }),
    /INVALID_CONNECTOR/,
  );
});

test("validateBoard：思维导图 parent 只允许 mind 节点且不允许成环", () => {
  const root = randomUUID(),
    child = randomUUID(),
    plain = randomUUID();
  const mind = (over = {}) => ({ ...rect(over), type: "mind" });
  // 合法树
  assert.doesNotThrow(() =>
    validateBoard({ [root]: mind(), [child]: mind({ order: 2, parent: root }) }),
  );
  // 普通图元不能带 parent
  assert.throws(
    () => validateBoard({ [plain]: rect({ parent: root }), [root]: mind() }),
    /INVALID_MIND_PARENT/,
  );
  // 成环 → 拒绝
  assert.throws(
    () =>
      validateBoard({
        [root]: mind({ parent: child }),
        [child]: mind({ order: 2, parent: root }),
      }),
    /INVALID_MIND_TREE/,
  );
  // parent 指向非 mind 图元 → 拒绝
  assert.throws(
    () =>
      validateBoard({
        [plain]: rect(),
        [root]: mind({ order: 2, parent: plain }),
      }),
    /INVALID_MIND_TREE/,
  );
});

test("connectorPath：三种线型输出合法路径；完全重叠返回空串", () => {
  const a = { type: "rect", x: 0, y: 0, w: 100, h: 100 };
  const b = { type: "rect", x: 400, y: 300, w: 100, h: 100 };
  const straight = connectorPath(a, b, "straight");
  const elbow = connectorPath(a, b, "elbow");
  const curve = connectorPath(a, b, "curve");
  assert.match(straight, /^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+$/);
  assert.match(elbow, /^M [\d.]+ [\d.]+ H [\d.]+ V [\d.]+ H [\d.]+$/);
  assert.match(curve, /^M [\d.]+ [\d.]+ C /);
  // 三种线型起止点一致（边界截断点相同）
  const pts = (p) => p.match(/-?[\d.]+/g).map(Number);
  const [sx, sy] = pts(straight);
  assert.deepEqual(pts(elbow).slice(0, 2), [sx, sy]);
  assert.deepEqual(pts(curve).slice(0, 2), [sx, sy]);
  // 完全重叠 → 空路径
  assert.equal(connectorPath(a, a, "straight"), "");
});

test("connectorPath：菱形/椭圆的连接线止于形状边界而非包围盒", () => {
  const a = { type: "rect", x: 0, y: 0, w: 100, h: 100 };
  // 斜向目标：轴共线时菱形顶点与矩形边中点重合，无法区分，必须用斜线
  const diamond = { type: "diamond", x: 400, y: 300, w: 100, h: 100 };
  const ellipse = { type: "ellipse", x: 400, y: 300, w: 100, h: 100 };
  const toDiamond = connectorPath(a, diamond, "straight");
  const toEllipse = connectorPath(a, ellipse, "straight");
  const toRect = connectorPath(a, { ...diamond, type: "rect" }, "straight");
  assert.notEqual(toDiamond, toRect);
  assert.notEqual(toEllipse, toRect);
});

test("layoutMindmap：深度决定 x 方向递增；乱序输入结果确定；空间不足明确报错", () => {
  const mk = (id, order, parent) => ({
    id,
    type: "mind",
    geometry: { x: 0, y: 0, w: 180, h: 60 },
    text: id,
    fill: "#ffffff",
    order,
    parent,
  });
  const root = mk("root", 1, undefined);
  const c1 = mk("c1", 2, "root");
  const c2 = mk("c2", 3, "root");
  const g1 = mk("g1", 4, "c1");
  const items = [g1, c2, root, c1]; // 乱序
  const layout = layoutMindmap(items);
  assert.ok(layout.root.x < layout.c1.x);
  assert.ok(layout.c1.x < layout.g1.x);
  assert.deepEqual(layout, layoutMindmap([...items].reverse()));
  // 障碍把布局挤到边界外 → 明确中文报错而不是静默错位
  assert.throws(
    () =>
      layoutMindmap([
        ...items,
        {
          id: "blocker",
          type: "rect",
          geometry: { x: 9500, y: 9950, w: 100, h: 60 },
          text: "",
          fill: "#ffffff",
          order: 9,
        },
      ]),
    /自动布局空间不足/,
  );
});
