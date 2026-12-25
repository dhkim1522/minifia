// 로컬 Vite 서버의 실제 맵·동물 모델로 홈 장면·공유 그림·아이콘 원화를 굽는다. 런타임에서는 구운 그림만 읽는다.
// node scripts/render-entry-scene.mjs http://127.0.0.1:5173 [phone,wide,og,icon] — 고르지 않으면 모두 굽는다.
// 아이콘 원화를 새로 구웠으면 node scripts/make-noir-brand.mjs 로 크기별 파일을 만든다.
import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright-core";
import sharp from "sharp";
import { findChrome } from "./e2e/lib.mjs";

const origin = new URL(process.argv[2] ?? "http://127.0.0.1:5173");
if (!["localhost", "127.0.0.1"].includes(origin.hostname)) throw new Error("로컬 개발 서버 주소가 필요합니다.");
const only = process.argv[3]?.split(",");
const wants = (name) => !only || only.includes(name);
const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));

// 인물은 [동물, 옷, 좌석, 시선], 카메라는 [화각, 위치, 보는 곳].
const PHONE = {
  size: [1200, 1800], exposure: 1.15, light: "talk", fill: true,
  cast: [["rabbit", "mafia", 6, -0.33], ["fox", "coat", 2, 0.12], ["elephant", "coat", 7, 0.24]],
  // 좁은 휴대폰이 그림 양쪽을 잘라도 세 얼굴과 중앙 램프가 남는다.
  camera: [107, [0, 1.63, 2.32], [0.08, 1.14, -1.06]],
};
const WIDE = {
  size: [2560, 1600], exposure: 1.15, light: "talk", fill: true,
  cast: [["elephant", "coat", 4, 0.2], ["rabbit", "mafia", 6, -0.33], ["fox", "coat", 2, 0.12], ["lion", "coat", 7, 0.24], ["penguin", "coat", 5, -0.2]],
  camera: [58, [0, 1.95, 3.3], [0, 1.1, -1.06]],
};
// 공유 그림: 방은 어둡게 두고 테이블 위 등 하나로 얼굴을 비춘다(결정 0137).
const SHARE = {
  size: [2400, 1260], exposure: 1.1, light: "night", dim: 0.4,
  cast: [["elephant", "coat", 4, 0.2], ["rabbit", "coat", 6, -0.2], ["fox", "mafia", 2, 0], ["lion", "coat", 7, 0.2], ["penguin", "coat", 5, -0.2]],
  camera: [46, [0, 1.62, 3.0], [0, 1.72, -1.2]],
  lamp: true,
};

const decode = (dataUrl) => Buffer.from(dataUrl.split(",")[1], "base64");

/** 상한 안에 드는 가장 좋은 화질의 WebP 를 저장한다. */
async function saveWebp(path, png, width, height, limitKB) {
  const source = sharp(png).resize(width, height);
  for (const quality of [86, 80, 74]) {
    const bytes = await source.clone().webp({ quality, effort: 6 }).toBuffer();
    if (bytes.length <= limitKB * 1024) return writeFile(root(path), bytes);
  }
  throw new Error(`${path} 가 ${limitKB}KiB를 넘었습니다.`);
}

