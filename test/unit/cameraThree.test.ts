// @vitest-environment happy-dom
// three 정사영 카메라가 camera.ts 의 순수 수학과 같은 화면 좌표·바닥 교점을 낸다 (MAP-03).
// happy-dom 은 canvas.getContext 가 null 이라 "WebGL 을 만들 수 없는 기기" 경로를 그대로 재현한다.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Plane, Raycaster, Vector2, Vector3 } from "three";
import { describe, expect, it } from "vitest";
import { BAR_LOBBY_CAMERA, BAR_TABLE_CAMERA, BAR_WALK_CAMERA, barTableZoom, cameraScale, eyeTableCamera, groundToScreen, lobbyTarget, PX_PER_UNIT, screenToGround, STAGE_SIZES, stageOffsetY, stageRect, tableAim, tableEyeAt, tableHeadPitch, WIDE_TABLE_CAMERA } from "../../src/world/camera";
import { BAR_SEATS_FX, BAR_SPAWNS, UNIT } from "../../shared/game/map";
import { nextLadderStep, UnsupportedRendererError } from "../../src/world/renderer";
import { configureCamera, configureTableCamera, createCamera, createTableCamera } from "../../src/world/threeCamera";
import { createThreeRenderer } from "../../src/world/threeRenderer";

/** 시드 고정 난수(mulberry32) */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** STAGE_SIZES 반복 도우미: 폰 크기마다 (크기, 목표, offsetY 0 과 stageOffsetY) 조합을 돌린다. Task 2 가 재사용하지 않아도 되지만 이름을 넘긴다 */
function forEachPhone(fn: (size: { w: number; h: number; label: string }, offsetY: number, target: { x: number; z: number }) => void): void {
  const targets = [
    { x: -0.4, z: -0.4 },
    { x: 3.2, z: -4.1 },
  ];
  for (const size of STAGE_SIZES) {
    const r = stageRect({ w: size.w, h: size.h });
    for (const offsetY of [0, stageOffsetY(size.h, r.top, r.bottom)]) for (const target of targets) fn(size, offsetY, target);
  }
}

describe("재즈 바 착석 카메라", () => {
  it("작은 화면에서 옆자리의 머리 장식이 헤더 아래에 들어오게 피치를 조정한다", () => {
    const camera = createTableCamera();
    const eye = tableEyeAt({ x: 0, z: 2.04 });
    const head = { x: 1.44, y: 2.10, z: 1.44 };
    const face = tableAim(eye, { ...head, y: 1.11 });
    for (const [w, h, bottom, minGap] of [[320, 568, 210, 8], [390, 844, 463, 24]]) {
      const stageTop = 62;
      const offsetY = stageOffsetY(h, stageTop, bottom);
      const pitch = Math.max(face.pitch, tableHeadPitch(eye, head, w, h / 2 - offsetY - stageTop));
      configureTableCamera(camera, eyeTableCamera(eye, face.yaw, pitch), { w, h }, offsetY);
      const projected = new Vector3(head.x, head.y, head.z).project(camera);
      expect((1 - projected.y) * h / 2).toBeGreaterThanOrEqual(stageTop + minGap - 0.1);
    }
  });

  it("답안 카드와 참가자 탭이 열린 짧은 무대에서 옆자리 얼굴을 화면 위쪽에 담는다", () => {
    const camera = createTableCamera();
    const { w, h } = { w: 360, h: 640 };
    const top = 62;
    const bottom = 192;
    const eye = tableEyeAt({ x: 0, z: 2.04 });
    const head = { x: 1.44, y: 2.10, z: 1.44 };
    const face = tableAim(eye, { ...head, y: 1.11 });
    const horizontalFov = 86 * Math.PI / 180;
    const offsetY = stageOffsetY(h, top, bottom);
    const pitch = Math.max(face.pitch, tableHeadPitch(eye, head, w, (bottom - top) / 2, horizontalFov));
    configureTableCamera(camera, eyeTableCamera(eye, face.yaw, pitch, horizontalFov), { w, h }, offsetY);
    const screenY = (y: number) => (1 - new Vector3(head.x, y, head.z).project(camera).y) * h / 2;
    expect(screenY(head.y)).toBeGreaterThan(top);
    expect(screenY(1.42)).toBeLessThan(bottom);
  });

  it("넓은 화면은 위아래를 자르지 않고 양옆을 더 보여 준다(결정 0134)", () => {
    const eye = tableEyeAt({ x: 0, z: 2.04 });
    const face = tableAim(eye, { x: 0, y: 1.11, z: -2 });
    const spanOf = (w: number, h: number) => {
      const camera = createTableCamera();
      configureTableCamera(camera, eyeTableCamera(eye, face.yaw, face.pitch), { w, h }, 0);
      const vertical = camera.fov * Math.PI / 180;
      return { vertical, horizontal: 2 * Math.atan(Math.tan(vertical / 2) * w / h) };
    };
    const [phone, pc, wide] = [spanOf(390, 844), spanOf(960, 800), spanOf(1920, 1080)];
    expect(phone.horizontal).toBeCloseTo(58 * Math.PI / 180, 5);
    expect(wide.vertical).toBeCloseTo(pc.vertical, 5);
    expect(wide.horizontal).toBeGreaterThan(pc.horizontal);
  });

  it("어느 의자에서도 시선 투영과 탭 방향이 일치하고 카메라 뒤는 프러스텀에서 빠진다", () => {
    const camera = createTableCamera();
    const ray = new Raycaster();
    for (const [x, z] of BAR_SEATS_FX) {
      const seat = { x: x / UNIT, z: z / UNIT };
      const eye = tableEyeAt(seat);
      const target = { x: -seat.x, y: 1.32, z: -seat.z };
      const aim = tableAim(eye, target);
      for (const view of [eyeTableCamera(eye, aim.yaw, aim.pitch), WIDE_TABLE_CAMERA]) {
        configureTableCamera(camera, view, { w: 320, h: 640 }, 42);
        const point = new Vector3(target.x, target.y, target.z);
        const projection = point.clone().project(camera);
        ray.setFromCamera(new Vector2(projection.x, projection.y), camera);
        expect(ray.ray.distanceToPoint(point)).toBeLessThan(1e-6);
        const behind = camera.position.clone().addScaledVector(camera.getWorldDirection(new Vector3()), -0.45);
        expect(behind.project(camera).z).toBeGreaterThan(1);
      }
    }
  });
});

