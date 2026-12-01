// 06-11 3D 캐릭터 — 원본 design/v2.0/blockout/character.js(결정 0048)를 관절 병합으로 옮긴 모듈 (MAP-01, MAP-02).
// WebGL 없이 node 에서 장면 그래프로 검사한다.
import { Box3, BufferGeometry, CircleGeometry, Color, DoubleSide, EqualDepth, Euler, type Group, type Material, Mesh, MeshBasicMaterial, MeshStandardMaterial, type Object3D, Quaternion, Raycaster, Vector3 } from "three";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MOVE_SPEED } from "../../shared/game/world";
import { ANIMAL_IDS } from "../../shared/game/animals";
import { emoteDurationMs } from "../../src/world/emoteCap";
import { CHAR_SCALE, characterKit, createCharacter, figForSeat, POSE_BLEND_MS, setGhostArt, WALK_PHASE_RATE, type WorldCharacter } from "../../src/world/character";
import { EMOTE_KEYS, EMOTES, type EmoteId, FACE_IDS, FIGS, OUTFITS, SKIN, type OutfitId } from "../../src/world/characterData";
import { detailedAnimalHead } from "../../src/world/barAssets/animal-detail";
import { HAT_INNER_RADIUS } from "../../src/world/postit";
import { EXECUTION_COLLAPSE_MS, EXECUTION_DUST_MS } from "../../src/game/dayView";

function meshes(root: Object3D, visibleOnly = true): Mesh[] {
  const out: Mesh[] = [];
  root.traverse((o) => {
    const m = o as Mesh;
    if (m.isMesh && (!visibleOnly || m.visible)) out.push(m);
  });
  return out;
}
function discOf(root: Object3D): Mesh | undefined {
  return meshes(root).find((m) => m.geometry instanceof CircleGeometry && (m.geometry as CircleGeometry).parameters.radius === 0.42);
}
function joint(root: Object3D, name: string): Object3D {
  const o = root.getObjectByName(name);
  if (!o) throw new Error(`관절 ${name} 없음`);
  return o;
}

describe("공개 처형 먼지", () => {
  it("공유 재질을 유지하고 좌석의 먼지 한 묶음만 그린 후 해제한다", () => {
    const leaving = createCharacter(0, "coat", undefined, "rabbit");
    const watching = createCharacter(1, "coat", undefined, "rabbit");
    const shared = watching.bodyMeshes()[0]!.material;
    const body = leaving.bodyMeshes()[0]!;
    const pose = leaving.root.position.clone();
    const size = leaving.root.scale.clone();
    leaving.setExecutionDust(500, false);
    const points = leaving.root.getObjectByName("execution-dust");
    const material = body.material as Material;
    const disposed = vi.fn();
    material.addEventListener("dispose", disposed);
    expect(points?.visible).toBe(true);
    expect(material).not.toBe(shared);
    expect(watching.bodyMeshes()[0]!.material).toBe(shared);
    leaving.setExecutionDust(EXECUTION_COLLAPSE_MS + 50, false);
    expect(leaving.root.getObjectByName("execution-dust")).toBe(points);
    expect(leaving.bodyMeshes().every((mesh) => !mesh.visible)).toBe(true);
    expect(leaving.root.position).toEqual(pose);
    expect(leaving.root.scale).toEqual(size);
    leaving.setExecutionDust(EXECUTION_DUST_MS, false);
    expect(leaving.root.getObjectByName("execution-dust")).toBeUndefined();
    expect(disposed).toHaveBeenCalledOnce();
    expect(leaving.bodyMeshes().every((mesh) => !mesh.visible)).toBe(true);
    leaving.setExecutionDust(null, false);
    expect(body.material).toBe(shared);
    expect(body.visible).toBe(true);
    leaving.dispose();
    watching.dispose();
  });

  it("모션 줄이기에서는 입자와 복제 재질 없이 빈 자리를 표시한다", () => {
    const character = createCharacter(0, "coat", undefined, "fox");
    const body = character.bodyMeshes()[0]!;
    const material = body.material;
    character.setExecutionDust(0, true);
    expect(character.root.getObjectByName("execution-dust")).toBeUndefined();
    expect(character.bodyMeshes().every((mesh) => !mesh.visible)).toBe(true);
    expect(body.material).toBe(material);
    character.dispose();
  });
});

describe("착석 동물 리그", () => {
  it("참가자 초상의 얼굴 본체 높이는 긴 귀와 코를 제외한다", () => {
    for (const animal of ANIMAL_IDS) {
      const geometry = detailedAnimalHead(animal);
      const height = geometry.userData.faceBodyHeight;
      const bounds = geometry.boundingBox!;
      expect(height, animal).toBeGreaterThan(0.7);
      expect(height, animal).toBeLessThanOrEqual(bounds.max.y - bounds.min.y + 0.001);
    }
    for (const animal of ["rabbit", "elephant"] as const) {
      const geometry = detailedAnimalHead(animal);
      const bounds = geometry.boundingBox!;
      expect(bounds.max.y - bounds.min.y - geometry.userData.faceBodyHeight, animal).toBeGreaterThan(0.1);
    }
  });

  it("12종이 자세와 표정을 바꿔도 같은 정교 머리를 쓴다", () => {
    for (const animal of ANIMAL_IDS) {
      const character = createCharacter(0, "coat", undefined, animal);
      const neck = joint(character.root, "neck");
      const head = neck.children[0] as Mesh;
      const standing = head.geometry;
      const neutral = standing.getAttribute("position").array.slice();
      expect(standing.getAttribute("position").count).toBe(detailedAnimalHead(animal).getAttribute("position").count);
      for (const face of FACE_IDS.filter((id) => id !== "base")) {
        character.setFace(face);
        expect(head.geometry).toBe(standing);
        expect(standing.getAttribute("position").array.some((value, i) => value !== neutral[i]), `${animal}/${face}`).toBe(true);
      }
      character.setFace("base");
      expect(standing.getAttribute("position").array.every((value, i) => value === neutral[i]), animal).toBe(true);
      character.setSeated(true, true);
      character.setGaze(0.6, 0, 0.2);
      character.update(0.016, 0, false);
      expect(head.geometry).toBe(standing);
      expect(neck.children).toHaveLength(1);
      expect(neck.visible).toBe(false);
      expect(neck.rotation.y).toBeCloseTo(0.6);
      expect(joint(character.root, "legA").rotation.x).toBeCloseTo(-1.33);
      character.setSeated(false, false);
      expect(neck.visible).toBe(true);
      expect(head.geometry).toBe(standing);
      character.dispose();
    }
  });

  it.each([
    ["penguin", 0.18, 0.47, 0.449, 0.18],
    ["frog", 0.28, 0.731, 0.710, 0.15],
  ] as const)("%s의 마피아 렌즈는 눈을 가리고 안경다리 끝은 관자와 맞물린다", (animal, eyeX, eyeY, templeY, templeZ) => {
    const bare = createCharacter(0, "coat", undefined, animal);
    const dressed = createCharacter(0, "mafia", undefined, animal);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const sunglasses = new Color("#14161c");
    const headOf = (character: WorldCharacter) => meshes(joint(character.root, "neck"))[0].geometry;

    for (const density of ["close", "world"] as const) {
      bare.setHeadDensity(density);
      dressed.setHeadDensity(density);
      const head = new Mesh(headOf(bare), material);
      const styled = new Mesh(headOf(dressed), material);
      const colors = styled.geometry.getAttribute("color");
      const ray = new Raycaster();
      const shades = () => ray.intersectObject(styled).filter(({ face }) => face
        && Math.abs(colors.getX(face.a) - sunglasses.r) < 0.001
        && Math.abs(colors.getY(face.a) - sunglasses.g) < 0.001
        && Math.abs(colors.getZ(face.a) - sunglasses.b) < 0.001);

      ray.set(new Vector3(eyeX, eyeY, 2), new Vector3(0, 0, -1));
      const eye = ray.intersectObject(head)[0].point.z;
      const lens = shades();
      expect(lens[0].point.z).toBeGreaterThan(eye);
      expect(lens.at(-1)!.point.z - eye).toBeLessThan(0.02);

      ray.set(new Vector3(2, templeY, templeZ), new Vector3(-1, 0, 0));
      const temple = ray.intersectObject(head)[0].point.x;
      expect(Math.abs(shades()[0].point.x - temple)).toBeLessThan(0.024);
    }

    material.dispose();
    dressed.dispose();
    bare.dispose();
  });

  it.each([
    ["penguin", 0.24, 0.21, 0.0],
    ["pig", 0.24, 0.21, 0.0],
    ["ram", 0.18, 0.18, 0.04],
  ] as const)("%s의 경찰모 띠 아래쪽은 정수리 둘레와 맞물린다", (animal, width, depth, centerZ) => {
    const bare = createCharacter(0, "coat", undefined, animal);
    const dressed = createCharacter(0, "police", undefined, animal);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const band = new Vector3(...new Color("#16213d").toArray());
    const tint = new Vector3();
    const ray = new Raycaster();

    for (const density of ["close", "world"] as const) {
      bare.setHeadDensity(density);
      dressed.setHeadDensity(density);
      const head = new Mesh((joint(bare.root, "neck").children[0] as Mesh).geometry, material);
      const uniform = new Mesh((joint(dressed.root, "neck").children[0] as Mesh).geometry, material);
      const colors = uniform.geometry.getAttribute("color");
      for (const [x, z] of [[width, centerZ], [0, centerZ + depth], [0, centerZ - depth]]) {
        ray.set(new Vector3(x, 2, z), new Vector3(0, -1, 0));
        const scalp = ray.intersectObject(head)[0].point.y;
        const bandHits = ray.intersectObject(uniform).filter(({ face }) =>
          face && tint.fromBufferAttribute(colors, face.a).distanceTo(band) < 0.001);
        expect(bandHits.length, `${animal}/${density} ${x}, ${z}`).toBeGreaterThanOrEqual(2);
        expect(scalp, `${animal}/${density} ${x}, ${z}`).toBeGreaterThan(bandHits.at(-1)!.point.y);
      }
    }

    material.dispose();
    dressed.dispose();
    bare.dispose();
  });

  it.each([
    ["lion", 0.24],
    ["hedgehog", 0.25],
    ["frog", 0.05],
  ] as const)("%s의 중절모와 기자모 밑단은 앞이마에 닿는다", (animal, foreheadZ) => {
    const character = createCharacter(0, "coat", undefined, animal);
    const material = new MeshBasicMaterial({ side: DoubleSide });
    const ray = new Raycaster(new Vector3(0, 2, foreheadZ), new Vector3(0, -1, 0));
    const tint = new Vector3();
    const head = () => new Mesh((joint(character.root, "neck").children[0] as Mesh).geometry, material);
    const outfits = [
      ["mafia", "#1a1d24"],
      ["noir", "#3d4357"],
      ["reporter", "#3a3f4b"],
    ] as const;

    for (const density of ["close", "world"] as const) {
      character.setHeadDensity(density);
      for (const [outfit, color] of outfits) {
        character.applyOutfit("coat");
        const forehead = ray.intersectObject(head())[0].point.y;
        const crown = new Vector3(...new Color(color).toArray());
        character.applyOutfit(outfit);
        const styled = head();
        const colors = styled.geometry.getAttribute("color");
        const hits = ray.intersectObject(styled).filter(({ face }) =>
          face && tint.fromBufferAttribute(colors, face.a).distanceTo(crown) < 0.001);
        expect(hits.length, `${density}/${outfit}`).toBeGreaterThan(0);
        expect(hits.at(-1)!.point.y - forehead, `${density}/${outfit}`).toBeLessThan(0.025);
      }
    }
    material.dispose();
    character.dispose();
  });

  it.each(["parrot", "hedgehog"] as const)("%s은 모자를 벗으면 볏과 가시를 원래대로 되돌린다", (animal) => {
    const character = createCharacter(0, "coat", undefined, animal);
    const head = () => (joint(character.root, "neck").children[0] as Mesh).geometry.getAttribute("position").array;
    for (const density of ["close", "world"] as const) {
      character.setHeadDensity(density);
      const bare = head().slice();
      character.applyOutfit("mafia");
      const hatted = head().slice();
      expect(hatted.subarray(0, bare.length)).not.toEqual(bare);
      character.setFace("happy");
      expect(head()).not.toEqual(hatted);
      character.setFace("base");
      expect(head()).toEqual(hatted);
      character.setNotes([2], { animate: false });
      const underNote = head().slice();
      expect(underNote.subarray(0, bare.length)).toEqual(hatted.subarray(0, bare.length));
      character.setNotes([], { animate: false });
      expect(head()).toEqual(hatted);
      character.applyOutfit("coat");
      expect(head()).toEqual(bare);
      character.setNotes([2], { animate: false });
      expect(head()).toEqual(underNote.subarray(0, bare.length));
      character.setNotes([], { animate: false });
      expect(head()).toEqual(bare);
      character.applyOutfit("mafia");
      expect(head()).toEqual(hatted);
      character.applyOutfit("coat");
    }
    character.dispose();
  });

  it.each(["lion", "hedgehog"] as const)("%s의 접힌 후드는 고개를 돌려도 코트 등판에 붙어 있다", (animal) => {
    const character = createCharacter(0, "coat", undefined, animal);
    const torso = character.bodyMeshes()[0];
    const neck = joint(character.root, "neck");
    const originalHead = (neck.children[0] as Mesh).geometry.getAttribute("position").array.slice();
    const originalTorsoCount = torso.geometry.getAttribute("position").count;
    character.applyOutfit("hood");
    expect((neck.children[0] as Mesh).geometry.getAttribute("position").array).toEqual(originalHead);
    const hood = torso.geometry;
    expect(hood.getAttribute("position").count).toBeGreaterThan(originalTorsoCount);
    character.setSeated(true, false);
    character.setGaze(0.5, 0.2, 0);
    character.update(0.016, 0, false);
    expect(torso.geometry).toBe(hood);
    character.applyOutfit("coat");
    expect(torso.geometry.getAttribute("position").count).toBe(originalTorsoCount);
    character.dispose();
  });

  it("관전 유령은 원래 동물 관절에 반투명을 적용하고 복귀 시 공유 재질을 되돌린다", () => {
    const character = createCharacter(0, "mafia", undefined, "fox");
    const torso = character.bodyMeshes()[0] as Mesh;
    const material = torso.material as MeshStandardMaterial;
    const head = joint(character.root, "neck").children[0] as Mesh;
    character.setSeated(true, false);
    const detail = head.geometry;
    expect(detail.getAttribute("position").count).toBeGreaterThan(detailedAnimalHead("fox").getAttribute("position").count);
    character.setSeated(false, false);
    character.setGhost(true, { animalForm: true, opacity: 0 });
    expect(character.root.getObjectByName("ghost-3d")).toBeUndefined();
    expect(head.geometry).toBe(detail);
    const depths = character.bodyMeshes().map((mesh) => {
      const depth = mesh.getObjectByName("ghost-depth") as Mesh;
      expect(depth.geometry).toBe(mesh.geometry);
      expect(depth.visible).toBe(false);
      expect((depth.material as MeshBasicMaterial).colorWrite).toBe(false);
      return depth;
    });
    character.setOpacity(0.5);
    expect((torso.material as MeshStandardMaterial).opacity).toBeCloseTo(0.5);
    expect((torso.material as MeshStandardMaterial).depthFunc).toBe(EqualDepth);
    expect(depths.every((depth) => depth.visible)).toBe(true);
    character.applyOutfit("police");
    character.bodyMeshes().forEach((mesh, index) => expect(depths[index]!.geometry).toBe(mesh.geometry));
    const disposeGhostMaterial = vi.spyOn(torso.material as MeshStandardMaterial, "dispose");
    expect(torso.visible).toBe(true);
    character.setGhost(false);
    expect(torso.material).toBe(material);
    expect(depths.every((depth) => depth.parent === null)).toBe(true);
    expect(disposeGhostMaterial).toHaveBeenCalledOnce();
    character.dispose();
  });
});

