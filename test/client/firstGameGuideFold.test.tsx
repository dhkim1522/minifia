import { act, cleanup, render } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { FirstGameGuide } from "../../src/components/FirstGameGuide";
import type { FirstGameGuideStep } from "../../src/components/FirstGameGuide";

const session = { seen: () => false, markSeen: () => {} };
const step: FirstGameGuideStep = { id: "hold", title: "의심 표시", text: "꾹 눌러요", target: "[data-goal]", foldAfterMs: 10_000 };

function Stage({ steps }: { steps: readonly FirstGameGuideStep[] }) {
  const root = useRef<HTMLDivElement>(null);
  return <div ref={root}><button data-goal="">대상</button><FirstGameGuide rootRef={root} session={session as never} scope="a" steps={steps} /></div>;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return this.matches("[data-goal]") ? new DOMRect(10, 300, 100, 40) : new DOMRect(0, 0, 390, 700);
  });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it("오래 이어지는 안내는 10초 뒤 글만 접고 테두리는 남긴다. 단계 목록이 다시 만들어져도 시간은 이어진다", () => {
  const { container, rerender } = render(<Stage steps={[step]} />);
  const guide = () => container.querySelector("[data-first-game-guide]")!;
  if (guide().getAttribute("data-guide-fit") === "ring") throw new Error("시험 자리가 좁다");
  act(() => void vi.advanceTimersByTime(6_000));
  rerender(<Stage steps={[{ ...step }]} />);
  expect(guide().hasAttribute("data-guide-folded")).toBe(false);
  act(() => void vi.advanceTimersByTime(4_100));
  expect(guide().hasAttribute("data-guide-folded")).toBe(true);
  expect(container.querySelector(".mf-first-guide__ring")).not.toBeNull();
});

it("시간을 정하지 않은 안내는 접지 않는다", () => {
  const { foldAfterMs: _, ...stays } = step;
  const { container } = render(<Stage steps={[stays]} />);
  act(() => void vi.advanceTimersByTime(30_000));
  expect(container.querySelector("[data-first-game-guide]")!.hasAttribute("data-guide-folded")).toBe(false);
});
