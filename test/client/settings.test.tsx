import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMemoryStorage } from "../helpers/memoryStorage";
import { createEngine } from "../../src/audio/engine";
import { SettingsSheet } from "../../src/components/SettingsSheet";
import { UpdateNotice } from "../../src/components/UpdateNotice";
import { recoverMissingChunks } from "../../src/net/appUpdate";
import { DEVICE_PREFS_KEY, devicePrefs, resetDevicePrefsForTest } from "../../src/net/devicePrefs";
import { useReducedMotion } from "../../src/net/useReducedMotion";
import { reducedMotionSwitch } from "../../scripts/reducedMotionSwitch";

vi.mock("../../shared/version", () => ({ APP_VERSION: "v-old", WORKER_NAME: "t" }));

beforeEach(() => {
  installMemoryStorage();
  resetDevicePrefsForTest();
  devicePrefs();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function Probe() {
  return <i data-testid="reduced">{String(useReducedMotion())}</i>;
}

describe("설정 시트(결정 0134)", () => {
  it("소리 크기와 두 스위치를 바꾸면 이 기기에 남는다", () => {
    const engine = createEngine();
    render(<><SettingsSheet sound={{ supported: true, state: "on", engine }} onClose={() => {}} /><Probe /></>);
    fireEvent.change(screen.getByLabelText("배경음"), { target: { value: "0.4" } });
    fireEvent.change(screen.getByLabelText("효과음"), { target: { value: "0" } });
    expect(engine.volumes()).toEqual({ bgm: 0.4, sfx: 0 });
    expect(createEngine().volumes()).toEqual({ bgm: 0.4, sfx: 0 });
    expect(createEngine().isOn()).toBe(true);

    expect(screen.getByTestId("reduced").textContent).toBe("false");
    fireEvent.click(screen.getByRole("switch", { name: "움직임 줄이기" }));
    expect(screen.getByTestId("reduced").textContent).toBe("true");
    expect(document.documentElement.hasAttribute("data-reduced-motion")).toBe(true);
    fireEvent.click(screen.getByRole("switch", { name: "가벼운 화질" }));
    expect(JSON.parse(localStorage.getItem(DEVICE_PREFS_KEY)!)).toEqual({ reduceMotion: true, lightGraphics: true, softWords: true });
  });

  it("움직임 줄이기 규칙마다 루트 표식용 규칙이 하나 더 생긴다", () => {
    const css = postcss([reducedMotionSwitch()]).process("@media (prefers-reduced-motion: reduce) { .a, html .b { animation: none } }", { from: undefined }).css;
    expect(css).toContain("html[data-reduced-motion] .a");
    expect(css).toContain("html[data-reduced-motion] .b");
    expect(css).toContain("@media (prefers-reduced-motion: reduce)");
  });
});

describe("배포 중인 판 보호(결정 0134)", () => {
  const serve = (version: string) => {
    const f = vi.fn(async () => new Response(JSON.stringify({ ok: true, version })));
    vi.stubGlobal("fetch", f);
    return f;
  };

  it("쉬는 화면에서만 묻고, 버전이 다르면 새로 고침을 권한다", async () => {
    vi.useFakeTimers();
    const f = serve("v-new");
    const reload = vi.fn();
    const ui = render(<UpdateNotice idle={false} reload={reload} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(600_000)));
    expect(f).not.toHaveBeenCalled();
    ui.rerender(<UpdateNotice idle reload={reload} />);
    await act(async () => void (await vi.advanceTimersByTimeAsync(5_000)));
    fireEvent.click(screen.getByRole("button", { name: /새로 고침/ }));
    expect(reload).toHaveBeenCalledTimes(1);
    ui.rerender(<UpdateNotice idle={false} reload={reload} />);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("사라진 코드 조각은 새 버전일 때만, 한 번만 새로 고친다", async () => {
    const reload = vi.fn();
    const off = recoverMissingChunks(reload);
    const fail = async () => {
      window.dispatchEvent(new Event("vite:preloadError"));
      await new Promise((r) => setTimeout(r, 20));
    };
    serve("v-old");
    await fail();
    expect(reload).not.toHaveBeenCalled();
    serve("v-new");
    await fail();
    await fail();
    expect(reload).toHaveBeenCalledTimes(1);
    off();
  });
});