describe("기본 코트 인물 하나 (트레이서)", () => {
  it("node 에서 만들어지고 맵 위 크기는 0.83 이다", () => {
    const c = createCharacter(0, "coat");
    expect(c.root.scale.x).toBeCloseTo(0.83, 6);
    expect(CHAR_SCALE).toBe(0.83);
  });

  it("보이는 메시는 관절 6 + 발밑 원판 1 이다(8 이하)", () => {
    const c = createCharacter(0, "coat");
    const ms = meshes(c.root);
    expect(ms.length).toBeLessThanOrEqual(8);
    expect(c.meshCount()).toBe(ms.length);
    const joints = ms.filter((m) => m !== discOf(c.root));
    expect(joints.length).toBe(6);
    expect(discOf(c.root)).toBeDefined();
  });

  it("고유 재질은 3개 이하이고 인물끼리 병합 재질을 공유한다", () => {
    const a = createCharacter(0, "coat");
    const b = createCharacter(2, "coat");
    const mats = (r: Object3D) => new Set(meshes(r).map((m) => m.material as Material));
    expect(mats(a.root).size).toBeLessThanOrEqual(3);
    const shared = [...mats(a.root)].filter((m) => mats(b.root).has(m));
    expect(shared.length).toBeGreaterThanOrEqual(1);
  });

  it("서 있을 때 머리 꼭대기 높이는 (2.45 + 숨쉬기 y) × 0.83 이다", () => {
    const c = createCharacter(0, "coat");
    const { headY } = c.update(0.016, 0, false);
    expect(Math.abs(headY - 2.45 * 0.83)).toBeLessThanOrEqual(0.02);
  });

  it("걸음 주기는 이동 속도에 비례한다(11 rad/s × MOVE_SPEED / 1.245)", () => {
    expect(WALK_PHASE_RATE).toBeCloseTo((11 * MOVE_SPEED) / 1.245, 9);
  });

  it("걷는 동안 다리가 걸음 위상을 따라 돈다(POSE_BLEND_MS 이상 걸은 뒤 정확한 값)", () => {
    const c = createCharacter(1, "coat");
    const legA = joint(c.root, "legA");
    const dt = 0.016;
    let phase = 0;
    for (let i = 0; i < 10; i++) {
      c.update(dt, i * dt, true);
      phase += dt * WALK_PHASE_RATE;
    }
    expect(10 * dt * 1000).toBeGreaterThanOrEqual(POSE_BLEND_MS);
    expect(legA.rotation.x).toBeCloseTo(-Math.sin(phase) * 0.6, 6);
    expect(joint(c.root, "legB").rotation.x).toBeCloseTo(Math.sin(phase) * 0.6, 6);
  });

  it("멈추면 걷기 자세를 풀고 서 있는 자세로 돌아온다(POSE_BLEND_MS 이상 지난 뒤 정확히 0)", () => {
    const c = createCharacter(1, "coat");
    for (let i = 0; i < 10; i++) c.update(0.016, i * 0.016, true);
    for (let i = 0; i < 10; i++) c.update(0.016, 0.2 + i * 0.016, false);
    expect(joint(c.root, "legA").rotation.x).toBe(0);
  });

  it("setYaw 는 root 를 돌린다", () => {
    const c = createCharacter(0, "coat");
    c.setYaw(1.2);
    expect(c.root.rotation.y).toBe(1.2);
  });

  it("여덟 좌석은 서로 다른 인물을 쓰고 범위 밖 번호는 순환한다", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map(figForSeat)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(figForSeat(8)).toBe(0);
    expect(figForSeat(-1)).toBe(7);
  });

  it("characterKit.create 가 렌더러가 쓰는 모양을 준다", () => {
    const h = characterKit.create(3, "coat");
    expect(typeof h.update).toBe("function");
    expect(typeof h.setYaw).toBe("function");
    expect(h.root.scale.x).toBeCloseTo(0.83, 6);
  });

  it("여덟 인물 모두 어느 쪽 메시도 그림자를 던지지 않는다", () => {
    for (let i = 0; i < FIGS.length; i++) {
      const c = createCharacter(i, "coat");
      for (const m of meshes(c.root, false)) expect(m.castShadow).toBe(false);
    }
  });

  it("발밑 원판은 반지름 0.42, 검정 불투명도 0.3 이고 그림자를 던지지 않는다", () => {
    const c = createCharacter(0, "coat");
    const d = discOf(c.root) as Mesh;
    const mat = d.material as Material & { color: { getHex(): number }; opacity: number; transparent: boolean; depthWrite: boolean };
    expect(mat.color.getHex()).toBe(0x000000);
    expect(mat.opacity).toBe(0.3);
    expect(mat.transparent).toBe(true);
    expect(mat.depthWrite).toBe(false);
    expect(d.castShadow).toBe(false);
    expect((c.root as Group).children.includes(d)).toBe(true);
  });
});

// ---------- Task 2: 의상 9종·모자/잘린 머리카락·귀·장신구·소품·표정 병합 캐시·어둡게·해제 ----------

const OUTFIT_IDS = Object.keys(OUTFITS) as OutfitId[];
/** 병합 재질을 쓰는 관절 메시(투명 조각·원판 제외) */
function jointMeshes(root: Object3D): Mesh[] {
  return meshes(root).filter((m) => (m.material as MeshStandardMaterial).vertexColors === true);
}
function headMesh(c: WorldCharacter): Mesh {
  const m = joint(c.root, "neck").children.find((x) => (x as Mesh).isMesh);
  if (!m) throw new Error("머리 메시 없음");
  return m as Mesh;
}
function armMesh(c: WorldCharacter, name: "armA" | "armB"): Mesh {
  const m = joint(c.root, name).children.find((x) => (x as Mesh).isMesh);
  if (!m) throw new Error(`${name} 메시 없음`);
  return m as Mesh;
}
function vcount(g: BufferGeometry): number {
  return g.getAttribute("position").count;
}
/** 정점 색이 hex와 같은 정점 번호 */
function colorVertices(g: BufferGeometry, hex: string): number[] {
  const c = new Color(hex);
  const a = g.getAttribute("color");
  const vertices: number[] = [];
  for (let i = 0; i < a.count; i++) {
    if (Math.abs(a.getX(i) - c.r) < 1e-4 && Math.abs(a.getY(i) - c.g) < 1e-4 && Math.abs(a.getZ(i) - c.b) < 1e-4) vertices.push(i);
  }
  return vertices;
}
function countColor(g: BufferGeometry, hex: string): number {
  return colorVertices(g, hex).length;
}

