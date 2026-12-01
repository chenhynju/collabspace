import * as THREE from "three";
export const motionLooks = [
  {
    id: "female-02-v1",
    name: "知夏",
    poster: "/personas/agent-female-02-v1.png",
    skin: "#e9b38e",
    hair: "#54362b",
    coat: "#929984",
    shirt: "#fff3e2",
    style: "bob",
    glasses: true,
  },
  {
    id: "male-01-v1",
    name: "知行",
    poster: "/personas/agent-male-01-v1.png",
    skin: "#e7b493",
    hair: "#302721",
    coat: "#c7c6d1",
    shirt: "#25344d",
    style: "short",
    glasses: false,
  },
  {
    id: "female-06-v1",
    name: "明悦",
    poster: "/personas/agent-female-06-v1.png",
    skin: "#b77d57",
    hair: "#30221e",
    coat: "#753e69",
    shirt: "#fff1dc",
    style: "curly",
    glasses: false,
  },
] as const;
export type MotionLook = (typeof motionLooks)[number];
/** Original procedural interpretation of the existing owned portraits, not photo reconstruction. */
export function createPortraitRig(look: MotionLook) {
  const bot = new THREE.Group(),
    body = new THREE.Group();
  bot.add(body);
  const material = (color: string) => new THREE.MeshStandardMaterial({ color, roughness: 0.65 });
  const skin = material(look.skin),
    hair = material(look.hair),
    suit = material(look.coat),
    shirt = material(look.shirt),
    pants = material("#303848"),
    shoe = material("#242735"),
    white = material("#fff9ef"),
    iris = material("#513928"),
    pupil = material("#1d1e27"),
    lip = material("#a85e57");
  const mesh = (
    parent: THREE.Object3D,
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
  ) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    m.scale.set(sx, sy, sz);
    m.castShadow = true;
    m.receiveShadow = true;
    parent.add(m);
    return m;
  };
  const ball = (
    p: THREE.Object3D,
    r: number,
    m: THREE.Material,
    x: number,
    y: number,
    z: number,
    sx = 1,
    sy = 1,
    sz = 1,
  ) => mesh(p, new THREE.SphereGeometry(r, 20, 14), m, x, y, z, sx, sy, sz);
  mesh(body, new THREE.CapsuleGeometry(0.28, 0.45, 6, 20), suit, 0, 1.12, 0, 1, 0.98, 0.8);
  mesh(body, new THREE.BoxGeometry(0.24, 0.43, 0.04), shirt, 0, 1.25, 0.225);
  for (const side of [-1, 1]) {
    const lapel = mesh(
      body,
      new THREE.BoxGeometry(0.09, 0.42, 0.035),
      suit,
      side * 0.15,
      1.27,
      0.25,
    );
    lapel.rotation.z = side * 0.22;
    ball(body, 0.025, pupil, side * 0.18, 1.08, 0.247);
  }
  mesh(body, new THREE.CylinderGeometry(0.09, 0.1, 0.22, 16), skin, 0, 1.59, 0);
  const head = new THREE.Group();
  head.position.y = 1.86;
  body.add(head);
  ball(head, 0.32, skin, 0, 0, 0, 0.88, 1.13, 0.87);
  for (const side of [-1, 1]) {
    ball(head, 0.065, skin, side * 0.28, -0.01, 0, 0.6, 1, 0.65);
    ball(head, 0.064, white, side * 0.105, 0.02, 0.25, 1, 0.72, 0.35);
    ball(head, 0.035, iris, side * 0.105, 0.02, 0.271, 1, 1, 0.3);
    ball(head, 0.018, pupil, side * 0.105, 0.02, 0.28, 1, 1, 0.3);
    ball(head, 0.008, white, side * 0.095, 0.03, 0.286);
    const brow = mesh(
      head,
      new THREE.CapsuleGeometry(0.012, 0.09, 3, 8),
      hair,
      side * 0.105,
      0.104,
      0.25,
    );
    brow.rotation.z = Math.PI / 2 + side * 0.1;
  }
  ball(head, 0.04, skin, 0, -0.045, 0.278, 0.65, 1, 1.3);
  const smile = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.073, -0.13, 0.253),
    new THREE.Vector3(0, -0.145, 0.267),
    new THREE.Vector3(0.073, -0.13, 0.253),
  ]);
  mesh(head, new THREE.TubeGeometry(smile, 12, 0.012, 6, false), lip, 0, 0, 0);
  mesh(
    head,
    new THREE.SphereGeometry(0.332, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.47),
    hair,
    0,
    0.075,
    -0.012,
    0.92,
    1.03,
    0.9,
  );
  if (look.style === "bob") {
    for (const side of [-1, 1])
      mesh(
        head,
        new THREE.CapsuleGeometry(0.095, 0.28, 5, 12),
        hair,
        side * 0.26,
        -0.065,
        -0.07,
        0.8,
        1,
        1.7,
      );
    ball(head, 0.28, hair, 0, -0.06, -0.18, 1, 1.15, 0.5);
    for (let i = 0; i < 6; i++) {
      const strand = mesh(
        head,
        new THREE.CapsuleGeometry(0.035, 0.21, 4, 8),
        hair,
        -0.19 + i * 0.045,
        0.19 - i * 0.025,
        0.215,
      );
      strand.rotation.z = -0.55;
    }
  } else if (look.style === "short") {
    for (let i = 0; i < 7; i++) {
      const tuft = ball(
        head,
        0.1,
        hair,
        -0.2 + i * 0.065,
        0.28 + Math.sin(i * 0.5) * 0.035,
        0.08,
        1,
        1.1,
        1.6,
      );
      tuft.rotation.z = -0.45;
    }
    for (const side of [-1, 1])
      mesh(head, new THREE.BoxGeometry(0.045, 0.13, 0.12), hair, side * 0.265, 0.09, -0.03);
  } else {
    for (let row = 0; row < 5; row++) {
      const theta = 0.16 + row * 0.34;
      for (let j = 0; j < 14; j++) {
        const phi = (j / 14) * Math.PI * 2 + row * 0.21;
        if (Math.sin(phi) > 0.25 && theta > 1.05) continue;
        const radius = 0.335;
        ball(
          head,
          0.066,
          hair,
          Math.sin(theta) * Math.cos(phi) * radius,
          Math.cos(theta) * radius + 0.055,
          Math.sin(theta) * Math.sin(phi) * radius - 0.025,
          1,
          1.08,
          1,
        );
      }
    }
  }
  if (look.glasses) {
    const frame = material("#8d7560");
    for (const side of [-1, 1])
      mesh(
        head,
        new THREE.TorusGeometry(0.087, 0.009, 6, 32),
        frame,
        side * 0.108,
        0.023,
        0.293,
        1,
        0.86,
        1,
      );
    mesh(head, new THREE.BoxGeometry(0.06, 0.012, 0.012), frame, 0, 0.033, 0.297);
    for (const side of [-1, 1])
      mesh(head, new THREE.BoxGeometry(0.012, 0.012, 0.22), frame, side * 0.205, 0.03, 0.18);
  }
  function arm(x: number) {
    const joint = new THREE.Group();
    joint.position.set(x, 1.43, 0);
    body.add(joint);
    mesh(joint, new THREE.CapsuleGeometry(0.085, 0.37, 5, 12), suit, 0, -0.23, 0);
    ball(joint, 0.075, skin, 0, -0.49, 0, 0.8, 1.15, 0.8);
    return joint;
  }
  function leg(x: number) {
    const joint = new THREE.Group();
    joint.position.set(x, 0.77, 0);
    body.add(joint);
    mesh(joint, new THREE.CapsuleGeometry(0.095, 0.4, 5, 12), pants, 0, -0.24, 0);
    mesh(joint, new THREE.BoxGeometry(0.2, 0.13, 0.31), shoe, 0, -0.65, 0.065);
    return joint;
  }
  const leftArm = arm(-0.36),
    rightArm = arm(0.36),
    leftLeg = leg(-0.145),
    rightLeg = leg(0.145);
  return { bot, body, head, leftArm, rightArm, leftLeg, rightLeg, suit };
}
