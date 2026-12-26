import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEVICE_KEY, deviceId } from "../../src/net/device";
import { installMemoryStorage } from "../helpers/memoryStorage";

beforeEach(() => {
  installMemoryStorage();
});
afterEach(() => vi.unstubAllGlobals());

describe("기기 번호(결정 0139)", () => {
  it("한 번 만들면 계속 같은 값이고, 망가진 값은 새로 만든다", () => {
    const first = deviceId();
    expect(first).toMatch(/^[0-9a-f]{32}$/);
    expect(deviceId()).toBe(first);
    localStorage.setItem(DEVICE_KEY, "broken");
    expect(deviceId()).toMatch(/^[0-9a-f]{32}$/);
  });

  it("저장소가 막혀 있으면 번호를 만들지 않는다", () => {
    vi.stubGlobal("localStorage", { getItem: () => { throw new Error("blocked"); } });
    expect(deviceId()).toBeUndefined();
  });
});