describe("의상 9종", () => {
  it("의상을 9종 각각으로 바꿔도 관절 메시는 6 그대로이고 전체 메시는 8 이하이다", () => {
    const c = createCharacter(0, "coat");
    for (const id of OUTFIT_IDS) {
      c.applyOutfit(id);
      expect(jointMeshes(c.root).length).toBe(6);
      expect(c.meshCount()).toBeLessThanOrEqual(8);
    }
  });

  it("모자 의상이면 머리카락 정수리를 빼고 잘린 벌(hatHair)로 바꾼다", () => {
    const c = createCharacter(0, "coat");
    const hair = FIGS[0].hair;
    const topOfHair = (): number => {
      const head = headMesh(c).geometry;
      const vertices = colorVertices(head, hair);
      expect(vertices.length).toBeGreaterThan(0);
      const positions = head.getAttribute("position");
      return Math.max(...vertices.map((i) => positions.getY(i)));
    };
    const bareTop = topOfHair();
    c.applyOutfit("police");
    expect(topOfHair()).toBeLessThan(bareTop - 0.15);
    expect(countColor(headMesh(c).geometry, "#2a4372")).toBeGreaterThan(0);
  });

  it("후드는 머리카락 그대로이고 귀는 빠진다", () => {
    const c = createCharacter(0, "coat");
    const hairShape = (head: BufferGeometry): number[][] => {
      const positions = head.getAttribute("position");
      return colorVertices(head, FIGS[0].hair).map((i) => [positions.getX(i), positions.getY(i), positions.getZ(i)]);
    };
    const bare = headMesh(c).geometry;
    const bareHair = hairShape(bare);
    const bareSkin = countColor(bare, SKIN);
    expect(countColor(bare, "#d79078")).toBeGreaterThan(0);
    c.applyOutfit("hood");
    const hood = headMesh(c).geometry;
    expect(hairShape(hood)).toEqual(bareHair);
    expect(countColor(hood, SKIN)).toBeLessThan(bareSkin);
    expect(countColor(hood, "#d79078")).toBe(0);
    expect(countColor(hood, "#5a5f6c")).toBeGreaterThan(0);
  });

  it("단발 인물은 자신의 머리 모양을 쓰는 의상에서 귀가 없다", () => {
    const hood = createCharacter(0, "hood");
    const skinWithoutEars = countColor(headMesh(hood).geometry, SKIN);
    expect(skinWithoutEars).toBeGreaterThan(0);
    const c = createCharacter(2, "coat");
    for (const id of OUTFIT_IDS.filter((id) => id !== "mafia")) {
      c.applyOutfit(id);
      expect(countColor(headMesh(c).geometry, SKIN)).toBe(skinWithoutEars);
      expect(countColor(headMesh(c).geometry, "#d79078")).toBe(0);
    }
  });

  it("모든 좌석이 같은 마피아 얼굴과 선글라스를 쓰고, 코트로 돌아가면 원래 얼굴을 되찾는다", () => {
    const reference = createCharacter(3, "mafia");
    const expected = headMesh(reference).geometry;
    for (const seat of FIGS.keys()) {
      const actor = createCharacter(seat, "coat");
      const original = headMesh(actor).geometry;
      const hairCount = countColor(original, FIGS[seat]!.hair);
      actor.applyOutfit("mafia");
      const actual = headMesh(actor).geometry;
      for (const attribute of ["position", "color"]) {
        const values = actual.getAttribute(attribute).array;
        const target = expected.getAttribute(attribute).array;
        expect(values.length).toBe(target.length);
        expect(values.every((value, index) => value === target[index])).toBe(true);
      }
      expect(countColor(actual, "#14161c")).toBeGreaterThan(0);
      actor.applyOutfit("coat");
      expect(countColor(headMesh(actor).geometry, FIGS[seat]!.hair)).toBe(hairCount);
      expect(countColor(headMesh(actor).geometry, "#14161c")).toBe(0);
      actor.dispose();
    }
    reference.dispose();
  });

  it("인물 기본 모자(도윤·하은)는 기본 코트에서도 쓴다", () => {
    const dark = createCharacter(3, "coat");
    expect(countColor(headMesh(dark).geometry, "#3d4357")).toBeGreaterThan(0);
    const plain = createCharacter(0, "coat");
    expect(countColor(headMesh(plain).geometry, "#3d4357")).toBe(0);
  });

  it("마피아는 선글라스, 어르신은 수염·흰 머리 색, 후드는 장갑 손 색이다", () => {
    const c = createCharacter(0, "coat");
    expect(countColor(headMesh(c).geometry, "#14161c")).toBe(0);
    const baseHairCount = countColor(headMesh(c).geometry, FIGS[0].hair);
    expect(baseHairCount).toBeGreaterThan(0);
    c.applyOutfit("mafia");
    expect(countColor(headMesh(c).geometry, "#14161c")).toBeGreaterThan(0);
    c.applyOutfit("elder");
    expect(countColor(headMesh(c).geometry, "#e6e8ee")).toBeGreaterThan(0);
    expect(countColor(headMesh(c).geometry, OUTFITS.elder.hair!)).toBe(baseHairCount);
    expect(countColor(headMesh(c).geometry, FIGS[0].hair)).toBe(0);
    c.applyOutfit("hood");
    expect(countColor(armMesh(c, "armA").geometry, OUTFITS.hood.glove!)).toBeGreaterThan(0);
    expect(countColor(armMesh(c, "armA").geometry, SKIN)).toBe(0);
    c.applyOutfit("coat");
    expect(countColor(armMesh(c, "armA").geometry, OUTFITS.hood.glove!)).toBe(0);
    expect(countColor(armMesh(c, "armA").geometry, SKIN)).toBeGreaterThan(0);
  });

  it("소품은 오른팔 메시에 병합되고, 돋보기 유리만 투명 조각으로 따로 둔다", () => {
    const c = createCharacter(0, "coat");
    const plain = vcount(armMesh(c, "armB").geometry);
    c.applyOutfit("reporter");
    expect(vcount(armMesh(c, "armB").geometry)).toBeGreaterThan(plain);
    expect(c.meshCount()).toBe(7);
    c.applyOutfit("detective");
    expect(vcount(armMesh(c, "armB").geometry)).toBeGreaterThan(plain);
    expect(c.meshCount()).toBe(8);
    const glass = meshes(c.root).filter((m) => (m.material as Material).transparent && (m.material as MeshStandardMaterial).vertexColors !== true && !(m.geometry instanceof CircleGeometry && (m.geometry as CircleGeometry).parameters.radius === 0.42));
    expect(glass.length).toBe(1);
    c.applyOutfit("coat");
    expect(c.meshCount()).toBe(7);
  });

  it("넥타이가 없는 의상(의사)은 인물 넥타이 색이 몸통에 없다", () => {
    const c = createCharacter(0, "coat");
    const torso = joint(c.root, "body").children.find((x) => (x as Mesh).isMesh) as Mesh;
    expect(countColor(torso.geometry, FIGS[0].tie)).toBeGreaterThan(0);
    c.applyOutfit("doctor");
    expect(countColor(torso.geometry, FIGS[0].tie)).toBe(0);
  });
});

describe("표정 병합 캐시", () => {
  it("표정을 바꾸면 머리 병합 지오메트리가 바뀌고 같은 (의상, 표정)으로 돌아오면 같은 객체를 다시 쓴다", () => {
    const c = createCharacter(0, "coat");
    const mesh = headMesh(c);
    const base = mesh.geometry;
    const seen = new Set<BufferGeometry>([base]);
    for (const f of FACE_IDS.filter((x) => x !== "base")) {
      c.setFace(f);
      expect(mesh.geometry === base).toBe(false);
      seen.add(mesh.geometry);
    }
    expect(seen.size).toBe(FACE_IDS.length);
    c.setFace("base");
    expect(mesh.geometry === base).toBe(true);
    c.setFace("happy");
    expect(seen.has(mesh.geometry)).toBe(true);
  });

  it("표정을 바꿔도 다른 관절 지오메트리는 그대로이고 메시 수는 늘지 않는다", () => {
    const c = createCharacter(1, "coat");
    const arm = armMesh(c, "armA").geometry;
    const before = c.meshCount();
    c.setFace("angry");
    expect(armMesh(c, "armA").geometry === arm).toBe(true);
    expect(c.meshCount()).toBe(before);
  });

  it("의상을 바꿨다 돌아오면 이전 의상 지오메트리는 해제되어 새로 만들고 개수는 그대로이다 (10-04, 최근 의상 하나만 남김)", () => {
    const c = createCharacter(1, "coat");
    const torso = joint(c.root, "body").children.find((x) => (x as Mesh).isMesh) as Mesh;
    const g0 = torso.geometry;
    const n0 = c.ownedGeometryCount();
    c.applyOutfit("police");
    expect(torso.geometry === g0).toBe(false);
    c.applyOutfit("coat");
    expect(torso.geometry === g0).toBe(false); // 처음 의상의 병합은 police 로 바꿀 때 해제됐다
    expect(c.ownedGeometryCount()).toBe(n0);
  });

  it("모르는 표정 이름은 기본 표정으로 받는다", () => {
    const c = createCharacter(1, "coat");
    const base = headMesh(c).geometry;
    c.setFace("nope");
    expect(headMesh(c).geometry === base).toBe(true);
  });
});

describe("끊긴 사람 표시 setDim", () => {
  function snapshot(c: WorldCharacter): Float32Array[] {
    return jointMeshes(c.root).map((m) => Float32Array.from(m.geometry.getAttribute("color").array as Float32Array));
  }
  function lum(r: number, g: number, b: number): number {
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  }

  it("켜면 모든 관절 정점이 회색조이고 밝기는 원래 휘도 × 0.6 이다", () => {
    const c = createCharacter(0, "coat");
    const before = snapshot(c);
    c.setDim(true);
    const ms = jointMeshes(c.root);
    let grayBad = 0;
    let lumBad = 0;
    ms.forEach((m, k) => {
      const a = m.geometry.getAttribute("color").array as Float32Array;
      for (let i = 0; i < a.length; i += 3) {
        if (Math.abs(a[i] - a[i + 1]) > 1e-6 || Math.abs(a[i + 1] - a[i + 2]) > 1e-6) grayBad++;
        if (Math.abs(a[i] - lum(before[k][i], before[k][i + 1], before[k][i + 2]) * 0.6) > 0.01) lumBad++;
      }
    });
    expect(grayBad).toBe(0);
    expect(lumBad).toBe(0);
  });

  it("투명하게 만들지 않고 공유 재질과 다른 캐릭터의 색을 바꾸지 않는다", () => {
    const a = createCharacter(0, "coat");
    const b = createCharacter(1, "coat");
    const bBefore = snapshot(b);
    a.setDim(true);
    const mat = jointMeshes(a.root)[0].material as MeshStandardMaterial;
    expect(mat.transparent).toBe(false);
    expect(mat.opacity).toBe(1);
    expect(jointMeshes(b.root)[0].material === mat).toBe(true);
    const bAfter = snapshot(b);
    let diff = 0;
    bBefore.forEach((arr, k) => arr.forEach((v, i) => (v === bAfter[k][i] ? 0 : diff++)));
    expect(diff).toBe(0);
  });

  it("켜고 끄기를 왕복해도 원래 색이 그대로 돌아온다", () => {
    const c = createCharacter(2, "coat");
    const before = snapshot(c);
    for (let n = 0; n < 5; n++) {
      c.setDim(true);
      c.setDim(false);
    }
    const after = snapshot(c);
    let diff = 0;
    before.forEach((arr, k) => arr.forEach((v, i) => (v === after[k][i] ? 0 : diff++)));
    expect(diff).toBe(0);
  });

  it("어두운 채로 의상을 바꿔도 새 병합이 어둡고, 끄면 새 의상 원래 색이 된다", () => {
    const c = createCharacter(0, "coat");
    c.setDim(true);
    c.applyOutfit("police");
    const a = headMesh(c).geometry.getAttribute("color").array as Float32Array;
    let grayBad = 0;
    for (let i = 0; i < a.length; i += 3) if (Math.abs(a[i] - a[i + 1]) > 1e-6 || Math.abs(a[i + 1] - a[i + 2]) > 1e-6) grayBad++;
    expect(grayBad).toBe(0);
    c.setDim(false);
    expect(countColor(headMesh(c).geometry, "#2a4372")).toBeGreaterThan(0);
  });
});

describe("해제 dispose", () => {
  it("만든 지오메트리를 모두 해제하고 공유 재질·원판은 해제하지 않는다", () => {
    const geoSpy = vi.spyOn(BufferGeometry.prototype, "dispose");
    const matSpy = vi.spyOn(MeshStandardMaterial.prototype, "dispose");
    try {
      const c = createCharacter(0, "coat");
      const seen = new Set<BufferGeometry>();
      const collect = () => {
        for (const m of meshes(c.root, false)) if (m !== discOf(c.root)) seen.add(m.geometry);
      };
      collect();
      for (const id of ["police", "detective", "hood", "coat"] as OutfitId[]) {
        c.applyOutfit(id);
        collect();
      }
      for (const f of ["happy", "dead"]) {
        c.setFace(f);
        collect();
      }
      c.setDim(true);
      // 의상을 바꿀 때 이전 의상 것은 이미 해제됐다 — 호출 기록을 지우지 않고 전체 생애에서 만든 것이 모두 해제됐는지 본다
      c.dispose();
      const disposed = new Set(geoSpy.mock.contexts as BufferGeometry[]);
      let missing = 0;
      for (const g of seen) if (!disposed.has(g)) missing++;
      expect(missing).toBe(0);
      expect(geoSpy.mock.calls.length).toBe(seen.size);
      expect(matSpy.mock.calls.length).toBe(0);
    } finally {
      geoSpy.mockRestore();
      matSpy.mockRestore();
    }
  });
});

// ---------- Task 3: 동작 9종 키프레임·걷기 시작이 동작을 끊음·표정 연동 ----------

