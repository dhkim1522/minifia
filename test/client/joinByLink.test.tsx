import { readFileSync } from "node:fs";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { RoomPreview } from "../../shared/protocol";
import { App } from "../../src/App";
import { JoinByLink } from "../../src/screens/JoinByLink";
import { loadLastNickname, saveLastNickname } from "../../src/net/session";
import "../helpers/singleLineErrors";
import { installMemoryStorage } from "../helpers/memoryStorage";

// 월드 청크 미리 받기는 감시만 한다 — 진짜 호출은 three 청크를 끌어오기 때문이다. 나머지 runtime 은 그대로 둔다.
const { preloadWorldMock } = vi.hoisted(() => ({ preloadWorldMock: vi.fn() }));
vi.mock("../../src/world/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../src/world/runtime")>()),
  preloadWorld: preloadWorldMock,
}));

// RoomScreen 이 진짜 소켓을 열지 않도록 가짜 WebSocket 을 심는다.
class FakeWebSocket extends EventTarget {
  static OPEN = 1;
  readyState = 0;
  constructor(public url: string) {
    super();
  }
  send() {}
  close() {}
}

const TOKEN = "t".repeat(43);

function preview(overrides: Partial<RoomPreview> = {}): RoomPreview {
  return {
    code: "0042",
    hostNickname: "민수",
    playerCount: 2,
    maxPlayers: 8,
    phase: "lobby",
    players: [
      { seat: 0, nickname: "민수" },
      { seat: 1, nickname: "서준" },
    ],
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status });
}

// 화면에 글자가 나타나길 기다린다. 못 찾으면 한 줄짜리 단언 메시지로 실패한다(화면 전체 덤프 없음).
// act 안에서 기다리면 갱신이 act 가 끝날 때까지 쌓여 화면이 바뀌지 않으므로, 짧게 act 로 흘려 보내며 다시 확인한다.
async function see(text: string): Promise<void> {
  for (let i = 0; i < 100 && screen.queryByText(text) === null; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }
  expect(screen.queryByText(text)).not.toBeNull();
}

beforeEach(() => {
  preloadWorldMock.mockClear();
  vi.stubGlobal("WebSocket", FakeWebSocket);
  installMemoryStorage();
  window.history.replaceState(null, "", "/r/0042");
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, "", "/");
});

describe("링크 참가 화면 (S-02) 트레이서", () => {
  it("참가 링크를 열면 초대 문구·방 코드·먼저 앉은 사람·인원·닉네임 칸·[참가하기]가 보인다", async () => {
    const fetchMock = vi.fn(async () => json(preview()));
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    await see("2 / 8명이 모였어요");
    expect(screen.getByText("미니피아 초대장")).toBeTruthy();
    expect(screen.getByRole("heading", { name: "방 0042" })).toBeTruthy();
    expect(screen.getByText("민수")).toBeTruthy();
    expect(screen.getByText("서준")).toBeTruthy();
    expect(screen.getByText("2 / 8명이 모였어요")).toBeTruthy();
    expect(screen.getByLabelText("닉네임")).toBeTruthy();
    expect(screen.getByRole("button", { name: "참가하기" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "다른 방 코드로 참가" })).toBeTruthy();

    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit | undefined];
    expect(url).toBe("/api/rooms/0042");
    expect(init?.method ?? "GET").toBe("GET");
  });

  it("링크 참가 화면에는 튜토리얼 카드·작은 단추가 없다(T-22)", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(preview())));
    const { container } = render(<App />);
    await see("2 / 8명이 모였어요");
    expect(container.querySelectorAll("[data-tutorial-entry]").length).toBe(0);
    expect(container.querySelectorAll("[data-tutorial-end]").length).toBe(0);
  });

  it("앉은 사람의 인물은 자리별 세트 C 그림(72×96)으로 그려진다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(preview())));
    const { container } = render(<App />);
    await see("서준");
    const img = container.querySelector('img[src*="fig2_boy_black_default%402x.png"]') as HTMLImageElement | null;
    expect(img).not.toBeNull();
    expect(img?.getAttribute("width")).toBe("72");
    expect(img?.getAttribute("height")).toBe("96");
  });

  it("닉네임만 넣고 [참가하기]를 누르면 POST 로 들어가 입장 정보가 저장되고 방 화면으로 바뀐다(토큰은 주소에 없다)", async () => {
    const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === "POST") return json({ token: TOKEN, seat: 2 });
      return json(preview());
    });
    vi.stubGlobal("fetch", fetchMock);
    render(<App />);

    await see("2 / 8명이 모였어요");
    fireEvent.change(screen.getByLabelText("닉네임"), { target: { value: "하윤" } });
    fireEvent.click(screen.getByRole("button", { name: "참가하기" }));

    await see("연결 중…");
    const post = fetchMock.mock.calls.find(([, init]) => (init as RequestInit | undefined)?.method === "POST") as unknown as [string, RequestInit];
    expect(post[0]).toBe("/api/rooms/0042/join");
    expect(post[1].body).toBe(JSON.stringify({ nickname: "하윤" }));

    expect(JSON.parse(localStorage.getItem("minifia:session") ?? "null")).toEqual({ code: "0042", token: TOKEN });
    expect(window.location.pathname).toBe("/r/0042");
    expect(window.location.search).toBe("");
    expect(window.location.href).not.toContain(TOKEN);
    expect(window.location.hash).toBe("");
  });

  it("참가 요청이 끝나기 전에는 [참가하기]가 꺼져 두 번 눌러도 요청은 한 번이다", async () => {
    let post = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        if (init?.method === "POST") {
          post += 1;
          return new Promise<Response>(() => {});
        }
        return json(preview());
      }),
    );
    render(<App />);
    await see("2 / 8명이 모였어요");
    fireEvent.change(screen.getByLabelText("닉네임"), { target: { value: "하윤" } });
    const button = screen.getByRole("button", { name: "참가하기" }) as HTMLButtonElement;
    fireEvent.click(button);
    await waitFor(() => expect(button.disabled).toBe(true));
    fireEvent.click(button);
    expect(post).toBe(1);
  });
});

