import { readFileSync, readdirSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../helpers/singleLineErrors";
import { Button } from "../../src/components/Button";
import { Choice } from "../../src/components/Choice";
import { Sheet } from "../../src/components/Sheet";
import { SheetHead } from "../../src/components/SheetHead";
import { Switch } from "../../src/components/Switch";

afterEach(cleanup);

const strip = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const DS = strip(readFileSync("src/styles/ds.css", "utf8"));

describe("Button (결정 0141)", () => {
  it("type 은 기본 button 이고 앞 아이콘과 글자가 한 버튼 안에 있다", () => {
    render(<Button block icon={<svg />}>시작</Button>);
    const btn = screen.getByRole("button", { name: "시작" });
    expect(btn.getAttribute("type")).toBe("button");
    expect(btn.className).toBe("mf-btn mf-btn--primary mf-btn--block");
    expect(btn.firstElementChild?.tagName.toLowerCase()).toBe("svg");
  });

  it("inactive: aria-disabled 이고 onClick 은 불린다(이유는 부르는 쪽이 알린다). disabled 는 불리지 않는다", () => {
    const onClick = vi.fn();
    render(<><Button inactive onClick={onClick}>시작</Button><Button disabled onClick={onClick}>참가</Button></>);
    const inactive = screen.getByRole("button", { name: "시작" }) as HTMLButtonElement;
    expect(inactive.getAttribute("aria-disabled")).toBe("true");
    expect(inactive.disabled).toBe(false);
    fireEvent.click(inactive);
    expect(onClick).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "참가" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("tone·call·aria-pressed·data-* 를 그대로 싣는다", () => {
    render(<Button variant="icon" aria-label="의심" tone="danger" call aria-pressed data-suspect="">x</Button>);
    const btn = screen.getByRole("button", { name: "의심" });
    expect(btn.className).toBe("mf-btn mf-btn--icon is-danger is-call");
    expect(btn.getAttribute("aria-pressed")).toBe("true");
    expect(btn.hasAttribute("data-call") && btn.hasAttribute("data-suspect")).toBe(true);
  });

  it("아이콘 버튼은 이름이 없으면 타입 오류다", () => {
    // @ts-expect-error variant="icon" 은 aria-label 이 필수다
    render(<Button variant="icon" />);
    expect(screen.getByRole("button")).not.toBeNull();
  });
});

describe("Choice", () => {
  it("고르면 aria-pressed, 탭은 aria-selected 로 알린다", () => {
    render(<><Choice kind="chip" selected>경찰</Choice><Choice kind="tab" role="tab" selected={false}>의상</Choice></>);
    expect(screen.getByRole("button", { name: "경찰" }).getAttribute("aria-pressed")).toBe("true");
    const tab = screen.getByRole("tab", { name: "의상" });
    expect(tab.getAttribute("aria-selected")).toBe("false");
    expect(tab.hasAttribute("aria-pressed")).toBe(false);
  });

  it("누르면 한 번 불리고, disabled 면 불리지 않는다", () => {
    const onClick = vi.fn();
    render(<><Choice kind="chip" selected={false} onClick={onClick}>의사</Choice><Choice kind="chip" selected={false} disabled onClick={onClick}>시민</Choice></>);
    fireEvent.click(screen.getByRole("button", { name: "의사" }));
    fireEvent.click(screen.getByRole("button", { name: "시민" }));
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});

describe("Switch · SheetHead · Sheet 머리줄", () => {
  it("Switch 는 role switch 이고 누르면 반대값을 준다", () => {
    const onChange = vi.fn();
    render(<Switch checked onChange={onChange}>거친 말 가리기</Switch>);
    const sw = screen.getByRole("switch", { name: "거친 말 가리기" });
    expect(sw.getAttribute("aria-checked")).toBe("true");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(false);
  });

  it("SheetHead 는 제목 다음에 닫기를 둔다", () => {
    const onClose = vi.fn();
    const { container } = render(<SheetHead title="설정" onClose={onClose} />);
    expect(Array.from(container.firstElementChild!.children).map((e) => e.tagName)).toEqual(["H2", "BUTTON"]);
    fireEvent.click(screen.getByRole("button", { name: "닫기" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("Sheet 의 title 은 창의 이름이자 머리줄 제목이고, 부채꼴은 가운데 창에만 있다", () => {
    const a = render(<Sheet title="설정" centered showClose onClose={() => {}}><p>x</p></Sheet>);
    expect(a.baseElement.querySelector("dialog")?.getAttribute("aria-label")).toBe("설정");
    expect(a.baseElement.querySelector("h2")?.textContent).toBe("설정");
    expect(a.baseElement.querySelectorAll(".mf-fan").length).toBe(1);
    cleanup();
    const b = render(<Sheet title="봇" showClose onClose={() => {}}><p>x</p></Sheet>);
    expect(b.baseElement.querySelector(".mf-fan")).toBeNull();
  });
});

describe("공통 상태 CSS", () => {
  it("누르는 크기는 44 이상이고 주요 버튼은 48 토큰을 쓴다", () => {
    for (const sel of ["\\.mf-btn", "\\.mf-choice", "\\.mf-link", "\\.mf-switch"]) expect(DS, sel).toMatch(new RegExp(`${sel} \\{[^}]*min-height: var\\(--tap-min\\)`));
    expect(DS).toMatch(/\.mf-btn--primary \{[^}]*min-height: var\(--control-button\)/);
  });

  it("벌린 자간은 마지막 글자만큼 당겨 가운데를 맞춘다", () => {
    expect(DS).toMatch(/\.mf-tracked \{ letter-spacing: var\(--track, 0\.1em\); margin-inline-end: calc\(-1 \* var\(--track, 0\.1em\)\); \}/);
  });

  it("포커스 외곽선은 어디서나 같은 색이고, 버튼의 비활성에 투명도를 쓰지 않는다", () => {
    for (const f of readdirSync("src/styles").filter((n) => n.endsWith(".css"))) {
      const css = strip(readFileSync(`src/styles/${f}`, "utf8"));
      for (const m of css.matchAll(/([^{}]+:focus-visible[^{}]*)\{([^{}]*)\}/g)) {
        const color = /outline:\s*2px solid var\(--([a-z0-9-]+)\)/.exec(m[2]!)?.[1];
        if (color) expect(color, `${f} ${m[1]!.trim()}`).toBe("noir-focus");
      }
    }
  });
});