/** 원문 emotePose 를 그대로 옮긴 기준 구현(smoothstep k = l²(3 − 2l)). t 는 동작 시작 뒤 경과 시간 */
function refEmote(id: EmoteId, t0: number, base: Record<string, number>): Record<string, number> | null {
  const d = EMOTES[id];
  const n = d.frames.length;
  const last = n * d.cycles - 1;
  const total = n * d.seg * d.cycles;
  if (t0 > total + d.hold) return null;
  const t = Math.min(t0, total);
  const idx = Math.min(Math.floor(t / d.seg), last);
  const local = Math.min(1, (t - idx * d.seg) / d.seg);
  const fa = d.frames[idx % n];
  const fb = idx >= last ? fa : d.frames[(idx + 1) % n];
  const k = local * local * (3 - 2 * local);
  const out: Record<string, number> = {};
  for (const key of EMOTE_KEYS) {
    const a = typeof fa[key] === "number" ? (fa[key] as number) : base[key];
    const b = typeof fb[key] === "number" ? (fb[key] as number) : base[key];
    out[key] = a + (b - a) * k;
  }
  return out;
}
function idleBase(figIndex: number): Record<string, number> {
  return { aAx: 0, aAz: 0.12, aBx: 0, aBz: -0.12, fA: 0, fB: 0, lA: 0, lB: 0, hx: 0, hy: 0, hz: 0, y: Math.sin(FIGS[figIndex].name.length) * 0.012, s: 1, ry: 0 };
}
/** 관절에 적용된 자세를 원문 applyPose 의 대응으로 읽는다 */
function readPose(c: WorldCharacter): Record<string, number> {
  const armA = joint(c.root, "armA");
  const armB = joint(c.root, "armB");
  const neck = joint(c.root, "neck");
  const body = joint(c.root, "body");
  return {
    aAx: armA.rotation.x,
    aAz: armA.rotation.z,
    aBx: armB.rotation.x,
    aBz: armB.rotation.z,
    fA: armA.position.z,
    fB: armB.position.z,
    lA: joint(c.root, "legA").rotation.x,
    lB: joint(c.root, "legB").rotation.x,
    hx: neck.rotation.x,
    hy: neck.rotation.y,
    hz: neck.rotation.z,
    y: body.position.y,
    s: body.scale.y,
    ry: body.rotation.y,
  };
}

describe("동작 9종", () => {
  it("동작 이름 9개와 키프레임 키는 EMOTE_KEYS 안이다", () => {
    expect(Object.keys(EMOTES).join(",")).toBe("throat,deny,clap,cry,handshake,point,praise,surprise,dance");
    let bad = 0;
    for (const d of Object.values(EMOTES)) for (const f of d.frames) for (const [k, v] of Object.entries(f)) if (typeof v === "number" && !(EMOTE_KEYS as readonly string[]).includes(k)) bad++;
    expect(bad).toBe(0);
  });

  it("박수는 팔을 앞으로 들고(−1.2 ~ −1.25) 웃는 얼굴이 되며 총 길이 뒤 기본 자세로 돌아간다", () => {
    const c = createCharacter(0, "coat");
    const ref = createCharacter(0, "coat");
    ref.setFace("happy");
    const baseFace = vcount(headMesh(c).geometry);
    c.playEmote("clap");
    c.update(0.016, 0, false);
    expect(readPose(c).aAx).toBeLessThan(-1.19);
    expect(readPose(c).aAx).toBeGreaterThan(-1.26);
    expect(vcount(headMesh(c).geometry)).toBe(vcount(headMesh(ref).geometry));
    expect(vcount(headMesh(c).geometry)).not.toBe(baseFace);
    const total = 2 * 0.16 * 4 + 0;
    let t = 0.016;
    while (t <= total + 0.05) {
      t += 0.016;
      c.update(0.016, t, false);
    }
    expect(readPose(c).aAx).toBe(0);
    expect(vcount(headMesh(c).geometry)).toBe(baseFace);
  });

  it("나 아니야 중 걷기 시작하면 동작이 끊기고 다음 프레임부터 걷기·서기 자세이다", () => {
    const c = createCharacter(0, "coat");
    c.playEmote("deny");
    c.update(0.016, 0, false);
    expect(readPose(c).aAx).toBeCloseTo(-1.5, 1);
    c.update(0.016, 0.016, true);
    expect(Math.abs(readPose(c).aAx)).toBeLessThan(0.5);
    // 걷기→서기도 POSE_BLEND_MS 에 걸쳐 섞이므로(결정 0059) 멈춘 바로 다음 프레임이 아니라 섞기가 끝난 뒤 서 있는 자세를 기대한다
    for (let i = 0; i < 10; i++) c.update(0.016, 0.032 + i * 0.016, false);
    expect(readPose(c).aAx).toBe(0);
    expect(readPose(c).hy).toBe(0);
  });

  it("보간은 원문 smoothstep 과 1e-9 안에서 같다(9종 × 여러 시각, 홀드·끝 포함)", () => {
    const ids = Object.keys(EMOTES) as EmoteId[];
    let worst = 0;
    let nulls = 0;
    for (const id of ids) {
      const d = EMOTES[id];
      const total = d.frames.length * d.seg * d.cycles;
      for (const t of [0.04, 0.09, 0.13, d.seg * 0.5, d.seg * 1.25, d.seg * 1.9, total * 0.5, total - 0.01, total + d.hold * 0.5, total + d.hold + 0.2]) {
        const c = createCharacter(0, "coat");
        c.playEmote(id);
        c.update(t, 0, false);
        const want = refEmote(id, t, idleBase(0));
        const got = readPose(c);
        if (!want) {
          nulls++;
          for (const k of Object.keys(got)) worst = Math.max(worst, Math.abs(got[k] - idleBase(0)[k]));
          continue;
        }
        for (const k of EMOTE_KEYS) worst = Math.max(worst, Math.abs(got[k] - want[k]));
      }
    }
    expect(nulls).toBeGreaterThan(0);
    expect(worst).toBeLessThan(1e-9);
  });

  it("동작이 끝난 뒤에는 표정도 기본으로 돌아가고, 몸 비틀기·찌그러짐도 풀린다", () => {
    const c = createCharacter(0, "coat");
    const base = headMesh(c).geometry;
    c.setFace("surprise");
    const surprised = headMesh(c).geometry;
    c.setFace("base");
    expect(surprised).not.toBe(base);
    c.playEmote("surprise");
    c.update(0.1, 0, false);
    expect(headMesh(c).geometry).toBe(surprised);
    c.update(3, 3, false);
    expect(headMesh(c).geometry).toBe(base);
    expect(readPose(c).s).toBe(1);
    expect(readPose(c).ry).toBe(0);
  });

  it("모르는 동작 이름은 무시하고 서 있는 자세를 유지한다", () => {
    const c = createCharacter(0, "coat");
    c.playEmote("nope" as EmoteId);
    c.update(0.1, 0, false);
    expect(readPose(c).aAx).toBe(0);
  });

  it("서 있는 동안 바깥에서 정한 표정은 자세가 바뀌지 않는 한 유지된다", () => {
    const c = createCharacter(0, "coat");
    c.setFace("angry");
    const angry = headMesh(c).geometry;
    for (let i = 0; i < 5; i++) c.update(0.016, i * 0.016, false);
    expect(headMesh(c).geometry === angry).toBe(true);
  });
});

describe("자세 섞기 (결정 0059)", () => {
  const walkLegA = (phase: number): number => -Math.sin(phase) * 0.6;

  it("POSE_BLEND_MS 는 100 이상 150 이하다", () => {
    expect(POSE_BLEND_MS).toBeGreaterThanOrEqual(100);
    expect(POSE_BLEND_MS).toBeLessThanOrEqual(150);
  });

  it("서 있던 캐릭터가 한 프레임 움직이면 걷기 자세의 0 초과 1 미만 비율이다(한 번에 걷기 자세가 되지 않는다)", () => {
    const c = createCharacter(1, "coat");
    const dt = 0.016;
    c.update(dt, 0, true);
    const full = walkLegA(dt * WALK_PHASE_RATE);
    const ratio = joint(c.root, "legA").rotation.x / full;
    expect(ratio).toBeGreaterThan(0);
    expect(ratio).toBeLessThan(1);
  });

  it("걷다가 멈춘 첫 프레임에는 다리가 아직 0 이 아니고, POSE_BLEND_MS 이상 지나면 정확히 0 이다", () => {
    const c = createCharacter(1, "coat");
    for (let i = 0; i < 10; i++) c.update(0.016, i * 0.016, true);
    c.update(0.016, 0.2, false);
    expect(joint(c.root, "legA").rotation.x).not.toBe(0);
    for (let i = 1; i <= 10; i++) c.update(0.016, 0.2 + i * 0.016, false);
    expect(joint(c.root, "legA").rotation.x).toBe(0);
  });

  it("섞기 비율 0 은 서 있는 자세, 1 은 걷기 자세 그대로다(보간 반올림 오차 없음)", () => {
    const idle = createCharacter(1, "coat");
    const never = createCharacter(1, "coat");
    idle.update(0.016, 0.5, false);
    never.update(0.016, 0.5, false);
    expect(readPose(idle)).toEqual(readPose(never)); // 한 번도 걷지 않은 캐릭터는 서 있는 자세 그대로
    expect(readPose(idle).aAx).toBe(0);
    const c = createCharacter(1, "coat");
    let phase = 0;
    for (let i = 0; i < 12; i++) {
      c.update(0.016, i * 0.016, true);
      phase += 0.016 * WALK_PHASE_RATE;
    }
    expect(joint(c.root, "legA").rotation.x).toBe(walkLegA(phase));
    expect(readPose(c).aAx).toBe(Math.sin(phase) * 0.5);
  });

  it("머리 꼭대기 높이는 섞인 자세의 y 로 계산된다", () => {
    const c = createCharacter(1, "coat");
    const dt = 0.016;
    const r = c.update(dt, 0, true);
    const walkY = Math.abs(Math.cos(dt * WALK_PHASE_RATE)) * 0.06;
    const idleY = Math.sin(0 * 2 + FIGS[1]!.name.length) * 0.012;
    const k = (dt * 1000) / POSE_BLEND_MS;
    expect(r.headY).toBeCloseTo((2.45 + idleY + (walkY - idleY) * k) * CHAR_SCALE, 9);
  });
});

// ---------- 08-10 Task 1: 유령 setGhost (GHOST-01) ----------

