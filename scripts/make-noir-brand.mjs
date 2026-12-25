// 앱 아이콘과 공개 배지·일지 장식을 내보낸다.
import { writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const root = (path) => fileURLToPath(new URL(`../${path}`, import.meta.url));
const save = (path, body) => writeFile(root(`public/${path}`), body);

// 앱 아이콘(결정 0137): 등불 빛 배경에 중절모와 선글라스를 쓴 여우. 원화는 scripts/render-entry-scene.mjs 가 굽는다.
const fox = root("design/app-icon/fox.png");
const ICON_BASE = 1024;
const LAMP = `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_BASE}" height="${ICON_BASE}">
  <radialGradient id="lamp" gradientUnits="userSpaceOnUse" cx="369" cy="266" r="999"><stop stop-color="#f0c988"/><stop offset=".26" stop-color="#a8793f"/><stop offset=".58" stop-color="#3a3140"/><stop offset="1" stop-color="#141b2c"/></radialGradient>
  <rect width="100%" height="100%" fill="url(#lamp)"/></svg>`;
const ROUND = `<svg xmlns="http://www.w3.org/2000/svg" width="${ICON_BASE}" height="${ICON_BASE}"><rect width="100%" height="100%" rx="230"/></svg>`;
const CLEAR = { create: { width: ICON_BASE, height: ICON_BASE, channels: 4, background: "#0000" } };

/** 투명한 정사각 안의 여우. shrink 로 줄이면 기기가 가장자리를 잘라도 귀와 모자가 남고, 어깨는 늘 아래 변에 닿는다. */
async function figure(shrink = 1) {
  const art = Math.round(ICON_BASE * 1.14 * shrink);
  const left = Math.round(ICON_BASE / 2 - art / 2);
  const top = Math.max(Math.round(ICON_BASE * -0.03), ICON_BASE - art);
  const cut = { left: Math.max(0, -left), top: Math.max(0, -top) };
  const input = await sharp(await sharp(fox).resize(art, art).toBuffer())
    .extract({ ...cut, width: Math.min(art, ICON_BASE), height: Math.min(art - cut.top, ICON_BASE - Math.max(0, top)) }).toBuffer();
  return sharp(CLEAR).composite([{ input, left: Math.max(0, left), top: Math.max(0, top) }]).png().toBuffer();
}
async function appIcon(size, { rounded = false, shrink = 1 } = {}) {
  const layers = [{ input: await figure(shrink) }, ...(rounded ? [{ input: Buffer.from(ROUND), blend: "dest-in" }] : [])];
  const icon = sharp(await sharp(Buffer.from(LAMP)).composite(layers).png().toBuffer()).resize(size, size);
  return (rounded ? icon : icon.removeAlpha()).png({ compressionLevel: 9 }).toBuffer();
}
for (const [name, size, options] of [
  ["favicon-32.png", 32, { rounded: true }],
  ["favicon-96.png", 96, { rounded: true }],
  ["apple-touch-icon.png", 180, {}],
  ["icon-192.png", 192, { rounded: true }],
  ["icon-512.png", 512, { rounded: true }],
  ["icon-maskable-512.png", 512, { shrink: 0.8 }],
]) await save(name, await appIcon(size, options));
// 앱으로 옮길 때 쓸 원본(모서리는 기기가 자른다)
const native = (path, bytes) => writeFile(root(`design/app-icon/${path}`), bytes);
await native("minifia-app-icon-1024.png", await appIcon(ICON_BASE));
await native("ios/AppIcon-1024.png", await appIcon(ICON_BASE));
await native("android/ic_launcher-512-playstore.png", await appIcon(512));
await native("android/ic_launcher_background-432.png", await sharp(Buffer.from(LAMP)).resize(432, 432).png().toBuffer());
await native("android/ic_launcher_foreground-432.png", await sharp(await figure(0.62)).resize(432, 432).png().toBuffer());

await save("characters/host/host_badge.svg", `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96" width="96" height="96">
  <path d="M48 3 87 25v46L48 93 9 71V25Z" fill="#172536" stroke="#bc9464" stroke-width="4"/>
  <path d="m24 33 12 10 12-16 12 16 12-10-5 29H29Z" fill="#e8c38f"/>
  <path d="M29 62h38v7H29Z" fill="#a4774b"/>
  <path d="m48 44 5 6-5 6-5-6Z" fill="#206080"/>
</svg>\n`);

const journals = {
  police: { color: "#9ec2ff", icon: '<circle cx="10" cy="10" r="5.5"/><path d="m14 14 6 6M8 8l2-1"/>', cover: '<circle cx="309" cy="20" r="5.5"/><path d="M313 24L319 30 M307 18L309 17"/>' },
  mafia: { color: "#f2556a", icon: '<path d="M3 16c3-3 15-3 18 0-4 4-14 4-18 0Zm4-2 1-6 4 2 4-2 1 6M12 10v4"/>', cover: '<path d="M302 26 C305 23 317 23 320 26 C316 30 306 30 302 26 Z M306 24 L307 18 L311 20 L315 18 L316 24 M311 20 V24"/>' },
  doctor: { color: "#8fd0bf", icon: '<path d="M9 4h6v5h5v6h-5v5H9v-5H4V9h5Z"/>', cover: '<path d="M308 14 H314 V19 H319 V25 H314 V30 H308 V25 H303 V19 H308 Z"/>' },
};
for (const [role, { color, icon, cover }] of Object.entries(journals)) {
  const base = `xmlns="http://www.w3.org/2000/svg" fill="none" stroke="${color}"`;
  const round = 'stroke-linecap="round" stroke-linejoin="round"';
  await save(`journals/journal_${role}_icon.svg`, `<svg ${base} viewBox="0 0 24 24" width="24" height="24" stroke-width="2" ${round}>${icon}</svg>\n`);
  await save(`journals/journal_${role}_cover.svg`, `<svg ${base} viewBox="0 0 358 44" width="358" height="44" preserveAspectRatio="xMaxYMid slice" stroke-opacity=".46" ${round}>
    <path d="M222 41 H347 L354 34 V10 L347 3 H222 M232 37 H344 L350 31 V13 L344 7 H232"/>
    <path d="M264 11 V33 M269 15 V29 M274 19 V25 M279 22 H294 M327 22 H343 M264 23 L259 27 L254 23 L259 19 Z"/>
    <g stroke-width="1.6">${cover}</g>
  </svg>\n`);
  await save(`journals/journal_${role}_page.svg`, `<svg ${base} viewBox="0 0 8 52" preserveAspectRatio="none" stroke-opacity=".12">
    <path d="M0 49.5 H8 M0 51.5 H8" vector-effect="non-scaling-stroke"/>
  </svg>\n`);
}