const browser = await chromium.launch({ executablePath: findChrome(process.platform, process.env, existsSync), headless: true });
try {
  const page = await browser.newPage();
  const entry = new URL("/__entry-composition", origin).href;
  await page.route(entry, route => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }));
  await page.goto(entry);
  await page.evaluate(async () => {
    const THREE = await import("/node_modules/three/build/three.module.js");
    const { buildBarScene } = await import("/src/world/maps/bar.ts");
    const { createSeatedBarArt } = await import("/src/world/barAssets/seated-bar.ts");
    const { createCharacter, figForSeat } = await import("/src/world/character.ts");
    const { LADDER } = await import("/src/world/renderer.ts");
    const { BAR_SEAT_HEIGHT, BAR_SEATS_FX, UNIT } = await import("/shared/game/map.ts");

    function makeRenderer(width, height, exposure) {
      const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true });
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = exposure;
      renderer.setSize(width, height, false);
      renderer.setClearColor("#070a12", 0);
      return renderer;
    }

    window.renderTable = async ({ size: [width, height], exposure, light, dim = 1, fill, lamp, cast, camera: [fov, from, to] }) => {
      const bar = buildBarScene(LADDER[0], { compact: true, omitCenterSeats: true });
      await bar.woodReady;
      const seated = createSeatedBarArt(bar);
      bar.setCenterTable(true);
      bar.setLighting(light);
      seated.setConversationLighting(true);
      const renderer = makeRenderer(width, height, exposure);
      renderer.setClearColor("#070a12", 1);
      bar.root.traverse(node => { if (node.isLight) node.intensity *= dim; });

      // 인물은 실제 바의 좌석에 앉아 테이블 가운데를 본다.
      const subjects = cast.map(([animal, outfit, seat, gaze]) => {
        const actor = createCharacter(0, outfit, undefined, animal);
        const [x, z] = BAR_SEATS_FX[seat];
        actor.root.position.set(x / UNIT, BAR_SEAT_HEIGHT - 0.30, z / UNIT);
        actor.setYaw(Math.atan2(-x, -z));
        actor.setSeated(true, false);
        actor.setGaze(gaze, 0);
        actor.update(0, 0, false);
        if (lamp) actor.root.traverse(node => { if (node.isMesh) node.castShadow = true; });
        bar.root.add(actor.root);
        return actor;
      });
      if (fill) {
        const front = new THREE.DirectionalLight("#c1d6fc", 0.62);
        front.position.set(0.3, 2, 4);
        bar.root.add(front);
      }
      if (lamp) {
        const spot = new THREE.SpotLight("#ffd9a0", 30, 0, 0.85, 0.8, 2);
        spot.castShadow = true;
        spot.shadow.mapSize.set(2048, 2048);
        spot.shadow.bias = -0.0006;
        spot.shadow.normalBias = 0.03;
        spot.position.set(0, 3.5, -0.3);
        spot.target.position.set(0, 0.7, -0.4);
        bar.root.add(new THREE.HemisphereLight("#8ea6dc", "#1a1420", 0.35), spot, spot.target);
      }
      const camera = new THREE.PerspectiveCamera(fov, width / height, 0.05, 50);
      camera.position.set(...from);
      camera.lookAt(...to);
      renderer.render(bar.root, camera);
      const result = renderer.domElement.toDataURL();
      for (const subject of subjects) subject.dispose();
      bar.dispose();
      renderer.dispose();
      return result;
    };

    // 앱 아이콘 원화: 중절모와 선글라스를 쓴 여우의 얼굴. 배경은 make-noir-brand.mjs 가 칠한다.
    window.renderFox = (size) => {
      const renderer = makeRenderer(size, size, 1.1);
      const scene = new THREE.Scene();
      const actor = createCharacter(figForSeat(0), "mafia", undefined, "fox");
      for (const part of actor.root.children) if (part.isMesh) part.visible = false;
      actor.root.rotation.y = -0.2;
      scene.add(actor.root);
      actor.root.updateMatrixWorld(true);
      const center = new THREE.Box3().setFromObject(actor.root.getObjectByName("neck")).getCenter(new THREE.Vector3());
      const light = (color, intensity, x, y, z) => {
        const lamp = new THREE.DirectionalLight(color, intensity);
        lamp.position.set(center.x + x, center.y + y, center.z + z);
        lamp.target.position.copy(center);
        scene.add(lamp, lamp.target);
      };
      scene.add(new THREE.HemisphereLight("#9db4e0", "#2a2233", 1.15));
      light("#ffd596", 3.1, -2.6, 3.4, 3.6);
      light("#6f98e8", 2.6, 3.4, 1.6, -2.6);
      const camera = new THREE.PerspectiveCamera(24, 1, 0.1, 50);
      camera.position.set(center.x, center.y - 0.03, center.z + 2.95);
      camera.lookAt(center.x, center.y - 0.03, center.z);
      renderer.render(scene, camera);
      const result = renderer.domElement.toDataURL();
      actor.dispose();
      renderer.dispose();
      return result;
    };
  });
  const renderTable = async (shot) => decode(await page.evaluate((options) => window.renderTable(options), shot));

  if (wants("phone")) await saveWebp("public/backgrounds/noir-entry.webp", await renderTable(PHONE), 900, 1350, 96);
  if (wants("wide")) await saveWebp("public/backgrounds/noir-entry-wide.webp", await renderTable(WIDE), 1920, 1200, 160);
  if (wants("icon")) await writeFile(root("design/app-icon/fox.png"), decode(await page.evaluate(() => window.renderFox(1024))));
  if (wants("og")) {
    const art = (await renderTable(SHARE)).toString("base64");
    const font = readFileSync(root("design/fonts/DoHyeon-og-subset.ttf")).toString("base64");
    const card = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 2 });
    await card.setContent(`<style>
      @font-face { font-family: Title; src: url(data:font/ttf;base64,${font}); }
      body { margin: 0; height: 630px; overflow: hidden; background: url(data:image/png;base64,${art}) 0 0 / 1200px 630px; }
      p { position: absolute; left: 0; right: 0; margin: 0; text-align: center; font-family: Title; line-height: 1; }
    </style><p style="top: 44px; font-size: 124px; color: #f6ead6">미니피아</p><p style="top: 176px; font-size: 44px; color: #e3cfa6">마피아 찾기 게임</p>`);
    await card.evaluate(() => document.fonts.ready);
    await sharp(await card.screenshot()).resize(1200, 630).png({ palette: true, colours: 256, dither: 1, effort: 10 }).toFile(root("public/og.png"));
  }
} finally {
  await browser.close();
}