describe("three 정사영 카메라 = camera.ts 순수 수학", () => {
  it("재즈 바 근접 카메라에서도 화면 투영과 바닥 탭이 일치한다", () => {
    const cam = createCamera();
    const ray = new Raycaster();
    const floor = new Plane(new Vector3(0, 1, 0), 0);
    forEachPhone((size, offsetY, target) => {
      for (const rig of [BAR_TABLE_CAMERA, BAR_WALK_CAMERA, BAR_LOBBY_CAMERA]) {
        configureCamera(cam, target, size, offsetY, 0.92, rig);
        const point = new Vector3(-1.36, 0, 1.30);
        const ndc = point.clone().project(cam);
        const screen = groundToScreen(point, target, size, offsetY, 0.92, rig);
        expect(screen.sx).toBeCloseTo((ndc.x + 1) * size.w / 2, 5);
        expect(screen.sy).toBeCloseTo((1 - ndc.y) * size.h / 2, 5);
        ray.setFromCamera(new Vector2(ndc.x, ndc.y), cam);
        const hit = ray.ray.intersectPlane(floor, new Vector3());
        expect(hit?.distanceTo(point)).toBeLessThan(1e-5);
        expect(screenToGround(screen.sx, screen.sy, target, size, offsetY, 0.92, rig)).toMatchObject({
          x: expect.closeTo(point.x, 5), z: expect.closeTo(point.z, 5),
        });
      }
    });
    const size = { w: 390, h: 844 };
    expect(cameraScale(size, BAR_TABLE_CAMERA)).toBeCloseTo(390 / 4.52, 6);
    expect(barTableZoom({ top: 62, bottom: 620 }, size, 1)).toBe(1);
  });

  it("대기실 카메라: 가운데 있으면 멈춰 있고, 처음 서는 여덟 자리는 폰 화면 안에 들어온다 (결정 0137)", () => {
    const size = { w: 390, h: 664 };
    const stageH = 390;
    expect(lobbyTarget({ x: 0, z: 0.05 }, size, stageH)).toEqual({ x: 0, z: 0.05 });
    const target = lobbyTarget({ x: 0, z: 0.05 }, size, stageH);
    for (const spot of BAR_SPAWNS) {
      const at = groundToScreen(new Vector3(spot.x, 0, spot.z), target, size, 0, 1, BAR_LOBBY_CAMERA);
      expect(at.sx, `${spot.x},${spot.z}`).toBeGreaterThan(20);
      expect(at.sx, `${spot.x},${spot.z}`).toBeLessThan(size.w - 20);
    }
    // 끝까지 걸어가도 내 캐릭터는 화면 안에 남는다
    for (const spot of [{ x: -4.4, z: -3 }, { x: 4.4, z: 3 }, { x: -4, z: 4 }]) {
      const at = groundToScreen(new Vector3(spot.x, 0, spot.z), lobbyTarget(spot, size, stageH), size, 0, 1, BAR_LOBBY_CAMERA);
      expect(at.sx).toBeGreaterThan(20);
      expect(at.sx).toBeLessThan(size.w - 20);
    }
  });

  it("임의 점 50개 × 폰 6개: Vector3.project 결과와 groundToScreen 의 차이가 0.01px 이하", () => {
    const rand = rng(1010);
    const cam = createCamera();
    let checked = 0;
    forEachPhone((size, offsetY, target) => {
      configureCamera(cam, target, size, offsetY);
      for (let i = 0; i < 50; i++) {
        const p = { x: (rand() - 0.5) * 20, y: rand() * 3, z: (rand() - 0.5) * 20 };
        const ndc = new Vector3(p.x, p.y, p.z).project(cam);
        const sx = ((ndc.x + 1) / 2) * size.w;
        const sy = ((1 - ndc.y) / 2) * size.h;
        const ref = groundToScreen(p, target, size, offsetY);
        expect(Math.abs(sx - ref.sx)).toBeLessThanOrEqual(0.01);
        expect(Math.abs(sy - ref.sy)).toBeLessThanOrEqual(0.01);
        checked++;
      }
    });
    expect(checked).toBe(6 * 2 * 2 * 50);
  });

  it("Raycaster 와 바닥 평면의 교점이 screenToGround 와 1e-4 단위 이하로 같다", () => {
    const rand = rng(2020);
    const cam = createCamera();
    const floor = new Plane(new Vector3(0, 1, 0), 0);
    const ray = new Raycaster();
    forEachPhone((size, offsetY, target) => {
      configureCamera(cam, target, size, offsetY);
      for (let i = 0; i < 20; i++) {
        const sx = rand() * size.w;
        const sy = rand() * size.h;
        ray.setFromCamera(new Vector2((sx / size.w) * 2 - 1, -((sy / size.h) * 2 - 1)), cam);
        const hit = ray.ray.intersectPlane(floor, new Vector3());
        expect(hit).not.toBeNull();
        const ref = screenToGround(sx, sy, target, size, offsetY);
        expect(Math.abs(hit!.x - ref.x)).toBeLessThanOrEqual(1e-4);
        expect(Math.abs(hit!.z - ref.z)).toBeLessThanOrEqual(1e-4);
      }
    });
  });

  it("프러스텀 높이 = 캔버스 높이 ÷ PX_PER_UNIT, 폭도 같은 배율(폰 크기와 무관한 고정 배율)", () => {
    const cam = createCamera();
    for (const size of STAGE_SIZES) {
      configureCamera(cam, { x: 0, z: 0 }, size, 0);
      expect(cam.top - cam.bottom).toBeCloseTo(size.h / PX_PER_UNIT, 9);
      expect(cam.right - cam.left).toBeCloseTo(size.w / PX_PER_UNIT, 9);
    }
  });

  it("offsetY 는 setViewOffset 으로 장면을 위로 올린다: 같은 점의 sy 가 offsetY 만큼 줄어든다", () => {
    const cam = createCamera();
    const size = { w: 390, h: 844 };
    const target = { x: 0, z: 0 };
    const at = (off: number) => {
      configureCamera(cam, target, size, off);
      const ndc = new Vector3(1, 0, 1).project(cam);
      return ((1 - ndc.y) / 2) * size.h;
    };
    expect(at(0) - at(70)).toBeCloseTo(70, 6);
  });
});

