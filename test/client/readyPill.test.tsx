import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import "../helpers/singleLineErrors";
import { ReadyPill } from "../../src/components/v2/ReadyPill";

afterEach(cleanup);

// 11-12 Task 1: 한 판 더 버튼. 손님 = 준비 토글, 방장 = 두 줄 [시작] + 'n / m'. 사용자 문자열은 없다(숫자뿐).
const pill = (c: HTMLElement) => c.querySelector<HTMLButtonElement>("button[data-ready-pill]")!;

describe("ReadyPill — 손님", () => {
  it("꺼져 있으면 라벨 '한 판 더', aria-pressed false, data-ready false", () => {
    const { container } = render(<ReadyPill starts={false} on={false} onPress={() => {}} />);
    expect(pill(container).textContent).toBe("한 판 더0 / 0");
    expect(pill(container).getAttribute("aria-pressed")).toBe("false");
    expect(pill(container).getAttribute("data-ready")).toBe("false");
    expect(pill(container).getAttribute("data-ready-count")).toBe("0/0");
  });

  it("켜지면 '기다리는 중', aria-pressed true, 접근성 이름 '한 판 더 기다리는 중, 눌러서 취소'", () => {
    const { container } = render(<ReadyPill starts={false} on onPress={() => {}} />);
    expect(pill(container).textContent).toBe("기다리는 중0 / 0");
    expect(pill(container).getAttribute("aria-pressed")).toBe("true");
    expect(pill(container).getAttribute("data-ready")).toBe("true");
    expect(pill(container).getAttribute("aria-label")).toBe("한 판 더 기다리는 중, 눌러서 취소");
    expect(pill(container).querySelector("svg")).not.toBeNull();
  });

  it("누르면 onPress 한 번", () => {
    const onPress = vi.fn();
    const { container } = render(<ReadyPill starts={false} on={false} onPress={onPress} />);
    fireEvent.click(pill(container));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("비활성(승리 조명 전)이면 aria-disabled 이고 눌러도 아무 일 없다", () => {
    const onPress = vi.fn();
    const { container } = render(<ReadyPill starts={false} on={false} inactive onPress={onPress} />);
    expect(pill(container).getAttribute("aria-disabled")).toBe("true");
    fireEvent.click(pill(container));
    expect(onPress).not.toHaveBeenCalled();
  });
});

describe("ReadyPill — 방장", () => {
  it("두 줄: '지금 시작' 과 'n / m', data-ready-count 'n/m', 접근성 이름 '지금 시작, n명 준비'", () => {
    const { container } = render(<ReadyPill starts n={4} m={5} onPress={() => {}} />);
    const lines = Array.from(pill(container).querySelectorAll("span")).map((s) => s.textContent);
    expect(lines).toEqual(["지금 시작", "4 / 5"]);
    expect(pill(container).getAttribute("data-ready-count")).toBe("4/5");
    expect(pill(container).getAttribute("aria-label")).toBe("지금 시작, 4명 준비");
    expect(pill(container).hasAttribute("data-ready")).toBe(false);
  });

  it("흐림(dim)은 aria-disabled 와 같이 쓰이지만 탭은 여전히 onPress 를 부른다 (토스트 경로)", () => {
    const onPress = vi.fn();
    const { container } = render(<ReadyPill starts n={2} m={5} dim onPress={onPress} />);
    expect(pill(container).getAttribute("aria-disabled")).toBe("true");
    expect(pill(container).getAttribute("data-dim")).toBe("true");
    fireEvent.click(pill(container));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("비활성(승리 조명 전)이면 눌러도 아무 일 없다", () => {
    const onPress = vi.fn();
    const { container } = render(<ReadyPill starts n={4} m={4} inactive onPress={onPress} />);
    fireEvent.click(pill(container));
    expect(onPress).not.toHaveBeenCalled();
  });

  it("활성이고 n 이 충분하면 dim 표식이 없다", () => {
    const { container } = render(<ReadyPill starts n={4} m={4} onPress={() => {}} />);
    expect(pill(container).hasAttribute("data-dim")).toBe(false);
    expect(pill(container).getAttribute("aria-disabled")).toBeNull();
  });
});

describe("ReadyPill — 비활성 표식", () => {
  it("승리 조명 전(inactive)에만 data-inactive 가 붙는다 — 방장 흐림(dim)과 가른다", () => {
    const a = render(<ReadyPill starts n={2} m={5} dim onPress={() => {}} />);
    expect(pill(a.container).hasAttribute("data-inactive")).toBe(false);
    cleanup();
    const b = render(<ReadyPill starts n={4} m={5} inactive onPress={() => {}} />);
    expect(pill(b.container).getAttribute("data-inactive")).toBe("true");
    cleanup();
    const c = render(<ReadyPill starts={false} on={false} inactive onPress={() => {}} />);
    expect(pill(c.container).getAttribute("data-inactive")).toBe("true");
  });
});

describe("ReadyPill — 계약", () => {
  it("눌러도 입력칸 포커스를 뺏지 않는다 (mousedown 기본 동작 막음)", () => {
    const { container } = render(<ReadyPill starts={false} on={false} onPress={() => {}} />);
    expect(fireEvent.mouseDown(pill(container))).toBe(false);
  });

  it("모양은 공통 주요 버튼이고 준비를 켠 모양이 꺼진 것과 다르다", () => {
    const { container } = render(<ReadyPill starts={false} on onPress={() => {}} />);
    expect(pill(container).classList.contains("mf-btn--primary")).toBe(true);
    const ds = readFileSync("src/styles/ds.css", "utf8");
    expect(ds).toMatch(/\.mf-btn--primary\s*\{[^}]*min-height: var\(--control-button\)/);
    expect(ds).toMatch(/\.mf-btn--primary\[aria-pressed="true"\][^{]*\{[^}]*box-shadow: inset 0 0 0 3px/);
  });
});