describe("유령 setGhost (GHOST-01, 3D 유령 없이 대체 몸)", () => {
  beforeEach(() => {
    setGhostArt(null);
  });
  afterEach(() => {
    setGhostArt(true);
  });
  /** 관절 메시(병합 재질 또는 유령 복제 재질)만 — 원판·고리는 vertexColors 가 없다 */
  function bodyMeshes(root: Object3D): Mesh[] {
    return meshes(root).filter((m) => (m.material as MeshStandardMaterial).vertexColors === true);
  }
  const matOf = (m: Mesh): MeshStandardMaterial => m.material as MeshStandardMaterial;

  it("켜면 그 캐릭터 관절 메시만 복제 재질(transparent, opacity 0.6, depthWrite false)을 쓰고 다른 캐릭터와 공유 재질은 그대로다", () => {
    const a = createCharacter(0, "coat");
    const b = createCharacter(1, "coat");
    const shared = matOf(bodyMeshes(a.root)[0]);
    a.setGhost(true);
    const aMeshes = bodyMeshes(a.root);
    expect(aMeshes).toHaveLength(6);
    for (const m of aMeshes) {
      expect(matOf(m)).not.toBe(shared);
      expect(matOf(m).transparent).toBe(true);
      expect(matOf(m).opacity).toBeCloseTo(0.6, 9);
      expect(matOf(m).depthWrite).toBe(false);
      expect(matOf(m).vertexColors).toBe(true);
    }
    // 여섯 관절이 복제 재질 하나를 함께 쓴다
    expect(new Set(aMeshes.map((m) => matOf(m))).size).toBe(1);
    // B 는 그대로, 공유 재질도 그대로
    for (const m of bodyMeshes(b.root)) expect(matOf(m)).toBe(shared);
    expect(shared.transparent).toBe(false);
    expect(shared.opacity).toBe(1);
    expect(shared.depthWrite).toBe(true);
  });

  it("켜면 발밑 그림자 원판이 숨고, 끄면 다시 보인다", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    expect(discOf(c.root)).toBeUndefined();
    c.setGhost(false);
    expect(discOf(c.root)).toBeDefined();
  });

  it("setOpacity 는 유령일 때만 복제 재질의 불투명도를 바꾼다", () => {
    const c = createCharacter(0, "coat");
    const shared = matOf(bodyMeshes(c.root)[0]);
    c.setOpacity(0.3); // 유령이 아니면 효과 없음
    expect(shared.opacity).toBe(1);
    expect(matOf(bodyMeshes(c.root)[0])).toBe(shared);
    c.setGhost(true, { opacity: 0.5 });
    expect(matOf(bodyMeshes(c.root)[0]).opacity).toBeCloseTo(0.5, 9);
    c.setOpacity(0.3);
    for (const m of bodyMeshes(c.root)) expect(matOf(m).opacity).toBeCloseTo(0.3, 9);
    expect(shared.opacity).toBe(1);
  });

  it("끄면 관절이 공유 재질로 돌아오고 복제 재질은 정확히 한 번 dispose 된다", () => {
    const spy = vi.spyOn(MeshStandardMaterial.prototype, "dispose");
    try {
      const other = createCharacter(1, "coat");
      const shared = matOf(bodyMeshes(other.root)[0]);
      const c = createCharacter(0, "coat");
      c.setGhost(true);
      const clone = matOf(bodyMeshes(c.root)[0]);
      spy.mockClear();
      c.setGhost(false);
      for (const m of bodyMeshes(c.root)) expect(matOf(m)).toBe(shared);
      expect(spy.mock.contexts).toEqual([clone]);
      expect(shared.transparent).toBe(false);
    } finally {
      spy.mockRestore();
    }
  });

  it("켜기를 두 번 해도 복제 재질은 하나(누수 없음)이고, 왕복 반복 뒤에도 dispose 횟수가 켠 횟수와 같다", () => {
    const spy = vi.spyOn(MeshStandardMaterial.prototype, "dispose");
    try {
      const c = createCharacter(0, "coat");
      c.setGhost(true);
      const first = matOf(bodyMeshes(c.root)[0]);
      c.setGhost(true);
      expect(matOf(bodyMeshes(c.root)[0])).toBe(first);
      expect(spy).not.toHaveBeenCalled();
      c.setGhost(false);
      for (let n = 0; n < 4; n++) {
        c.setGhost(true);
        c.setGhost(false);
      }
      expect(spy).toHaveBeenCalledTimes(5);
      c.setGhost(false); // 이미 꺼져 있으면 아무것도 하지 않는다
      expect(spy).toHaveBeenCalledTimes(5);
    } finally {
      spy.mockRestore();
    }
  });

  it("유령인 채 dispose 하면 복제 재질도 해제하고, 이후 setGhost 는 무시한다", () => {
    const spy = vi.spyOn(MeshStandardMaterial.prototype, "dispose");
    try {
      const c = createCharacter(0, "coat");
      c.setGhost(true);
      const clone = matOf(bodyMeshes(c.root)[0]);
      spy.mockClear();
      c.dispose();
      expect(spy.mock.contexts).toEqual([clone]);
      c.setGhost(true); // 해제 뒤에는 무시
      c.setGhost(false);
      expect(spy).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it("유령이어도 setDim 의 색 칠하기(paint)는 그대로 동작하고, 의상을 바꿔도 복제 재질을 유지한다", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    c.setDim(true);
    const a = bodyMeshes(c.root)[0].geometry.getAttribute("color").array as Float32Array;
    for (let i = 0; i < a.length; i += 3) {
      expect(Math.abs(a[i] - a[i + 1])).toBeLessThan(1e-6);
      expect(Math.abs(a[i + 1] - a[i + 2])).toBeLessThan(1e-6);
    }
    const clone = matOf(bodyMeshes(c.root)[0]);
    c.applyOutfit("police");
    c.setFace("happy");
    for (const m of bodyMeshes(c.root)) expect(matOf(m)).toBe(clone);
    c.setDim(false);
  });
});

// ---------- 18.1-17 → 결정 0084: 3D 유령 ----------

describe("3D 유령 (0083-2, 0084)", () => {
  const ghostOf = (root: Object3D): Object3D | undefined => root.children.find((o) => o.name === "ghost-3d");
  const bodyOf = (root: Object3D): Mesh => ghostOf(root)!.getObjectByName("ghost-body") as Mesh;
  const matOf = (root: Object3D): MeshStandardMaterial => bodyOf(root).material as MeshStandardMaterial;
  const shown = (root: Object3D): Mesh[] => jointMeshes(joint(root, "body"));

  beforeEach(() => {
    setGhostArt(true);
  });
  afterEach(() => {
    setGhostArt(true);
  });

  it("켜면 관절 메시가 모두 안 보이고 원판이 숨고 3D 유령 묶음 하나가 선다(높이 약 2.45 × 0.75, 발밑 0)", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    expect(shown(c.root)).toHaveLength(0);
    expect(discOf(c.root)).toBeUndefined();
    const g = ghostOf(c.root)!;
    expect(g).toBeDefined();
    expect(g.visible).toBe(true);
    c.root.updateMatrixWorld(true);
    const box = new Box3().setFromObject(g);
    expect(box.min.y / CHAR_SCALE).toBeCloseTo(0, 1);
    expect(box.max.y / CHAR_SCALE).toBeCloseTo(2.45 * 0.75, 1); // D-20: 산 캐릭터의 75%
    expect(c.meshCount()).toBe(11); // 3D 유령의 메시(몸·눈 막대 4·입·볼 2·팔 2·후광)
  });

  it("전부 불투명이다(기본 불투명도 1, transparent 거짓)", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    ghostOf(c.root)!.traverse((o) => {
      const m = (o as Mesh).material as MeshStandardMaterial | undefined;
      if (m) {
        expect(m.transparent).toBe(false);
        expect(m.opacity).toBe(1);
      }
    });
  });

  it("opts 의 opacity 는 1 미만일 때만 투명으로 바꾸고 tint 는 몸 색에 곱한다", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    const full = matOf(c.root).color.r;
    c.setGhost(true, { opacity: 0.5, tint: 0.6 });
    expect(matOf(c.root).transparent).toBe(true);
    expect(matOf(c.root).opacity).toBeCloseTo(0.5, 9);
    expect(matOf(c.root).color.r).toBeCloseTo(full * 0.6, 6);
    c.setGhost(true, { opacity: 1 });
    expect(matOf(c.root).transparent).toBe(false);
  });

  it("setOpacity 는 유령일 때 불투명도를 바꾸고, 유령이 아니면 무시한다", () => {
    const c = createCharacter(0, "coat");
    c.setOpacity(0.3);
    expect(ghostOf(c.root)).toBeUndefined();
    c.setGhost(true);
    c.setOpacity(0.3);
    expect(matOf(c.root).opacity).toBeCloseTo(0.3, 9);
  });

  it("끄면 유령이 숨고 몸·원판이 돌아오며, 켜고 끄기를 되풀이해도 유령 묶음은 하나다", () => {
    const c = createCharacter(0, "coat");
    for (let n = 0; n < 3; n++) {
      c.setGhost(true);
      c.setGhost(false);
    }
    c.setGhost(true);
    expect(c.root.children.filter((o) => o.name === "ghost-3d")).toHaveLength(1);
    c.setGhost(false);
    expect(ghostOf(c.root)!.visible).toBe(false);
    expect(shown(c.root)).toHaveLength(6);
    expect(discOf(c.root)).toBeDefined();
  });

  it("dispose 가 유령의 지오메트리·재질을 해제한다", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    const geoSpy = vi.spyOn(bodyOf(c.root).geometry, "dispose");
    const matSpy = vi.spyOn(matOf(c.root), "dispose");
    c.dispose();
    expect(geoSpy).toHaveBeenCalledTimes(1);
    expect(matSpy).toHaveBeenCalledTimes(1);
  });

  it("유령일 때 update 의 headY 는 자세와 무관하게 2.45 × CHAR_SCALE × 0.75 다(D-20)", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    c.playEmote("surprise");
    for (let i = 0; i < 20; i++) expect(c.update(0.016, i * 0.016, false).headY).toBeCloseTo(2.45 * CHAR_SCALE * 0.75, 9);
  });

  it("유령은 산 캐릭터처럼 이동 방향을 본다 — 묶음 자체 회전은 0, 세계 방향은 root 의 rotation.y (D-21)", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    const q = new Quaternion();
    const e = new Euler();
    for (const yaw of [0, 1.2, -2.0]) {
      c.setYaw(yaw);
      c.update(0.016, 0, false);
      expect(ghostOf(c.root)!.rotation.y).toBe(0);
      c.root.updateMatrixWorld(true);
      ghostOf(c.root)!.getWorldQuaternion(q);
      e.setFromQuaternion(q, "YXZ");
      expect(Math.cos(e.y - yaw)).toBeCloseTo(1, 6);
    }
  });

  it("동작을 받으면 유령이 0 → 최대 0.18 → 0 으로 한 번 튀고(420ms) 몸 관절 자세는 재생되지 않는다", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    const g = ghostOf(c.root)!;
    const rest = (c.root.getObjectByName("armA") as Object3D).rotation.clone();
    c.playEmote("clap");
    let peak = 0;
    let t = 0;
    for (let i = 0; i < 40; i++) {
      c.update(0.016, t, false);
      t += 0.016;
      peak = Math.max(peak, g.position.y);
    }
    expect(peak).toBeGreaterThan(0.15);
    expect(peak).toBeLessThanOrEqual(0.18 + 1e-9);
    expect(g.position.y).toBeCloseTo(0, 9); // 640ms 뒤에는 제자리
    const now = (c.root.getObjectByName("armA") as Object3D).rotation;
    expect(now.x).toBeCloseTo(rest.x, 2);
  });

  it("모션 줄이기면 튀지 않는다", () => {
    const c = createCharacter(0, "coat");
    c.setGhost(true);
    const g = ghostOf(c.root)!;
    c.playEmote("clap", { reduced: true });
    for (let i = 0; i < 30; i++) {
      c.update(0.016, i * 0.016, false);
      expect(g.position.y).toBe(0);
    }
  });

  it("3D 유령을 쓰지 않는 상태면 예전 반투명 몸(0.6)이고, 다시 쓰면 그 프레임부터 3D 유령으로 바뀐다", () => {
    setGhostArt(null);
    const c = createCharacter(0, "coat");
    c.setGhost(true, { opacity: 0.88, tint: 0.7 });
    expect(ghostOf(c.root)).toBeUndefined();
    expect(shown(c.root)).toHaveLength(6);
    for (const m of shown(c.root)) expect((m.material as MeshStandardMaterial).opacity).toBeCloseTo(0.6, 9);
    expect(discOf(c.root)).toBeUndefined();
    setGhostArt(true);
    c.update(0.016, 0, false);
    expect(shown(c.root)).toHaveLength(0);
    expect(ghostOf(c.root)!.visible).toBe(true);
  });
});

// ---------- 08-10 Task 2: 손가락 유지 자세 holdPose · 발밑 고리 setRing (DAY-04) ----------

describe("손가락 유지 자세 holdPose (DAY-04)", () => {
  const last = EMOTES.point.frames[1] as Record<string, number | string>;
  const DT = 0.016;
  function run(c: WorldCharacter, seconds: number, t0 = 0): number {
    const n = Math.round(seconds / DT);
    for (let i = 0; i < n; i++) c.update(DT, t0 + i * DT, false);
    return t0 + n * DT;
  }
  function expectPoint(c: WorldCharacter): void {
    const p = readPose(c);
    expect(p.aBx).toBeCloseTo(last.aBx as number, 9);
    expect(p.aBz).toBeCloseTo(last.aBz as number, 9);
    expect(p.aAx).toBeCloseTo(last.aAx as number, 9);
    expect(p.aAz).toBeCloseTo(last.aAz as number, 9);
    expect(p.hy).toBeCloseTo(last.hy as number, 9);
  }

  it("holdPose('point') 뒤 update 를 3초 돌려도 팔 자세가 point 의 마지막 프레임 값이다(동작 길이 1.4초에 끝나지 않음)", () => {
    const c = createCharacter(0, "coat");
    c.holdPose("point");
    run(c, 3);
    expectPoint(c);
    run(c, 3, 3);
    expectPoint(c);
  });

  it("같은 시간 동안 playEmote('point') 만 한 캐릭터는 평소 자세로 끝난다(대조)", () => {
    const c = createCharacter(0, "coat");
    c.playEmote("point");
    run(c, 3);
    expect(readPose(c).aBx).toBeCloseTo(0, 9);
  });

  it("holdPose('point') 는 POSE_BLEND_MS 에 걸쳐 섞여 들어간다(한 프레임에 튀지 않는다)", () => {
    const c = createCharacter(0, "coat");
    c.holdPose("point");
    c.update(DT, 0, false);
    const x = readPose(c).aBx;
    expect(x).toBeLessThan(0);
    expect(x).toBeGreaterThan(last.aBx as number);
  });

  it("holdPose(null) 뒤 POSE_BLEND_MS 이상 지나면 평소 자세(팔 내림)로 돌아온다", () => {
    const c = createCharacter(0, "coat");
    c.holdPose("point");
    const t = run(c, 1);
    c.holdPose(null);
    c.update(DT, t, false);
    expect(readPose(c).aBx).toBeLessThan(0); // 첫 프레임엔 아직 point 쪽에 남아 있다
    run(c, (POSE_BLEND_MS + 40) / 1000, t + DT);
    const p = readPose(c);
    expect(p.aBx).toBe(0);
    expect(p.aAx).toBe(0);
    expect(p.aAz).toBeCloseTo(0.12, 9);
    expect(p.aBz).toBeCloseTo(-0.12, 9);
    expect(p.hy).toBe(0);
  });

  it("holdPose 중 playEmote('deny') 는 deny 를 한 번 재생한 뒤 point 유지로 돌아온다", () => {
    const c = createCharacter(0, "coat");
    c.holdPose("point");
    const t = run(c, 1);
    c.playEmote("deny");
    // deny 는 머리를 +0.35 쪽으로도 돌린다(point 의 hy 는 −0.25)
    let maxHy = -Infinity;
    const total = EMOTES.deny.frames.length * EMOTES.deny.seg * EMOTES.deny.cycles;
    const n = Math.round(total / DT) + 5;
    for (let i = 0; i < n; i++) {
      c.update(DT, t + i * DT, false);
      maxHy = Math.max(maxHy, readPose(c).hy);
    }
    expect(maxHy).toBeGreaterThan(0.2);
    run(c, 0.2, t + n * DT);
    expectPoint(c);
  });

  it("holdPose 를 걸어도 걷기 시작하면 걷기 동작은 걷기 자세 위에 그대로 이어진다(다리는 걷기 값)", () => {
    const c = createCharacter(0, "coat");
    c.holdPose("point");
    for (let i = 0; i < 20; i++) c.update(DT, i * DT, true);
    expect(readPose(c).lA).not.toBe(0);
    expect(readPose(c).aBx).toBeCloseTo(last.aBx as number, 9); // 팔은 유지 자세
  });
});