describe("카메라 zoom = camera.ts zoom (08-10, 가정 A1: 과반 연출 확대 1.08)", () => {
  const ZOOM = 1.08;
  /** 화면 안의 표본 월드 점 9개(목표 둘레 3×3) */
  const samples = (target: { x: number; z: number }) => {
    const out: { x: number; y: number; z: number }[] = [];
    for (const dx of [-3, 0, 3]) for (const dz of [-2.5, 0, 2.5]) out.push({ x: target.x + dx, y: dz === 0 ? 0 : 1.2, z: target.z + dz });
    return out;
  };

  it("표본 점 9개 × 폰 6개: Vector3.project 화면 좌표가 groundToScreen(…, 1.08) 과 1e-4 이하로 같다", () => {
    const cam = createCamera();
    let checked = 0;
    forEachPhone((size, offsetY, target) => {
      configureCamera(cam, target, size, offsetY, ZOOM);
      for (const p of samples(target)) {
        const ndc = new Vector3(p.x, p.y, p.z).project(cam);
        const sx = ((ndc.x + 1) / 2) * size.w;
        const sy = ((1 - ndc.y) / 2) * size.h;
        const ref = groundToScreen(p, target, size, offsetY, ZOOM);
        expect(Math.abs(sx - ref.sx)).toBeLessThanOrEqual(1e-4);
        expect(Math.abs(sy - ref.sy)).toBeLessThanOrEqual(1e-4);
        checked++;
      }
    });
    expect(checked).toBe(6 * 2 * 2 * 9);
  });

  it("바닥 Raycaster 교점이 screenToGround(…, 1.08) 과 1e-4 단위 이하로 같다", () => {
    const rand = rng(3030);
    const cam = createCamera();
    const floor = new Plane(new Vector3(0, 1, 0), 0);
    const ray = new Raycaster();
    forEachPhone((size, offsetY, target) => {
      configureCamera(cam, target, size, offsetY, ZOOM);
      for (let i = 0; i < 20; i++) {
        const sx = rand() * size.w;
        const sy = rand() * size.h;
        ray.setFromCamera(new Vector2((sx / size.w) * 2 - 1, -((sy / size.h) * 2 - 1)), cam);
        const hit = ray.ray.intersectPlane(floor, new Vector3());
        expect(hit).not.toBeNull();
        const ref = screenToGround(sx, sy, target, size, offsetY, ZOOM);
        expect(Math.abs(hit!.x - ref.x)).toBeLessThanOrEqual(1e-4);
        expect(Math.abs(hit!.z - ref.z)).toBeLessThanOrEqual(1e-4);
      }
    });
  });

  it("프러스텀 크기는 캔버스 ÷ (PX_PER_UNIT × zoom) 이고, zoom 을 생략하면 1 과 같다", () => {
    const cam = createCamera();
    const size = { w: 390, h: 844 };
    configureCamera(cam, { x: 0, z: 0 }, size, 0, ZOOM);
    expect(cam.top - cam.bottom).toBeCloseTo(size.h / (PX_PER_UNIT * ZOOM), 9);
    expect(cam.right - cam.left).toBeCloseTo(size.w / (PX_PER_UNIT * ZOOM), 9);
    configureCamera(cam, { x: 0, z: 0 }, size, 0);
    const omitted = cam.top - cam.bottom;
    configureCamera(cam, { x: 0, z: 0 }, size, 0, 1);
    expect(cam.top - cam.bottom).toBe(omitted);
    expect(omitted).toBeCloseTo(size.h / PX_PER_UNIT, 9);
  });

  it("zoom 1.08 에서도 offsetY 는 화면 픽셀 그대로 장면을 올린다(확대되지 않는다)", () => {
    const cam = createCamera();
    const size = { w: 390, h: 844 };
    const at = (off: number) => {
      configureCamera(cam, { x: 0, z: 0 }, size, off, ZOOM);
      const ndc = new Vector3(1, 0, 1).project(cam);
      return ((1 - ndc.y) / 2) * size.h;
    };
    expect(at(0) - at(70)).toBeCloseTo(70, 6);
  });
});