describe("링크 참가 화면 닉네임 (D-06)", () => {
  it("마지막으로 쓴 닉네임이 미리 채워지고, 열리면 칸에 포커스가 가며 글자가 전체 선택된다", async () => {
    saveLastNickname("하윤");
    vi.stubGlobal("fetch", vi.fn(async () => json(preview())));
    render(<App />);
    await see("2 / 8명이 모였어요");
    const input = screen.getByLabelText("닉네임") as HTMLInputElement;
    expect(input.value).toBe("하윤");
    expect(document.activeElement).toBe(input);
    expect(input.selectionStart).toBe(0);
    expect(input.selectionEnd).toBe("하윤".length);
    expect(screen.queryByRole("alert")).toBeNull();
    expect((screen.getByRole("button", { name: "참가하기" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("닉네임이 비어 있으면 [참가하기]가 꺼지고, 한 번 입력한 뒤 비우면 칸 아래 오류 문장이 나온다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(preview())));
    render(<App />);
    await see("2 / 8명이 모였어요");
    const input = screen.getByLabelText("닉네임");
    expect(input.getAttribute("placeholder")).toBe("1~8자로 입력");
    expect((screen.getByRole("button", { name: "참가하기" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.change(input, { target: { value: "하" } });
    fireEvent.change(input, { target: { value: "" } });
    expect(screen.getByRole("alert").textContent).toBe("1~8자로 입력해 주세요");
  });

  it("참가에 성공하면 정규화한 닉네임이 마지막 닉네임으로 기억된다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "POST" ? json({ token: TOKEN, seat: 2 }) : json(preview()))),
    );
    render(<App />);
    await see("2 / 8명이 모였어요");
    fireEvent.change(screen.getByLabelText("닉네임"), { target: { value: " 하윤 " } });
    fireEvent.click(screen.getByRole("button", { name: "참가하기" }));
    await see("연결 중…");
    expect(loadLastNickname()).toBe("하윤");
  });
});

// ---- Task 3: 상태 화면 · 미리보기 폴링 ----

const POLL_MS = 10_000;

type Responder = () => Response | Promise<Response>;

// 호출 순서대로 응답을 준다. 순서가 끝나면 마지막 응답을 반복한다. POST 는 postResponder 로 따로 준다.
function stubRoom(gets: Responder[], postResponder?: Responder) {
  let index = 0;
  const fetchMock = vi.fn(async (_url: string, init?: RequestInit) => {
    if (init?.method === "POST") return (postResponder ?? (() => json({ token: TOKEN, seat: 2 })))();
    const responder = gets[Math.min(index, gets.length - 1)]!;
    index += 1;
    return responder();
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

const getCount = (fetchMock: ReturnType<typeof vi.fn>) =>
  fetchMock.mock.calls.filter(([, init]) => ((init as RequestInit | undefined)?.method ?? "GET") === "GET").length;

const settle = () =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(0);
  });
const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

function renderJoin(extra: { notice?: string | null; onHome?: () => void; onEnterRoom?: (c: string, t: string) => void } = {}) {
  return render(
    <JoinByLink code="0042" notice={extra.notice ?? null} onEnterRoom={extra.onEnterRoom ?? vi.fn()} onHome={extra.onHome ?? vi.fn()} />,
  );
}

const seatedRoom = (n: number) =>
  preview({
    playerCount: n,
    players: Array.from({ length: n }, (_, seat) => ({ seat, nickname: `이름${seat}` })),
  });

afterEach(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
});

describe("링크 참가 화면 상태 (E2 loading·error·partial)", () => {
  it("미리보기 응답 전에는 '방 정보를 불러오는 중…' 만 있고 닉네임 칸·[참가하기]가 없다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => new Promise<Response>(() => {})]);
    renderJoin();
    await settle();
    expect(screen.queryByText("방 정보를 불러오는 중…")).not.toBeNull();
    expect(screen.queryByLabelText("닉네임")).toBeNull();
    expect(screen.queryByRole("button", { name: "참가하기" })).toBeNull();
  });

  it("없는 방(404)은 입력 카드 대신 사유 문장(heading)과 [처음으로]가 보이고, [처음으로]는 onHome 을 부른다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json({ error: "ROOM_NOT_FOUND" }, 404)]);
    const onHome = vi.fn();
    renderJoin({ onHome });
    await settle();
    expect(screen.queryByRole("heading", { name: "방을 찾을 수 없어요" })).not.toBeNull();
    expect(screen.queryByLabelText("닉네임")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "처음으로" }));
    expect(onHome).toHaveBeenCalledTimes(1);
  });

  it("이미 시작된 방(phase 가 lobby 가 아님)은 '이미 게임이 시작된 방이에요' 를 보인다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(preview({ phase: "assigning", players: [] }))]);
    renderJoin();
    await settle();
    expect(screen.queryByRole("heading", { name: "이미 게임이 시작된 방이에요" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "처음으로" })).not.toBeNull();
    expect(screen.queryByLabelText("닉네임")).toBeNull();
  });

  it("정원이 찬 방(8명)은 '이미 8명이 모였어요' 를 보이고, 자리가 나면 입력 카드가 돌아온다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(seatedRoom(8)), () => json(seatedRoom(7))]);
    renderJoin();
    await settle();
    expect(screen.queryByRole("heading", { name: "이미 8명이 모였어요" })).not.toBeNull();
    expect(screen.queryByLabelText("닉네임")).toBeNull();
    await advance(POLL_MS);
    expect(screen.queryByRole("heading", { name: "이미 8명이 모였어요" })).toBeNull();
    expect(screen.queryByLabelText("닉네임")).not.toBeNull();
    expect(screen.queryByText("7 / 8명이 모였어요")).not.toBeNull();
  });

  it("참가 때 같은 이름(409 NICKNAME_TAKEN)은 닉네임 칸 아래 오류 문장이고 입력값은 남는다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(seatedRoom(2))], () => json({ error: "NICKNAME_TAKEN" }, 409));
    renderJoin();
    await settle();
    const input = screen.getByLabelText("닉네임") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "민수" } });
    fireEvent.click(screen.getByRole("button", { name: "참가하기" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toBe("같은 이름이 이미 있어요");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.value).toBe("민수");
    fireEvent.change(input, { target: { value: "민수야" } });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    ["ROOM_FULL", "이미 8명이 모였어요"],
    ["GAME_STARTED", "이미 게임이 시작된 방이에요"],
    ["ROOM_NOT_FOUND", "방을 찾을 수 없어요"],
  ])("참가 때 %s 는 입력 카드 대신 '%s' 로 바뀐다", async (error, text) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(seatedRoom(2))], () => json({ error }, error === "ROOM_NOT_FOUND" ? 404 : 409));
    renderJoin();
    await settle();
    fireEvent.change(screen.getByLabelText("닉네임"), { target: { value: "민수" } });
    fireEvent.click(screen.getByRole("button", { name: "참가하기" }));
    await settle();
    expect(screen.queryByRole("heading", { name: text })).not.toBeNull();
    expect(screen.queryByLabelText("닉네임")).toBeNull();
  });

  it("참가 때 네트워크 오류는 아래 토스트로 알리고 입력값은 남는다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(seatedRoom(2))], () => {
      throw new TypeError("offline");
    });
    renderJoin();
    await settle();
    const input = screen.getByLabelText("닉네임") as HTMLInputElement;
    fireEvent.change(input, { target: { value: "민수" } });
    fireEvent.click(screen.getByRole("button", { name: "참가하기" }));
    await settle();
    expect(screen.getByRole("status").textContent).toBe("연결이 불안정해요. 다시 시도해 주세요");
    expect(input.value).toBe("민수");
  });

  it("notice 가 있으면 마운트 때 아래 토스트로 보인다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(seatedRoom(2))]);
    renderJoin({ notice: "이 방의 입장 정보가 없어요. 다시 들어와 주세요" });
    await settle();
    expect(screen.getByRole("status").textContent).toBe("이 방의 입장 정보가 없어요. 다시 들어와 주세요");
  });
});

