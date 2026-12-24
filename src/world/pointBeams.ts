// 동시 지목 공개의 빛 선(개편 3-1): 가리킨 사람의 손에서 지목된 사람까지 곧게 뻗는다. 누가 누구를 가리켰는지는 서버가 이미 모두에게 보낸 값이다.
import { AdditiveBlending, CylinderGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from "three";

export interface PointBeam { from: { x: number; z: number }; to: { x: number; z: number } }

export interface PointBeams {
  root: Group;
  /** beams 를 grow(0~1)만큼 뻗고 alpha 로 비춘다. null 이면 끈다 */
  set(beams: readonly PointBeam[] | null, grow: number, alpha: number): void;
  dispose(): void;
}

/** 손과 가슴 높이, 몸 가운데에서 탁자 쪽으로 나온 거리(월드 단위) */
const HAND_Y = 1.0;
const CHEST_Y = 1.08;
const HAND_OUT = 0.42;
const UP = new Vector3(0, 1, 0);

export function createPointBeams(): PointBeams {
  const root = new Group();
  root.visible = false;
  const geometry = new CylinderGeometry(0.007, 0.018, 1, 6, 1, true).translate(0, 0.5, 0);
  const material = new MeshBasicMaterial({ color: 0xffcd82, transparent: true, opacity: 0, blending: AdditiveBlending, depthWrite: false, toneMapped: false });
  const pool: Mesh[] = [];
  const dir = new Vector3();
  return {
    root,
    set(beams, grow, alpha) {
      root.visible = beams !== null && beams.length > 0 && alpha > 0;
      if (!root.visible || beams === null) return;
      material.opacity = alpha;
      while (pool.length < beams.length) {
        const mesh = new Mesh(geometry, material);
        mesh.frustumCulled = false;
        pool.push(mesh);
        root.add(mesh);
      }
      pool.forEach((mesh, i) => {
        const beam = beams[i];
        mesh.visible = beam !== undefined;
        if (beam === undefined) return;
        const { from, to } = beam;
        const d = Math.hypot(to.x - from.x, to.z - from.z);
        if (d < 0.01) { mesh.visible = false; return; }
        const k = HAND_OUT / d;
        mesh.position.set(from.x + (to.x - from.x) * k, HAND_Y, from.z + (to.z - from.z) * k);
        dir.set(to.x, CHEST_Y, to.z).sub(mesh.position);
        const length = Math.max(0.01, dir.length() - 0.3);
        mesh.quaternion.setFromUnitVectors(UP, dir.normalize());
        mesh.scale.set(1, length * Math.max(0.01, grow), 1);
      });
    },
    dispose() {
      geometry.dispose();
      material.dispose();
    },
  };
}
