import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installMemoryStorage } from "../helpers/memoryStorage";

// 빌드 상수 WORKER_NAME 은 vite define 이 채운다. vitest 는 그 define 을 쓰지 않으므로 모듈을 모킹해 바꾼다.
async function renderHomeWith(workerName: string) {
  vi.resetModules();
  vi.doMock("../../shared/version", async (importOriginal) => ({
    ...(await importOriginal<typeof import("../../shared/version")>()),
    WORKER_NAME: workerName,
  }));
  const { Home } = await import("../../src/screens/Home");
  return render(<Home onEnterRoom={vi.fn()} />);
}

beforeEach(() => {
  installMemoryStorage();
});

afterEach(() => {
  cleanup();
  vi.doUnmock("../../shared/version");
  vi.resetModules();
});

describe("첫 화면 문구 (결정 0133)", () => {
  it.each(["minifia", "minifia-v4", "dev"])("WORKER_NAME 이 %s 여도 시험판 표식이 없다", async (name) => {
    const { container } = await renderHomeWith(name);
    expect(container.textContent).not.toMatch(/시험판|v\d/);
  });
});

describe("index.html 탭 제목 (DEPLOY-02)", () => {
  const html = readFileSync("index.html", "utf8");

  it("title 은 '미니피아' 다", () => {
    expect(html).toContain("<title>미니피아</title>");
  });

  it("og:title 은 홈 브랜드와 같다", () => {
    expect(html).toContain('<meta property="og:title" content="미니피아" />');
  });
});