describe("링크 참가 화면 미리보기 폴링 (E2 populated, Pitfall 18)", () => {
  it("10초 뒤 GET 이 다시 불리고 화면 인원이 새 응답으로 바뀐다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchMock = stubRoom([() => json(seatedRoom(2)), () => json(seatedRoom(3))]);
    renderJoin();
    await settle();
    expect(screen.queryByText("2 / 8명이 모였어요")).not.toBeNull();
    await advance(POLL_MS - 1);
    expect(getCount(fetchMock)).toBe(1);
    await advance(1);
    expect(getCount(fetchMock)).toBe(2);
    expect(screen.queryByText("3 / 8명이 모였어요")).not.toBeNull();
    expect(screen.queryByText("이름2")).not.toBeNull();
  });

  it("화면이 숨겨진 동안에는 받지 않고, 보이게 되면 곧바로 한 번 받은 뒤 다시 10초 간격이 된다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchMock = stubRoom([() => json(seatedRoom(2))]);
    renderJoin();
    await settle();
    setVisibility("hidden");
    await advance(POLL_MS * 2);
    expect(getCount(fetchMock)).toBe(1);
    setVisibility("visible");
    await settle();
    expect(getCount(fetchMock)).toBe(2);
    await advance(POLL_MS);
    expect(getCount(fetchMock)).toBe(3);
  });

  it("이전 요청이 아직 끝나지 않았으면 10초가 지나도 새 요청을 겹쳐 보내지 않는다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    let release!: (r: Response) => void;
    const fetchMock = stubRoom([
      () => json(seatedRoom(2)),
      () =>
        new Promise<Response>((resolve) => {
          release = resolve;
        }),
    ]);
    renderJoin();
    await settle();
    await advance(POLL_MS);
    expect(getCount(fetchMock)).toBe(2);
    await advance(POLL_MS * 3);
    expect(getCount(fetchMock)).toBe(2);
    setVisibility("hidden");
    setVisibility("visible");
    await settle();
    expect(getCount(fetchMock)).toBe(2);
    await act(async () => {
      release(json(seatedRoom(2)));
      await vi.advanceTimersByTimeAsync(0);
    });
    await advance(POLL_MS);
    expect(getCount(fetchMock)).toBe(3);
  });

  it("방이 사라지면(404) 더 받지 않는다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchMock = stubRoom([() => json(seatedRoom(2)), () => json({ error: "ROOM_NOT_FOUND" }, 404)]);
    renderJoin();
    await settle();
    await advance(POLL_MS);
    expect(screen.queryByRole("heading", { name: "방을 찾을 수 없어요" })).not.toBeNull();
    await advance(POLL_MS * 6);
    expect(getCount(fetchMock)).toBe(2);
  });

  it("열어 둔 초대장은 게임이 시작됐다가 같은 방 대기실이 열리면 닉네임과 참가 버튼을 복구한다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchMock = stubRoom([
      () => json(seatedRoom(2)),
      () => json(preview({ phase: "roleReveal", players: [] })),
      () => json(seatedRoom(3)),
    ]);
    renderJoin();
    await settle();
    fireEvent.change(screen.getByLabelText("닉네임"), { target: { value: "복귀손님" } });
    await advance(POLL_MS);
    expect(screen.queryByRole("heading", { name: "이미 게임이 시작된 방이에요" })).not.toBeNull();
    expect(screen.queryByRole("button", { name: "참가하기" })).toBeNull();
    await advance(POLL_MS);
    expect(getCount(fetchMock)).toBe(3);
    expect(screen.queryByText("3 / 8명이 모였어요")).not.toBeNull();
    expect((screen.getByLabelText("닉네임") as HTMLInputElement).value).toBe("복귀손님");
    expect((screen.getByRole("button", { name: "참가하기" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("참가 직전에 방이 시작됐다는 응답을 받아도 다음 대기실에 참가할 수 있다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(seatedRoom(2)), () => json(seatedRoom(3))], () => json({ error: "GAME_STARTED" }, 409));
    renderJoin();
    await settle();
    fireEvent.change(screen.getByLabelText("닉네임"), { target: { value: "복귀손님" } });
    fireEvent.click(screen.getByRole("button", { name: "참가하기" }));
    await settle();
    expect(screen.queryByRole("heading", { name: "이미 게임이 시작된 방이에요" })).not.toBeNull();
    await advance(POLL_MS);
    expect((screen.getByLabelText("닉네임") as HTMLInputElement).value).toBe("복귀손님");
    expect((screen.getByRole("button", { name: "참가하기" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("언마운트한 뒤에는 받지 않는다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchMock = stubRoom([() => json(seatedRoom(2))]);
    const view = renderJoin();
    await settle();
    view.unmount();
    await advance(POLL_MS * 5);
    expect(getCount(fetchMock)).toBe(1);
  });

  it("첫 GET 이 네트워크 실패면 불러오는 중을 유지하고 아래 토스트를 보이며 다음 주기에 다시 시도한다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const fetchMock = stubRoom([
      () => {
        throw new TypeError("offline");
      },
      () => json(seatedRoom(2)),
    ]);
    renderJoin();
    await settle();
    expect(screen.queryByText("방 정보를 불러오는 중…")).not.toBeNull();
    expect(screen.getByRole("status").textContent).toBe("연결이 불안정해요. 다시 시도해 주세요");
    await advance(POLL_MS);
    expect(getCount(fetchMock)).toBe(2);
    expect(screen.queryByText("2 / 8명이 모였어요")).not.toBeNull();
  });

  it("이미 표시한 뒤의 실패는 마지막 표시를 유지하고 조용히 넘어간다", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([
      () => json(seatedRoom(2)),
      () => {
        throw new TypeError("offline");
      },
    ]);
    renderJoin();
    await settle();
    await advance(POLL_MS);
    expect(screen.queryByText("2 / 8명이 모였어요")).not.toBeNull();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

// ---- 05-04 Task 2: 광장 압축 (P5-4) — 5명 이상이면 줄여 7명도 한 화면. 실제 높이 판정은 브라우저 E2E UX2-J(05-06) ----
describe("링크 참가 광장 압축 (P5-4)", () => {
  const compactClass = "mf-join__seated--many";

  it.each([1, 2, 4])("앉은 사람 %i명은 광장을 줄이지 않는다(수정자 클래스 없음)", async (n) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(seatedRoom(n))]);
    const { container } = renderJoin();
    await settle();
    expect(container.querySelector("ul.mf-join__seated")!.classList.contains(compactClass)).toBe(false);
    expect(container.querySelector("main.mf-join")!.classList.contains("mf-join--many")).toBe(false);
    expect(container.querySelectorAll("ul.mf-join__seated li.mf-tag")).toHaveLength(n);
  });

  it.each([5, 7])("앉은 사람 %i명은 수정자 클래스가 붙고 그림·닉네임이 사람 수만큼 있다", async (n) => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    stubRoom([() => json(seatedRoom(n))]);
    const { container } = renderJoin();
    await settle();
    const ul = container.querySelector("ul.mf-join__seated")!;
    expect(ul.classList.contains(compactClass)).toBe(true);
    expect(container.querySelector("main.mf-join")!.classList.contains("mf-join--many")).toBe(true);
    const tags = ul.querySelectorAll("li.mf-tag");
    expect(tags).toHaveLength(n);
    tags.forEach((li, i) => {
      expect(li.querySelector("img.mf-figure")).not.toBeNull();
      expect(li.querySelector(".mf-tag__name")!.textContent).toBe(`이름${i}`);
    });
    expect(screen.queryByRole("button", { name: "참가하기" })).not.toBeNull();
  });

  describe("ds.css 규칙(주석 제거 뒤 원문)", () => {
    const css = readFileSync("src/styles/ds.css", "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    const rules = (selector: string): string[] => {
      const out: string[] = [];
      const re = /([^{}]+)\{([^{}]*)\}/g;
      for (let m = re.exec(css); m; m = re.exec(css)) {
        if (m[1]!.split(",").some((sel) => sel.trim() === selector)) out.push(m[2]!);
      }
      return out;
    };
    const px = (decl: string, prop: string): number | null => {
      const m = new RegExp(`(?:^|[;\\s])${prop}\\s*:\\s*(\\d+)px`).exec(decl);
      return m ? Number(m[1]) : null;
    };

    it(".mf-join__seated--many 안의 .mf-figure 는 72×96 보다 작고 3:4 비율이다", () => {
      const body = rules(".mf-join__seated--many .mf-figure").join(";");
      const w = px(body, "width");
      const h = px(body, "height");
      expect(w).not.toBeNull();
      expect(h).not.toBeNull();
      expect(w!).toBeLessThan(72);
      expect(h!).toBeLessThan(96);
      expect(w! * 4).toBe(h! * 3);
    });

    it("이름표 글자 크기 규칙(14px)은 그대로이고 수정자 규칙 안에는 font-size 가 없다", () => {
      expect(rules(".mf-tag__name").join(";")).toMatch(/font-size:\s*14px/);
      const mods = [...rules(".mf-join__seated--many"), ...rules(".mf-join__seated--many .mf-figure"), ...rules(".mf-join__seated--many .mf-tag__name"), ...rules(".mf-join--many")];
      for (const body of mods) expect(body).not.toMatch(/font-size/);
    });

    it("수정자 규칙의 새 간격 값은 4의 배수(var(--space-*) 또는 4의 배수 px)다", () => {
      const sels = [".mf-join__seated--many", ".mf-join--many", ".mf-join--many .mf-entry__head", ".mf-join--many .mf-join__plaza", ".mf-join--many .mf-entry__card"];
      let seen = 0;
      for (const sel of sels) {
        for (const body of rules(sel)) {
          for (const decl of body.split(";")) {
            const m = /^\s*(?:padding[\w-]*|margin[\w-]*|gap|row-gap|column-gap)\s*:\s*(.+?)\s*$/.exec(decl);
            if (!m) continue;
            for (const v of m[1]!.split(/\s+/)) {
              seen += 1;
              const ok = /^var\(--space-[a-z0-9]+\)$/.test(v) || (/^\d+px$/.test(v) && parseInt(v, 10) % 4 === 0) || v === "0" || v === "auto";
              expect(ok, `${sel}: ${v}`).toBe(true);
            }
          }
        }
      }
      expect(seen).toBeGreaterThan(0);
    });
  });
});

describe("링크 참가 월드 청크 미리 받기·room-enter 표식 (06-21, 3초 측정 시작점)", () => {
  const roomEnterMarks = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([name]) => name === "room-enter");

  it("처음 그려질 때 월드 청크를 한 번 미리 받는다", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(preview())));
    renderJoin();
    await see("2 / 8명이 모였어요");
    expect(preloadWorldMock).toHaveBeenCalledTimes(1);
  });

  it("참가가 성공하면 onEnterRoom 바로 앞에서 room-enter 표식을 한 번 찍는다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "POST" ? json({ token: TOKEN, seat: 2 }) : json(preview()))),
    );
    const mark = vi.spyOn(performance, "mark");
    const onEnter = vi.fn();
    renderJoin({ onEnterRoom: onEnter });
    await see("2 / 8명이 모였어요");
    fireEvent.change(screen.getByLabelText("닉네임"), { target: { value: "하윤" } });
    fireEvent.click(screen.getByRole("button", { name: "참가하기" }));
    await waitFor(() => expect(onEnter).toHaveBeenCalledWith("0042", TOKEN));
    expect(roomEnterMarks(mark).length).toBe(1);
    const markOrder = mark.mock.invocationCallOrder[mark.mock.calls.findIndex(([name]) => name === "room-enter")];
    expect(markOrder).toBeLessThan(onEnter.mock.invocationCallOrder[0]);
    mark.mockRestore();
  });

  it("참가가 실패하면 room-enter 표식이 없다", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => (init?.method === "POST" ? json({ error: "NICKNAME_TAKEN" }, 409) : json(preview()))),
    );
    const mark = vi.spyOn(performance, "mark");
    const onEnter = vi.fn();
    renderJoin({ onEnterRoom: onEnter });
    await see("2 / 8명이 모였어요");
    fireEvent.change(screen.getByLabelText("닉네임"), { target: { value: "하윤" } });
    fireEvent.click(screen.getByRole("button", { name: "참가하기" }));
    await screen.findByRole("alert");
    expect(onEnter).not.toHaveBeenCalled();
    expect(roomEnterMarks(mark).length).toBe(0);
    mark.mockRestore();
  });
});
