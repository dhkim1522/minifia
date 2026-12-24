import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ScreenGuard } from "../../src/components/ScreenGuard";
import { useBackGuard } from "../../src/net/useBackGuard";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  window.history.replaceState(null, "", "/");
});

describe("화면 오류 복구(1-5)", () => {
  const Broken = () => {
    throw new Error("x");
  };
  beforeEach(() => void vi.spyOn(console, "error").mockImplementation(() => undefined));

  it("깨진 화면 대신 '다시 들어가기'를 보이고 방 코드로 한 번 알린다", () => {
    window.history.replaceState(null, "", "/r/000042");
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    const reload = vi.fn();
    render(<ScreenGuard reload={reload}><Broken /></ScreenGuard>);
    fireEvent.click(screen.getByRole("button", { name: "다시 들어가기" }));
    expect(reload).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls.map(([url]) => url)).toEqual(["/api/rooms/000042/fault"]);
  });

  it("방 밖에서는 알리지 않고, 처음으로 갈 수 있다", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("{}"));
    const home = vi.fn();
    render(<ScreenGuard home={home}><Broken /></ScreenGuard>);
    fireEvent.click(screen.getByRole("button", { name: "처음으로" }));
    expect(home).toHaveBeenCalledTimes(1);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("뒤로 가기 붙잡기(1-3)", () => {
  const back = () => act(() => void window.dispatchEvent(new PopStateEvent("popstate", { state: null })));

  it("켜져 있으면 같은 주소를 다시 쌓고 확인을 부른다", () => {
    window.history.replaceState(null, "", "/r/000042");
    const onBack = vi.fn();
    const push = vi.spyOn(window.history, "pushState");
    const hook = renderHook(({ on }) => useBackGuard(on, onBack), { initialProps: { on: true } });
    expect(push).toHaveBeenCalledTimes(1);
    back();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledTimes(2);
    expect(window.location.pathname).toBe("/r/000042");
    hook.rerender({ on: false });
    back();
    expect(onBack).toHaveBeenCalledTimes(1);
  });
});
