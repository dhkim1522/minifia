/// <reference types="node" />
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../helpers/singleLineErrors";
import { installMemoryStorage } from "../helpers/memoryStorage";
import { Home } from "../../src/screens/Home";

// G-01-1b: 첫 화면 입력 카드의 글자 대비.
// 화면 클래스(DOM) → ds.css 규칙 → 토큰 hex → WCAG 대비 순서로 이어서 잰다.
// 입력칸 면은 --noir-inset, 라벨이 놓이는 상자는 --noir-frame-high(그러데이션의 밝은 쪽)로 잰다.

type Rgb = [number, number, number];

// `?raw` 로 읽은 CSS 는 vitest 가 CSS 를 처리해 빈 문자열이 된다(sheet.test.tsx 와 같은 사정). 파일을 직접 읽는다.
const dsCss = readFileSync("src/styles/ds.css", "utf8");
const tokensCss = readFileSync("src/styles/tokens.css", "utf8");

beforeEach(() => {
  installMemoryStorage();
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

// tokens.css 원문에서 `--name: #rrggbb;` 의 색을 RGB 세 수로 돌려준다.
function tokenHex(name: string): Rgb {
  const m = new RegExp(`--${name}:\\s*#([0-9a-fA-F]{6})\\s*;`).exec(tokensCss);
  if (!m) throw new Error(`tokens.css 에 --${name} 색 토큰이 없다`);
  const hex = m[1] as string;
  return [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];
}

const stripComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

const normalizeSelectors = (list: string) =>
  list
    .split(",")
    .map((s) => s.trim().replace(/\s+/g, " "))
    .join(", ");

// 선택자 목록 전체가 규칙 시작부터 정확히 일치하는 블록들을 모아 `속성 → 값` 맵으로 합친다(뒤 규칙이 이긴다).
// `.mf-field__label` 이 `.mf-field__label--x` 나 후손 선택자 규칙에 걸리지 않는다.
function declsOf(css: string, selector: string): Record<string, string> {
  const want = normalizeSelectors(selector);
  const out: Record<string, string> = {};
  let found = false;
  for (const m of stripComments(css).matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (normalizeSelectors(m[1] as string) !== want) continue;
    found = true;
    for (const decl of (m[2] as string).split(";")) {
      const i = decl.indexOf(":");
      if (i < 0) continue;
      out[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
    }
  }
  if (!found) throw new Error(`ds.css 에 ${selector} 규칙이 없다`);
  return out;
}

// `var(--gray-100)` 에서 토큰 이름 `gray-100` 을 돌려준다. 그 모양이 아니면 null.
function tokenOf(value: string | undefined): string | null {
  const m = /^var\(--([a-z0-9-]+)\)$/.exec((value ?? "").trim());
  return m ? (m[1] as string) : null;
}

const channel = (v: number) => {
  const s = v / 255;
  return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
};
const luminance = ([r, g, b]: Rgb) => 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);

// WCAG 2 상대 휘도 비.
function contrast(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

// 불투명도 alpha 의 전경색을 면 위에 합성한 색.
function composite(fg: Rgb, bg: Rgb, alpha: number): Rgb {
  return [0, 1, 2].map((i) => Math.round(fg[i]! * alpha + bg[i]! * (1 - alpha))) as Rgb;
}

const SURFACE = tokenHex("noir-inset");

// 규칙의 속성이 var(--토큰) 이어야 하고 그 토큰의 RGB 를 돌려준다.
function tokenColor(selector: string, prop: string): { name: string | null; rgb: Rgb | null } {
  const name = tokenOf(declsOf(dsCss, selector)[prop]);
  return { name, rgb: name ? tokenHex(name) : null };
}

describe("G-01-1b 첫 화면 입력 글자 대비", () => {
  it("G-01-1b: 입력 라벨은 본문 글자색(noir-paper)이고 상자 면 위에서 12:1 이상이다", () => {
    render(<Home onEnterRoom={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "방 만들기" }));
    expect(screen.getByText("닉네임").classList.contains("mf-field__label")).toBe(true);
    const { name, rgb } = tokenColor(".mf-field__label", "color");
    expect(name).toBe("noir-paper");
    expect(contrast(rgb as Rgb, tokenHex("noir-frame-high"))).toBeGreaterThanOrEqual(12);
  });

  it("G-01-1b: 입력칸 힌트는 noir-silver 불투명도 1 이고 면 위 7:1 이상이다", () => {
    render(<Home onEnterRoom={vi.fn()} />);
    expect(screen.getByPlaceholderText("방 코드 6자리").classList.contains("mf-field__input")).toBe(true);
    const selector = ".mf-field__input::placeholder";
    const { name, rgb } = tokenColor(selector, "color");
    expect(name).toBe("noir-silver");
    const opacity = Number(declsOf(dsCss, selector)["opacity"]);
    expect(opacity).toBe(1);
    expect(contrast(composite(rgb as Rgb, SURFACE, opacity), SURFACE)).toBeGreaterThanOrEqual(7);
  });

  it("G-01-1b: 꺼진 버튼은 켜진 버튼보다 분명히 흐리면서 글자 대비 4.5:1 이상이다", () => {
    render(<Home onEnterRoom={vi.fn()} />);
    const join = screen.getByRole("button", { name: "참가" }) as HTMLButtonElement;
    expect(join.disabled).toBe(true);
    expect(join.classList.contains("mf-btn--secondary")).toBe(true);
    // 닉네임 시트의 제출 버튼은 닉네임이 비어 있으면 꺼진 주 버튼이다.
    fireEvent.click(screen.getByRole("button", { name: "방 만들기" }));
    const create = screen.getByRole("button", { name: "만들기" }) as HTMLButtonElement;
    expect(create.disabled).toBe(true);
    expect(create.classList.contains("mf-btn--primary")).toBe(true);
    // 비활성은 투명도가 아니라 색으로 나타낸다(결정 0141). 모든 누르는 부품이 같은 규칙을 쓴다.
    const off = declsOf(dsCss, "&:is(:disabled, [aria-disabled=\"true\"])");
    expect(off["opacity"]).toBeUndefined();
    const disabled = contrast(tokenHex(tokenOf(off["color"]) as string), tokenHex(tokenOf(off["background"]) as string));
    expect(disabled).toBeGreaterThanOrEqual(4.5);
    const primary = contrast(tokenHex("noir-key-ink"), tokenHex("noir-key"));
    const secondary = contrast(tokenHex("noir-paper"), tokenHex("noir-control"));
    for (const enabled of [primary, secondary]) expect(disabled).toBeLessThan(enabled * 0.7);
  });

  it("뜻이 있는 색과 고른 칸의 글자도 놓이는 면 위에서 4.5:1 이상이다", () => {
    for (const [fg, bg] of [
      ["noir-accent", "noir-control-on"], ["noir-danger", "noir-control"], ["noir-danger", "noir-danger-on"],
      ["noir-safe", "noir-control"], ["noir-safe", "noir-control-on"], ["noir-danger", "noir-panel"], ["noir-ink", "noir-slip"],
    ] as const) expect(contrast(tokenHex(fg), tokenHex(bg)), `${fg} / ${bg}`).toBeGreaterThanOrEqual(4.5);
  });

  it("G-01-1b 가드: ds.css 글자 크기는 14·16·24·36px 뿐이고 hex 색 리터럴이 없다(G-01-1a·UI-SPEC R1·R2 불변)", () => {
    const css = stripComments(dsCss);
    const sizes = [...css.matchAll(/font-size:\s*([^;}]+)/g)].map((m) => (m[1] as string).trim());
    expect(sizes.length).toBeGreaterThan(0);
    const outOfScale = sizes.filter((v) => !["14px", "16px", "24px", "36px"].includes(v));
    expect(outOfScale.join(",")).toBe("");
    const hexes = css.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
    expect(hexes.join(",")).toBe("");
  });
});