describe("renderer.ts (three 값 import 없음)", () => {
  it("`from \"three\"` 가 있는 줄은 모두 import type 이다", () => {
    const src = readFileSync(resolve(process.cwd(), "src/world/renderer.ts"), "utf8");
    const lines = src.split("\n").filter((l) => /from\s+["']three["']/.test(l));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).toMatch(/^\s*import\s+type\b/);
    expect(src).not.toMatch(/from\s+["']three\/examples/);
  });
});

describe("nextLadderStep 기본 (확장은 ladder.test.ts)", () => {
  it("45fps 미만이고 step < 3 이면 한 단계 내린다", () => {
    expect(nextLadderStep(0, 44.9)).toBe(1);
    expect(nextLadderStep(2, 30)).toBe(3);
  });
  it("3단계 이상·45fps 이상이면 그대로(되돌리지 않음)", () => {
    expect(nextLadderStep(3, 10)).toBe(3);
    expect(nextLadderStep(1, 50)).toBe(1);
    expect(nextLadderStep(0, 45)).toBe(0);
  });
});

describe("createThreeRenderer 실패 경로", () => {
  it("WebGL 컨텍스트를 만들 수 없으면 UnsupportedRendererError 로 실패하고 캔버스를 남기지 않는다", async () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    await expect(createThreeRenderer({ host, width: 390, height: 664, budgetStep: 0, allowSoftware: false })).rejects.toBeInstanceOf(UnsupportedRendererError);
    expect(host.querySelector("canvas")).toBeNull();
    host.remove();
  });
});
