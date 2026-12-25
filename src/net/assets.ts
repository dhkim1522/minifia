// 그림 URL 의 단일 출처. 그림 경로를 화면마다 문자열로 흩뿌리지 않는다.
// 파일 이름의 @ 는 URL 에서 %40 으로 쓴다(정적 에셋 서빙이 @ 를 307 리다이렉트한다).
import { preload } from "react-dom";
import type { AnimalId } from "../../shared/game/animals";
import { DEFAULT_LOOK } from "../../shared/game/look";
import { ROLE_IDS } from "../../shared/game/roles";
import type { RoleId } from "../../shared/game/roles";
import type { OutfitId } from "../../shared/protocol";
import { SCENES } from "../game/scenes";
import type { SceneId } from "../game/scenes";

// design/design-system/components/bundle.js 의 FIGURE_IDS 와 같다. 자리 번호 → 인물.
export const FIGURE_IDS = [
  "fig1_boy_brown",
  "fig2_boy_black",
  "fig3_boy_blonde",
  "fig4_girl_brown",
  "fig5_girl_black",
  "fig6_girl_auburn",
  "fig7_boy_blackhat",
  "fig8_girl_tanhat",
] as const;

export type BackdropLayout = "entry" | "game";
/** entry(입구) 구도 그림은 lobby 장면 하나뿐이다. */
export type EntryScene = "lobby";
export type PreloadItem = { href: string; imageSrcSet?: string };

/**
 * 정적 그림 주소 끝에 붙이는 값. 파일 이름이 같아도 그림을 바꾼 배포가 바로 보이게 한다
 * (정적 그림 캐시가 max-age 1일이라 같은 주소는 하루 동안 옛 그림이 나온다). 그림을 바꾸면 값을 바꾼다.
 */
export const ASSET_VERSION = "noir-16";
/** 입장 배경은 캐릭터·맵 그림과 별도로 갱신한다. */
export const ENTRY_ART_VERSION = "home-table-5";
/** 앱 아이콘과 공유 그림. index.html·매니페스트·약관 화면이 같은 값을 쓴다. */
export const BRAND_ART_VERSION = "fox-1";
export const STATIONERY_VERSION = "stationery-1";
export const PARTICIPANT_PORTRAIT_VERSION = "bust-5";

type StationeryAsset = "paper" | "will-paper" | "seal" | "role-front" | "role-back" | "note" | "keyword-ivory-note" | `journal-${JournalRole}`;

export function stationeryArt(asset: StationeryAsset): string {
  return `/stationery/${asset}.webp?v=${STATIONERY_VERSION}`;
}

// 파일 이름의 @ 는 URL 에서 %40 으로 쓴다.
function png(dir: "table" | "roles", id: string, scale: 2 | 4): string {
  return `/characters/${dir}/${id}_default%40${scale}x.png?v=${ASSET_VERSION}`;
}

function animalImageSrc(animal: AnimalId, filename: string): string {
  return `/characters/animals/${animal}/${filename}?v=${ASSET_VERSION}`;
}

/** 공개 캐릭터 얼굴. 채팅과 대상 선택에서 같은 동물 이미지를 쓴다. */
export function animalFaceSrc(animal: AnimalId): string {
  return animalImageSrc(animal, "face.png");
}

function animalArt(animal: AnimalId, form: string, density: "figure" | "role"): { src: string; srcSet: string } {
  const src = animalImageSrc(animal, `${form}-sm.png`);
  const large = animalImageSrc(animal, `${form}-lg.png`);
  return { src, srcSet: density === "figure" ? `${src} 2x, ${large} 4x` : `${src} 1x, ${large} 2x` };
}

export function animalFigureSrc(animal: AnimalId): { src: string; srcSet: string } {
  return animalArt(animal, "figure", "figure");
}

export function animalRoleArtSrc(animal: AnimalId, role: RoleId): { src: string; srcSet: string } {
  return animalArt(animal, role === "citizen" ? "figure" : role, "role");
}

// 인물은 72px 로 표시한다. 밀도 기술자는 파일 폭 ÷ 표시 폭이라 @2x 파일은 2x, @4x 파일은 4x 다.
// 2배 화면이 @4x 를 받지 않는다. src 는 @2x.
export function figureSrc(seat: number, animal?: AnimalId): { src: string; srcSet: string } {
  if (animal !== undefined) return animalFigureSrc(animal);
  const id = FIGURE_IDS[((seat % FIGURE_IDS.length) + FIGURE_IDS.length) % FIGURE_IDS.length]!;
  return { src: png("table", id, 2), srcSet: `${png("table", id, 2)} 2x, ${png("table", id, 4)} 4x` };
}

// 대상 선택과 기록에 쓰는 좌석별 얼굴. 맵과 같은 미니어처 모델에서 렌더한다.
export function faceSrc(seat: number, animal?: AnimalId): string {
  if (animal !== undefined) return animalFaceSrc(animal);
  return `/characters/faces/face-${((seat % 8) + 8) % 8}.png?v=${ASSET_VERSION}`;
}

// 자리 구분색 --seat-1~8 (WR-02). 좌석 0~7 → 1~8 이라 faceSrc 와 같은 정규화에 +1 을 한다.
export function seatColorVar(seat: number): string {
  return `var(--seat-${(((seat % 8) + 8) % 8) + 1})`;
}

/** 옷장 카드에는 지금 동물의 의상을 보여 준다. 기본 코트는 전신 그림을 공유한다. */
export function outfitCardSrc(id: OutfitId, animal?: AnimalId): string {
  if (animal !== undefined) return animalImageSrc(animal, `${id === "coat" ? "figure" : id}-sm.png`);
  return `/outfits/outfit-${id}.png?v=${ASSET_VERSION}`;
}