describe("발밑 고리 setRing (DAY-04, 밤 임시 틀)", () => {
  const ringOf = (c: WorldCharacter): Mesh | undefined => c.root.getObjectByName("ring") as Mesh | undefined;

  it("setRing(색) 은 root 자식에 이름 'ring' 고리 메시 하나를 붙이고, 같은 메시의 색만 바꾼다", () => {
    const c = createCharacter(0, "coat");
    expect(ringOf(c)).toBeUndefined();
    c.setRing("#cc3333");
    const r = ringOf(c)!;
    expect(r).toBeDefined();
    expect(r.parent).toBe(c.root);
    expect((r.material as MeshBasicMaterial).color.getHexString()).toBe("cc3333");
    expect(c.root.children.filter((x) => x.name === "ring")).toHaveLength(1);
    c.setRing("#3333cc");
    expect(ringOf(c)).toBe(r);
    expect((r.material as MeshBasicMaterial).color.getHexString()).toBe("3333cc");
    expect(c.root.children.filter((x) => x.name === "ring")).toHaveLength(1);
  });

  it("고리는 투명 0.85·depthWrite false·바닥에 눕고 그림자 원판과 같은 높이대다", () => {
    const c = createCharacter(0, "coat");
    c.setRing("#cc3333");
    const r = ringOf(c)!;
    const m = r.material as MeshBasicMaterial;
    expect(m).toBeInstanceOf(MeshBasicMaterial);
    expect(m.transparent).toBe(true);
    expect(m.opacity).toBeCloseTo(0.85, 9);
    expect(m.depthWrite).toBe(false);
    expect(r.rotation.x).toBeCloseTo(-Math.PI / 2, 9);
    expect(Math.abs(r.position.y - discOf(c.root)!.position.y)).toBeLessThan(0.02);
  });

  it("setRing(null) 은 고리를 떼고 지오메트리·재질을 해제한다. 이미 없으면 아무 일도 없다", () => {
    const geoSpy = vi.spyOn(BufferGeometry.prototype, "dispose");
    const matSpy = vi.spyOn(MeshBasicMaterial.prototype, "dispose");
    try {
      const c = createCharacter(0, "coat");
      c.setRing("#cc3333");
      const r = ringOf(c)!;
      geoSpy.mockClear();
      matSpy.mockClear();
      c.setRing(null);
      expect(ringOf(c)).toBeUndefined();
      expect(geoSpy.mock.contexts).toEqual([r.geometry]);
      expect(matSpy.mock.contexts).toEqual([r.material]);
      c.setRing(null);
      expect(geoSpy).toHaveBeenCalledTimes(1);
    } finally {
      geoSpy.mockRestore();
      matSpy.mockRestore();
    }
  });

  it("붙인 채 dispose 하면 고리 지오메트리와 재질도 해제한다(공유 재질·원판은 그대로)", () => {
    const geoSpy = vi.spyOn(BufferGeometry.prototype, "dispose");
    const matSpy = vi.spyOn(MeshBasicMaterial.prototype, "dispose");
    try {
      const c = createCharacter(0, "coat");
      c.setRing("#cc3333");
      const r = ringOf(c)!;
      geoSpy.mockClear();
      matSpy.mockClear();
      c.dispose();
      expect(geoSpy.mock.contexts).toContain(r.geometry);
      expect(matSpy.mock.contexts).toEqual([r.material]);
      c.setRing("#33cc33"); // 해제 뒤에는 무시
      expect(ringOf(c)).toBeUndefined();
    } finally {
      geoSpy.mockRestore();
      matSpy.mockRestore();
    }
  });

  it("meshCount 는 고리가 있으면 +1 이다", () => {
    const c = createCharacter(0, "coat");
    const before = c.meshCount();
    c.setRing("#cc3333");
    expect(c.meshCount()).toBe(before + 1);
    c.setRing(null);
    expect(c.meshCount()).toBe(before);
  });
});

// ---------- 09.1-q2: 마피아 밤 선택 효과 setPickMark (결정 0065) ----------
describe("밤 선택 표시 setPickMark (결정 0065)", () => {
  const shells = (c: WorldCharacter): Mesh[] => meshes(c.root).filter((m) => m.userData.isOutline === true);
  const ringOf = (c: WorldCharacter): Mesh | undefined => c.root.getObjectByName("ring") as Mesh | undefined;
  const run = (c: WorldCharacter, seconds: number, t0 = 0): number => {
    const n = Math.round(seconds / 0.016);
    for (let i = 0; i < n; i++) c.update(0.016, t0 + i * 0.016, false);
    return t0 + n * 0.016;
  };

  it("켜면 관절 메시 여섯 개마다 붉은 뒷면 껍질(배율 1.14)이 붙고, 끄면 모두 떼고 재질·껍질을 해제한다", () => {
    const matSpy = vi.spyOn(MeshBasicMaterial.prototype, "dispose");
    try {
      const c = createCharacter(0, "coat");
      expect(shells(c)).toHaveLength(0);
      c.setPickMark(true, { color: "#e0344b", animate: true });
      const list = shells(c);
      expect(list).toHaveLength(6);
      for (const h of list) {
        expect(h.scale.x).toBeCloseTo(1.14, 9);
        const m = h.material as MeshBasicMaterial;
        expect(m).toBeInstanceOf(MeshBasicMaterial);
        expect(m.side).toBe(1); // BackSide
        expect(m.color.getHexString()).toBe("e0344b");
      }
      c.setPickMark(true, { color: "#e0344b", animate: true }); // 다시 켜도 늘지 않는다
      expect(shells(c)).toHaveLength(6);
      matSpy.mockClear();
      c.setPickMark(false);
      expect(shells(c)).toHaveLength(0);
      expect(matSpy).toHaveBeenCalledTimes(1);
      c.setPickMark(false); // 이미 없으면 아무 일도 없다
      expect(matSpy).toHaveBeenCalledTimes(1);
    } finally {
      matSpy.mockRestore();
    }
  });

  it("껍질은 의상·표정이 바뀌어도 그 관절의 새 지오메트리를 따라간다", () => {
    const c = createCharacter(0, "coat");
    c.setPickMark(true, { color: "#e0344b", animate: true });
    c.applyOutfit("police");
    const bodyGeo = (c.root.getObjectByName("body") as Group).children.find((x) => (x as Mesh).isMesh && !x.userData.isOutline) as Mesh;
    const shell = bodyGeo.children.find((x) => x.userData.isOutline) as Mesh;
    expect(shell.geometry).toBe(bodyGeo.geometry);
  });

  it("고리는 2.4 배에서 420ms 에 걸쳐 1 배로 조여지고, 그 뒤 1 근처에서 가볍게 맥박친다", () => {
    const c = createCharacter(0, "coat");
    c.setRing("#c8102e");
    c.setPickMark(true, { color: "#e0344b", animate: true });
    c.update(0.001, 0, false);
    expect(ringOf(c)!.scale.x).toBeGreaterThan(2.3);
    let t = run(c, 0.2);
    const mid = ringOf(c)!.scale.x;
    expect(mid).toBeLessThan(2.4);
    expect(mid).toBeGreaterThan(1.0);
    t = run(c, 0.3, t);
    // 420ms 가 지난 뒤: 1 ± 0.07 안
    const after: number[] = [];
    for (let i = 0; i < 60; i++) {
      c.update(0.016, t + i * 0.016, false);
      after.push(ringOf(c)!.scale.x);
    }
    expect(Math.min(...after)).toBeGreaterThanOrEqual(0.92);
    expect(Math.max(...after)).toBeLessThanOrEqual(1.08);
    expect(Math.max(...after) - Math.min(...after)).toBeGreaterThan(0.01); // 맥박이 있다
  });

  it("animate 가 거짓이면(움직임 줄이기) 윤곽만 붙고 고리는 늘 1 배다", () => {
    const c = createCharacter(0, "coat");
    c.setRing("#c8102e");
    c.setPickMark(true, { color: "#e0344b", animate: false });
    expect(shells(c)).toHaveLength(6);
    for (let i = 0; i < 40; i++) {
      c.update(0.016, i * 0.016, false);
      expect(ringOf(c)!.scale.x).toBe(1);
    }
  });

  it("끄면 고리 배율이 1 로 돌아온다. 고리가 나중에 붙어도 조임이 적용된다", () => {
    const c = createCharacter(0, "coat");
    c.setPickMark(true, { color: "#e0344b", animate: true });
    c.setRing("#c8102e"); // 고리가 뒤에 생겼다
    c.update(0.001, 0, false);
    expect(ringOf(c)!.scale.x).toBeGreaterThan(2.3);
    c.setPickMark(false);
    c.update(0.016, 1, false);
    expect(ringOf(c)!.scale.x).toBe(1);
  });

  it("dispose 는 껍질 재질도 해제한다", () => {
    const matSpy = vi.spyOn(MeshBasicMaterial.prototype, "dispose");
    try {
      const c = createCharacter(0, "coat");
      c.setPickMark(true, { color: "#e0344b", animate: true });
      matSpy.mockClear();
      c.dispose();
      expect(matSpy).toHaveBeenCalled();
      expect(shells(c)).toHaveLength(0);
    } finally {
      matSpy.mockRestore();
    }
  });
});

describe("stopEmote (10-03, D-13)", () => {
  const settle = (c: WorldCharacter, ms: number, from = 1): void => {
    for (let t = 0; t < ms; t += 16) c.update(0.016, from + t / 1000, false);
  };

  it("동작 중 호출하면 POSE_BLEND_MS 안에 동작 자세 기여가 0 이 되어 서 있는 자세로 돌아온다", () => {
    const c = createCharacter(0, "coat");
    const ref = createCharacter(0, "coat");
    c.playEmote("dance");
    for (let i = 0; i < 10; i++) {
      c.update(0.016, i * 0.016, false);
      ref.update(0.016, i * 0.016, false);
    }
    expect(readPose(c).aAz).not.toBeCloseTo(readPose(ref).aAz, 2);
    c.stopEmote();
    // 호출 직후 한 프레임: 아직 완전히 돌아오지 않았다(한 번에 튀지 않는다)
    c.update(0.016, 0.2, false);
    ref.update(0.016, 0.2, false);
    expect(readPose(c).aAz).not.toBe(readPose(ref).aAz);
    for (let i = 1; i <= Math.ceil(POSE_BLEND_MS / 16); i++) {
      c.update(0.016, 0.2 + i * 0.016, false);
      ref.update(0.016, 0.2 + i * 0.016, false);
    }
    expect(readPose(c)).toEqual(readPose(ref));
  });

  it("방향(yaw)을 바꾸지 않는다", () => {
    const c = createCharacter(2, "coat");
    c.setYaw(1.234);
    c.playEmote("dance");
    c.update(0.016, 0, false);
    const before = c.root.rotation.y;
    c.stopEmote();
    settle(c, 300);
    expect(c.root.rotation.y).toBe(before);
    expect(before).toBe(1.234);
  });

  it("동작이 없으면 아무 일도 없다", () => {
    const c = createCharacter(0, "coat");
    const ref = createCharacter(0, "coat");
    c.update(0.016, 0, false);
    ref.update(0.016, 0, false);
    c.stopEmote();
    c.update(0.016, 0.1, false);
    ref.update(0.016, 0.1, false);
    expect(readPose(c)).toEqual(readPose(ref));
  });

  it("유지 자세(지목)가 있으면 서 있는 자세가 아니라 유지 자세로 돌아온다", () => {
    const c = createCharacter(0, "coat");
    const ref = createCharacter(0, "coat");
    c.holdPose("point");
    ref.holdPose("point");
    settle(c, 200, 0);
    settle(ref, 200, 0);
    c.playEmote("clap");
    c.update(0.016, 1, false);
    ref.update(0.016, 1, false);
    c.stopEmote();
    settle(c, 200, 1.1);
    settle(ref, 200, 1.1);
    expect(readPose(c)).toEqual(readPose(ref));
  });

  it("끝난 뒤 새 동작을 다시 재생할 수 있고, 멈추는 중 새 동작은 처음부터 시작한다", () => {
    const c = createCharacter(0, "coat");
    c.playEmote("clap");
    c.update(0.016, 0, false);
    c.stopEmote();
    c.update(0.016, 0.1, false);
    c.playEmote("clap");
    c.update(0.016, 0.2, false);
    expect(readPose(c).aAx).toBeLessThan(-1.19);
    settle(c, 70, 0.3);
    expect(readPose(c).aAx).toBeLessThan(-1.19); // 이전 stop 의 타이머가 새 동작을 지우지 않는다
  });

  it("아홉 동작을 재생하는 동안 메시 수와 병합 지오메트리는 늘지 않는다(D-17, 효과 없음)", () => {
    const c = createCharacter(0, "coat");
    c.update(0.016, 0, false);
    const meshesBefore = c.meshCount();
    for (const id of Object.keys(EMOTES) as EmoteId[]) {
      c.playEmote(id);
      for (let i = 0; i < 140; i++) c.update(0.016, i * 0.016, false);
      expect(c.meshCount()).toBe(meshesBefore);
      c.stopEmote();
    }
    const count = meshes(c.root).length;
    expect(count).toBe(meshesBefore);
  });
});