/** 참가자 카드 전용 상반신은 실제 모델과 공개 의상으로 렌더한다. */
export function participantPortraitSrc(seat: number, animal?: AnimalId, outfit: OutfitId = DEFAULT_LOOK): string {
  if (animal === undefined) return figureSrc(seat).src;
  return `/characters/animals/${animal}/participant-${outfit}.webp?v=${PARTICIPANT_PORTRAIT_VERSION}`;
}

// 직업 그림은 150px 로 표시한다. @2x 파일은 1x, @4x 파일은 2x. 역할을 보낼 수 있는 화면에서만 쓴다.
export function roleArtSrc(role: RoleId, animal?: AnimalId): { src: string; srcSet: string } {
  if (animal !== undefined) return animalRoleArtSrc(animal, role);
  return { src: png("roles", role, 2), srcSet: `${png("roles", role, 2)} 1x, ${png("roles", role, 4)} 2x` };
}

export type JournalRole = "police" | "mafia" | "doctor";
export type JournalSlot = "cover" | "page" | "icon";

const JOURNAL_ROLES: readonly JournalRole[] = ["police", "mafia", "doctor"];

// 일지 표지는 역할별이고 속지는 공용이다. 아이콘은 벡터 그림을 유지한다.
export function journalArt(role: JournalRole, slot: JournalSlot): { src: string; srcSet?: string } {
  if (slot === "cover") return { src: stationeryArt(`journal-${role}`) };
  if (slot === "page") return { src: stationeryArt("paper") };
  return { src: `/journals/journal_${role}_icon.svg?v=${ASSET_VERSION}` };
}

/** 배경 그림 주소의 단일 출처: /backgrounds/bg_{layout}_{장면 파일 조각}.webp?v=버전. 장면 목록은 src/game/scenes.ts. */
export function backdropUrl(layout: "entry", scene: EntryScene): string;
export function backdropUrl(layout: "game", scene: SceneId): string;
export function backdropUrl(layout: BackdropLayout, scene: SceneId): string {
  if (layout === "entry") return `/backgrounds/noir-entry.webp?v=${ENTRY_ART_VERSION}`;
  return `/backgrounds/bg_${layout}_${SCENES[scene].file}.webp?v=${ASSET_VERSION}`;
}

/** 넓은 PC 창의 입장 배경은 가로 그림이다(결정 0137). entry.css 의 미디어 쿼리와 같은 조건을 쓴다. */
export const ENTRY_WIDE_QUERY = "(min-width: 900px) and (min-height: 560px) and (min-aspect-ratio: 1 / 1)";
export const ENTRY_WIDE_URL = `/backgrounds/noir-entry-wide.webp?v=${ENTRY_ART_VERSION}`;

/** 입장·대기실 배경을 먼저 받는다. 캐릭터는 공개 명단의 동물만 읽는다. */
export function entryPreloadList(wide = false): PreloadItem[] {
  return [{ href: wide ? ENTRY_WIDE_URL : backdropUrl("entry", "lobby") }, { href: backdropUrl("game", "lobby") }];
}

/**
 * 대기실·배정 동안 직업 그림 4종, 아침·낮·밤 배경과 종이 소품을 미리 받는다.
 * 해질녘 배경은 낮 토론 진입 때 따로 받는다(duskPreloadList).
 * 어떤 역할이든 같은 목록 — 요청 패턴으로 역할이 드러나지 않는다(Pitfall 20).
 */
export function rolePreloadList(animal?: AnimalId): PreloadItem[] {
  const arts = ROLE_IDS.map((role) => {
    const { src, srcSet } = roleArtSrc(role, animal);
    return { href: src, imageSrcSet: srcSet };
  });
  // 일지 표지와 아이콘도 역할과 무관하게 모두 받는다(T-03.1-18).
  const journals = JOURNAL_ROLES.flatMap((role) => [
    { href: journalArt(role, "cover").src },
    { href: journalArt(role, "icon").src },
  ]);
  const stationery = (["role-front", "role-back", "paper", "will-paper", "seal", "note", "keyword-ivory-note"] as const)
    .map((asset) => ({ href: stationeryArt(asset) }));
  return [
    ...arts,
    { href: backdropUrl("game", "morning") },
    { href: backdropUrl("game", "day") },
    { href: backdropUrl("game", "night") },
    ...journals,
    ...stationery,
  ];
}

/**
 * 낮 토론 진입 때 미리 받는다: 해질녘 배경 하나(P-17). 투표·공개·변론·처형에서 이 한 장을 쓴다.
 * 처음 쓰일 때 불러오면 1.2초 상한(SCENE_IMAGE_WAIT_MS) 안에 크로스페이드가 늦을 수 있어 낮 토론 진입 때 하나를 미리 받는다.
 * 인자가 없는 고정 목록이다 — 어떤 역할이든 같은 요청이라 요청 패턴으로 역할이 드러나지 않는다(Pitfall 20, T-04-42).
 */
export function duskPreloadList(): PreloadItem[] {
  return [{ href: backdropUrl("game", "dusk") }];
}

function preloadImages(list: PreloadItem[]): void {
  for (const item of list) {
    if (item.imageSrcSet) preload(item.href, { as: "image", imageSrcSet: item.imageSrcSet });
    else preload(item.href, { as: "image" });
  }
}

// react-dom preload: 같은 href 중복 호출은 한 번과 같다.
export function preloadEntryAssets(wide = false): void {
  preloadImages(entryPreloadList(wide));
}

export function preloadRoleAssets(animal?: AnimalId): void {
  preloadImages(rolePreloadList(animal));
}

export function preloadDuskAssets(): void {
  preloadImages(duskPreloadList());
}