describe("모션 줄이기 변형 (10-03, O-5)", () => {
  const ids = Object.keys(EMOTES) as EmoteId[];
  /** 한 동작을 프레임마다 읽은 자세 열 */
  function run(id: EmoteId, opts: { reduced?: boolean } | undefined, seconds: number): Record<string, number>[] {
    const c = createCharacter(0, "coat");
    if (opts === undefined) c.playEmote(id);
    else c.playEmote(id, opts);
    const out: Record<string, number>[] = [];
    for (let i = 0; i * 0.016 < seconds; i++) {
      c.update(0.016, i * 0.016, false);
      out.push(readPose(c));
    }
    return out;
  }

  /** 동작 없이 서 있는 같은 캐릭터의 자세 열(같은 시각) */
  function restPoses(seconds: number): Record<string, number>[] {
    const c = createCharacter(0, "coat");
    const out: Record<string, number>[] = [];
    for (let i = 0; i * 0.016 < seconds; i++) {
      c.update(0.016, i * 0.016, false);
      out.push(readPose(c));
    }
    return out;
  }

  it("reduced 가 아니면 옵션이 없을 때와 비트 단위로 같은 자세 열이다(회귀 없음)", () => {
    for (const id of ids) {
      const plain = run(id, undefined, 2.5);
      expect(run(id, { reduced: false }, 2.5)).toEqual(plain);
      expect(run(id, {}, 2.5)).toEqual(plain);
    }
  });

  it("반복이 2 이하이고 y 진폭을 쓰지 않는 동작은 reduced 여도 같다", () => {
    for (const id of ids.filter((x) => EMOTES[x].cycles <= 2 && x !== "surprise" && x !== "dance")) {
      expect(run(id, { reduced: true }, 2.5)).toEqual(run(id, undefined, 2.5));
    }
  });

  it("반복이 3 이상인 동작은 reduced 에서 2 번만 돌고 emoteDurationMs(id, true) 가 끝나는 때와 맞는다", () => {
    const rest = restPoses(4);
    const away = (p: Record<string, number>, r: Record<string, number>): number => Object.keys(p).reduce((sum, k) => sum + Math.abs(p[k]! - r[k]!), 0);
    for (const id of ids.filter((x) => EMOTES[x].cycles > 2)) {
      const ms = emoteDurationMs(id, true);
      const frames = run(id, { reduced: true }, 4);
      const full = run(id, undefined, 4);
      const endIdx = Math.ceil(ms / 16) + 2;
      // 끝난 뒤(길이 + 두 프레임)에는 서 있는 자세, 그때 보통 재생은 아직 도는 중이다
      expect(away(frames[endIdx]!, rest[endIdx]!)).toBeLessThan(1e-9);
      expect(away(full[endIdx]!, rest[endIdx]!)).toBeGreaterThan(0.05);
      // 끝나기 전 프레임은 동작 중
      const midIdx = Math.floor(ms / 16) - 3;
      expect(away(frames[midIdx]!, rest[midIdx]!)).toBeGreaterThan(0.02);
    }
  });

  it("surprise 뛰어오름과 dance 몸 위아래(y) 진폭이 절반이다", () => {
    for (const id of ["surprise", "dance"] as const) {
      const full = run(id, undefined, 1.2).map((p) => p.y);
      const half = run(id, { reduced: true }, 1.2).map((p) => p.y);
      const peakFull = Math.max(...full);
      const peakHalf = Math.max(...half);
      expect(peakFull).toBeGreaterThan(0.06);
      expect(Math.abs(peakHalf - peakFull / 2)).toBeLessThan(0.01);
    }
  });

  it("다른 키(팔·머리)는 y 절반의 영향을 받지 않는다", () => {
    const full = run("surprise", undefined, 1);
    const half = run("surprise", { reduced: true }, 1);
    expect(half.map((p) => p.aAz)).toEqual(full.map((p) => p.aAz));
  });
});

describe("표정 병합 선행 prewarm·ownedGeometryCount (10-03, O-10, D-17)", () => {
  const EMOTE_FACES = ["angry", "sus", "surprise", "happy", "cry"];

  it("prewarm() 은 동작이 쓰는 표정 다섯 개의 머리 병합을 미리 만들고 보이는 표정은 바꾸지 않는다", () => {
    const c = createCharacter(0, "coat");
    const shown = headMesh(c).geometry;
    const before = c.ownedGeometryCount();
    c.prewarm();
    expect(c.ownedGeometryCount()).toBe(before + EMOTE_FACES.length);
    expect(headMesh(c).geometry === shown).toBe(true);
  });

  it("두 번 불러도 병합은 한 번뿐이다", () => {
    const c = createCharacter(1, "coat");
    c.prewarm();
    const n = c.ownedGeometryCount();
    c.prewarm();
    c.prewarm("happy");
    expect(c.ownedGeometryCount()).toBe(n);
  });

  it("표정 하나만 지정해 미리 만들 수 있고, 동작이 쓰지 않는 이름은 무시한다", () => {
    const c = createCharacter(1, "coat");
    const before = c.ownedGeometryCount();
    c.prewarm("angry");
    expect(c.ownedGeometryCount()).toBe(before + 1);
    c.prewarm("nonsense");
    c.prewarm("dead");
    expect(c.ownedGeometryCount()).toBe(before + 1);
  });

  it("prewarm 뒤 아홉 동작을 끝까지 재생해도 새 병합이 생기지 않고 14 이하다", () => {
    const c = createCharacter(2, "coat");
    c.prewarm();
    const n = c.ownedGeometryCount();
    expect(n).toBeLessThanOrEqual(14);
    for (const id of Object.keys(EMOTES) as EmoteId[]) {
      c.playEmote(id);
      for (let i = 0; i < 150; i++) c.update(0.016, i * 0.016, false);
      expect(c.ownedGeometryCount()).toBe(n);
    }
  });

  it("동작을 재생하는 동안 메시·조명 수는 변하지 않는다(효과 없음)", () => {
    const c = createCharacter(3, "coat");
    c.prewarm();
    const lights = (): number => {
      let n = 0;
      c.root.traverse((o) => {
        if ((o as { isLight?: boolean }).isLight) n++;
      });
      return n;
    };
    const m0 = c.meshCount();
    expect(lights()).toBe(0);
    for (const id of Object.keys(EMOTES) as EmoteId[]) {
      c.playEmote(id, { reduced: false });
      for (let i = 0; i < 60; i++) c.update(0.016, i * 0.016, false);
      expect(c.meshCount()).toBe(m0);
      expect(lights()).toBe(0);
    }
  });

  it("dispose 뒤 ownedGeometryCount 는 0 이고 prewarm 은 아무것도 만들지 않는다", () => {
    const c = createCharacter(0, "coat");
    c.prewarm();
    c.dispose();
    expect(c.ownedGeometryCount()).toBe(0);
    c.prewarm();
    expect(c.ownedGeometryCount()).toBe(0);
  });
});

describe("의상 교체 지오메트리 해제 (10-04, UI-SPEC B-3, 위험 3)", () => {
  const visibleGeos = (c: WorldCharacter): Set<BufferGeometry> => {
    const out = new Set<BufferGeometry>();
    for (const m of meshes(c.root, false)) if (m !== discOf(c.root)) out.add(m.geometry);
    return out;
  };

  it("의상을 바꾸면 이전 의상의 병합(관절·머리 표정·돋보기 유리) 지오메트리가 해제되고 owned 에서 빠진다", () => {
    const spy = vi.spyOn(BufferGeometry.prototype, "dispose");
    try {
      const c = createCharacter(0, "detective"); // 돋보기 유리가 있는 의상
      c.prewarm();
      c.setFace("happy");
      const before = visibleGeos(c);
      const owned0 = c.ownedGeometryCount();
      expect(owned0).toBeGreaterThan(6);
      spy.mockClear();
      c.applyOutfit("coat");
      const disposed = new Set(spy.mock.contexts as BufferGeometry[]);
      // 이전 의상의 보이던 지오메트리는 모두 해제됐다
      for (const g of before) expect(disposed.has(g)).toBe(true);
      // 남은 것은 새 의상 관절 6 개뿐(표정 변형은 새 의상에서 아직 안 만들었다)
      expect(c.ownedGeometryCount()).toBe(6);
      // 지금 보이는 메시는 새 의상 것이고 해제되지 않았다
      for (const m of jointMeshes(c.root)) expect(disposed.has(m.geometry)).toBe(false);
      expect(c.meshCount()).toBe(7);
    } finally {
      spy.mockRestore();
    }
  });

  it("같은 의상을 다시 고르면 아무것도 해제하지 않는다", () => {
    const spy = vi.spyOn(BufferGeometry.prototype, "dispose");
    try {
      const c = createCharacter(1, "hood");
      c.prewarm();
      const n = c.ownedGeometryCount();
      spy.mockClear();
      c.applyOutfit("hood");
      expect(spy).not.toHaveBeenCalled();
      expect(c.ownedGeometryCount()).toBe(n);
    } finally {
      spy.mockRestore();
    }
  });

  it("아홉 의상 × 모든 표정 × prewarm 을 돌려도 ownedGeometryCount 는 어느 시점에도 14 이하이고 dispose 뒤 0 이다", () => {
    const c = createCharacter(2, "coat");
    let max = 0;
    const seen = (): void => {
      max = Math.max(max, c.ownedGeometryCount());
      expect(c.ownedGeometryCount()).toBeLessThanOrEqual(14);
    };
    for (let pass = 0; pass < 2; pass++) {
      for (const id of OUTFIT_IDS) {
        c.applyOutfit(id);
        seen();
        c.prewarm();
        seen();
        for (const f of FACE_IDS) {
          c.setFace(f);
          seen();
        }
        c.setFace("base");
        expect(jointMeshes(c.root).length).toBe(6);
        expect(c.meshCount()).toBe(id === "detective" ? 8 : 7);
      }
    }
    expect(max).toBeGreaterThan(6);
    c.dispose();
    expect(c.ownedGeometryCount()).toBe(0);
  });

  it("끊긴 표시(dim) 중에 갈아입어도 새 의상 지오메트리가 칠해져 있고 해제된 것을 가리키지 않는다", () => {
    const c = createCharacter(3, "coat");
    c.setDim(true);
    c.applyOutfit("police");
    c.applyOutfit("coat");
    expect(c.ownedGeometryCount()).toBe(6);
    for (const m of jointMeshes(c.root)) expect(m.geometry.getAttribute("position")).toBeDefined();
  });
});

// ---------- 10-08 Task 2: 지목 유지 자세 위의 동작 · 위치·방향 불변 · 끊김의 복귀 자세 (AVTR-05) ----------

describe("지목 유지 자세 위의 동작 (AVTR-05, 10-08)", () => {
  const DT = 0.016;
  const pointLast = EMOTES.point.frames[1] as Record<string, number | string>;
  /** 유지 자세가 완전히 섞인 캐릭터와 그때의 자세(기준선). */
  function held(): { c: WorldCharacter; base: Record<string, number>; t: number } {
    const c = createCharacter(0, "coat");
    c.holdPose("point");
    let t = 0;
    for (let i = 0; i < 100; i++, t += DT) c.update(DT, t, false);
    c.update(0, t, false); // 기준선은 동작을 시작할 시각 t 의 자세다(서 있는 숨쉬기 y 가 시각에 따라 달라진다)
    return { c, base: readPose(c), t };
  }
  function expectHeld(c: WorldCharacter): void {
    const p = readPose(c);
    expect(p.aBx).toBeCloseTo(pointLast.aBx as number, 9);
    expect(p.aAx).toBeCloseTo(pointLast.aAx as number, 9);
    expect(p.hy).toBeCloseTo(pointLast.hy as number, 9);
  }

  it("유지 자세가 완전히 섞인 뒤 playEmote('clap') 하면 동작 구간 동안 자세가 유지 자세 위의 clap 키프레임과 1e-9 안에서 같다", () => {
    const d = EMOTES.clap;
    const total = d.frames.length * d.seg * d.cycles;
    let moved = 0;
    for (const e of [0.05, d.seg * 0.5, d.seg * 1.5, total * 0.5, total - 0.01]) {
      const { c, base, t } = held();
      c.playEmote("clap");
      c.update(e, t, false);
      const want = refEmote("clap", e, base)!;
      const got = readPose(c);
      for (const k of EMOTE_KEYS) expect(Math.abs(got[k] - want[k])).toBeLessThan(1e-9);
      moved = Math.max(moved, Math.abs(got.aAx - base.aAx));
    }
    expect(moved).toBeGreaterThan(0.3); // 동작이 실제로 유지 자세를 벗어났다
  });

  it("동작이 끝나면(emoteDone) 서 있는 자세가 아니라 유지 자세로 돌아온다", () => {
    const d = EMOTES.clap;
    const { c, t } = held();
    c.playEmote("clap");
    const total = d.frames.length * d.seg * d.cycles + d.hold;
    c.update(total + 0.2, t, false);
    expectHeld(c);
    expect(readPose(c).aBx).not.toBeCloseTo(0, 1); // 서 있는 자세(팔 내림 0)가 아니다
  });

  it("동작 중 stopEmote() 는 POSE_BLEND_MS 안에 유지 자세로 돌아온다(서 있는 자세가 아니다)", () => {
    const { c, t } = held();
    c.playEmote("dance");
    let now = t;
    for (let i = 0; i < 12; i++, now += DT) c.update(DT, now, false);
    c.stopEmote();
    for (let i = 0; i < Math.ceil(POSE_BLEND_MS / 16) + 2; i++, now += DT) c.update(DT, now, false);
    expectHeld(c);
  });

  it("holdPose(null) 이후에는 서 있는 자세로 돌아온다", () => {
    const { c, t } = held();
    c.playEmote("clap");
    c.update(0.3, t, false);
    c.holdPose(null);
    c.stopEmote();
    let now = t + 0.3;
    for (let i = 0; i < Math.ceil((POSE_BLEND_MS * 2) / 16) + 2; i++, now += DT) c.update(DT, now, false);
    const p = readPose(c);
    expect(p.aBx).toBe(0);
    expect(p.aAx).toBe(0);
    expect(p.hy).toBe(0);
  });

  it.each(Object.keys(EMOTES) as EmoteId[])("%s: playEmote/stopEmote 는 root 의 위치와 방향(yaw)을 바꾸지 않는다(유지 자세 위에서도)", (id) => {
    for (const withHold of [false, true]) {
      const c = createCharacter(1, "coat");
      c.root.position.set(3.25, 0, -2.5);
      c.setYaw(0.7);
      if (withHold) c.holdPose("point");
      const pos = c.root.position.toArray();
      c.playEmote(id);
      let now = 0;
      for (let i = 0; i < 40; i++, now += DT) {
        c.update(DT, now, false);
        expect(c.root.rotation.y).toBe(0.7);
        expect(c.root.position.toArray()).toEqual(pos);
      }
      c.stopEmote();
      for (let i = 0; i < 20; i++, now += DT) c.update(DT, now, false);
      expect(c.root.rotation.y).toBe(0.7);
      expect(c.root.position.toArray()).toEqual(pos);
    }
  });
});

describe("의심 고깔 setNotes", () => {
  const noteMeshes = (c: WorldCharacter): Mesh[] => {
    const neck = c.root.getObjectByName("neck");
    return ((neck?.children ?? []) as Mesh[]).filter((o) => o.isMesh && o.name === "note");
  };
  function frontBrimGap(c: WorldCharacter, hat: Mesh): number {
    const [head] = meshes(joint(c.root, "neck"));
    const headProbe = new Mesh(head.geometry, head.material);
    const down = new Raycaster(new Vector3(0, 2, HAT_INNER_RADIUS), new Vector3(0, -1, 0));
    const surface = down.intersectObject(headProbe)[0];
    return Math.abs(hat.position.y - (surface?.point.y ?? Infinity));
  }

  it.each(ANIMAL_IDS)("%s 고깔의 중심과 공용 크기를 유지하며 두상에 얹는다", (animal) => {
    const c = createCharacter(0, "coat", undefined, animal);
    c.setNotes([1, 2, 3, 4], { animate: false });
    const hats = noteMeshes(c);
    expect(hats).toHaveLength(3);
    function expectCenteredHats(): void {
      expect(noteMeshes(c)).toEqual(hats);
      for (const hat of hats) {
        expect([hat.position.x, hat.position.z]).toEqual([0, 0]);
        expect([hat.rotation.x, hat.rotation.z]).toEqual([0, 0]);
        expect(hat.scale.toArray()).toEqual([1, 1, 1]);
      }
      expect(frontBrimGap(c, hats[0])).toBeLessThan(0.045);
    }
    for (const density of ["close", "world"] as const) {
      c.setHeadDensity(density);
      expectCenteredHats();
    }
    c.setDetailedHead(false);
    expectCenteredHats();

    c.setDetailedHead(true);
    const baseY = hats[0].position.y;
    for (const outfit of ["hood", "mafia", "police", "detective", "noir", "reporter", "coat"] as const) {
      c.applyOutfit(outfit);
      expectCenteredHats();
      expect(hats[0].position.y).toBe(baseY);
    }
    c.dispose();
  });
  it("첫 고깔에 의상 모자만 숨기고 마지막 제거에 현재 의상의 모자를 복원한다", () => {
    const c = createCharacter(0, "mafia", undefined, "penguin");
    const coat = c.bodyMeshes()[0].geometry;
    expect(countColor(headMesh(c).geometry, "#8e0b21")).toBeGreaterThan(0); // 중절모의 붉은 띠

    c.setNotes([1, 2], { animate: true });
    const noHat = headMesh(c).geometry;
    expect(countColor(noHat, "#8e0b21")).toBe(0);
    expect(countColor(noHat, "#14161c")).toBeGreaterThan(0); // 마피아 선글라스
    expect(c.bodyMeshes()[0].geometry).toBe(coat);

    c.setNotes([2], { animate: true });
    expect(headMesh(c).geometry).toBe(noHat);
    c.applyOutfit("police");
    expect(countColor(headMesh(c).geometry, "#2a4372")).toBe(0);

    c.setNotes([], { animate: true });
    expect(noteMeshes(c)).toHaveLength(0);
    expect(countColor(headMesh(c).geometry, "#2a4372")).toBeGreaterThan(0); // 경찰 모자
    c.dispose();
  });

  it("기본 의상에 모자가 있는 인물도 고깔을 벗으면 복원한다", () => {
    const c = createCharacter(3, "coat");
    const hattedCount = vcount(headMesh(c).geometry);
    c.setNotes([1], { animate: false });
    expect(vcount(headMesh(c).geometry)).not.toBe(hattedCount);
    c.setNotes([], { animate: false });
    expect(vcount(headMesh(c).geometry)).toBe(hattedCount);
    c.dispose();
  });

  it("머리에 고깔을 붙여 이름표를 올리고 자기 자리 시점에서는 목과 함께 숨긴다", () => {
    const c = createCharacter(0, "coat");
    const headY = c.update(0, 0, false).headY;
    expect(noteMeshes(c)).toHaveLength(0);
    c.setNotes([1, 2], { animate: false });
    expect(noteMeshes(c)).toHaveLength(2);
    expect(c.noteCounts()).toEqual({ total: 2, visible: 2 });
    expect(c.update(0, 0, false).headY).toBeGreaterThan(headY);
    c.setSeated(true, true);
    expect(noteMeshes(c)[0].parent?.visible).toBe(false);
    c.setSeated(true, false);
    expect(noteMeshes(c)[0].parent?.visible).toBe(true);
    // 병합 지오메트리 경로와 별개: 관절 메시·병합 지오메트리 수는 그대로다
    expect(c.ownedGeometryCount()).toBeLessThanOrEqual(14);
    c.setNotes([], { animate: false });
    expect(noteMeshes(c)).toHaveLength(0);
    c.dispose();
  });

  it("update 가 모션을 진행한다(dt 는 초)", () => {
    const c = createCharacter(0, "coat");
    c.setNotes([4], { animate: true });
    const m = noteMeshes(c)[0];
    const start = m.position.y;
    c.update(0.1, 0, false);
    const middle = m.position.y;
    expect(middle).toBeLessThan(start);
    c.update(0.3, 0, false);
    expect(m.position.y).toBeLessThan(middle);
    c.dispose();
  });

  it("토끼 귀 사이의 두상에 고깔을 씌우고 글자는 보는 쪽으로 돌린다", () => {
    const c = createCharacter(0, "coat", undefined, "rabbit");
    c.setNotes([1], { animate: false });
    const hat = noteMeshes(c)[0];
    expect(hat.position.z).toBe(0);
    const initialYaw = hat.rotation.y;
    c.setNoteView(Math.PI / 2);
    c.update(0, 0, false);
    expect(hat.rotation.y - initialYaw).toBeCloseTo(Math.PI / 2);
    c.dispose();
  });

  it("유령이 되는 순간 고깔을 떼고 유령인 동안 받은 고깔을 그리지 않는다", () => {
    const c = createCharacter(0, "mafia", undefined, "penguin");
    c.setNotes([1, 2, 3], { animate: false });
    expect(countColor(headMesh(c).geometry, "#8e0b21")).toBe(0);
    c.setGhost(true, { animalForm: true });
    expect(noteMeshes(c)).toHaveLength(0);
    expect(countColor(headMesh(c).geometry, "#8e0b21")).toBeGreaterThan(0);
    c.setNotes([1], { animate: true });
    expect(noteMeshes(c)).toHaveLength(0);
    c.setGhost(false);
    expect(noteMeshes(c)).toHaveLength(0);
    c.dispose();
  });

  it("고깔 지오메트리와 재질은 캐릭터끼리 공유하고 마지막 캐릭터가 해제될 때 정리한다", () => {
    const a = createCharacter(0, "coat");
    const b = createCharacter(1, "coat");
    a.setNotes([1], { animate: false });
    b.setNotes([2, 3], { animate: false });
    const first = noteMeshes(a)[0];
    const second = noteMeshes(b)[0];
    expect(first.geometry).toBe(second.geometry);
    expect(first.material).toBe(second.material);
    const spies = [vi.spyOn(first.geometry, "dispose"), vi.spyOn(first.material as Material, "dispose")];
    a.dispose();
    expect(noteMeshes(a)).toHaveLength(0);
    for (const sp of spies) expect(sp).not.toHaveBeenCalled();
    b.dispose();
    for (const sp of spies) expect(sp).toHaveBeenCalledOnce();
    a.setNotes([1], { animate: false });
    expect(noteMeshes(a)).toHaveLength(0);
  });

  it("의상과 표정이 바뀌어도 고깔이 남는다", () => {
    const c = createCharacter(0, "coat");
    c.setNotes([1, 2], { animate: false });
    const other = (Object.keys(OUTFITS) as OutfitId[]).find((id) => id !== "coat") as OutfitId;
    c.applyOutfit(other);
    expect(noteMeshes(c)).toHaveLength(2);
    c.setFace("sus");
    expect(noteMeshes(c)).toHaveLength(2);
    c.dispose();
  });
});
