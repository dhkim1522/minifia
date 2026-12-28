import { cleanup, render } from "@testing-library/react";
import { createRef } from "react";
import type { ComponentProps } from "react";
import { afterEach, describe, expect, it } from "vitest";
import { GameDock } from "../../src/components/GameDock";
import { ChatStore } from "../../src/net/chatStore";

type DockProps = ComponentProps<typeof GameDock>;

const people = { players: [{ seat: 1, nickname: "참가자 1", connected: true, isHost: false }], onChoose: () => {} };

function setup() {
  const inputRef = createRef<HTMLInputElement>();
  const props: DockProps = {
    scope: "1:1:discussion:", phaseScope: "1:1:discussion", initialPane: "chat",
    preserveWriting: false, keepLooking: false, keepToolsOpen: false, paused: false,
    inputRef, chatStore: new ChatStore(), channel: "all", mySeat: 0,
    chat: <input ref={inputRef} defaultValue="잠깐만요" />, people, tools: null,
  };
  const { container, rerender } = render(<GameDock {...props} />);
  const pane = () => container.querySelector<HTMLElement>("[data-dock-pane]");
  return { inputRef, pane, container, update: (next: Partial<DockProps>) => rerender(<GameDock {...props} {...next} />) };
}

const INTRO = { scope: "1:1:nomination:", phaseScope: "1:1:nomination", initialPane: "closed", preserveWriting: true, paused: true } as const;
const PICKING = {
  ...INTRO, scope: "1:1:nomination:지목", initialPane: "people", paused: false,
  peopleAction: { kind: "vote", title: "지목", roster: people },
} as const;

afterEach(cleanup);

describe("지목이 열릴 때 쓰던 채팅 (결정 0130-2)", () => {
  it("쓰던 중이면 앞머리에도 잠그지 않고, 고르기가 열려도 채팅과 초점을 둔 채 지목 탭만 알린다", () => {
    const { inputRef, pane, container, update } = setup();
    inputRef.current!.focus();
    update(INTRO);
    expect(pane()?.dataset.dockPane).toBe("chat");
    expect(pane()?.hasAttribute("inert")).toBe(false);
    update(PICKING);
    expect(pane()?.dataset.dockPane).toBe("chat");
    expect(document.activeElement).toBe(inputRef.current);
    expect(inputRef.current!.value).toBe("잠깐만요");
    expect(container.querySelector('[data-dock-tab="people"][data-dock-vote]')).not.toBeNull();
  });

  it("입력칸에 초점만 있고 쓰던 글이 없으면 얼굴판이 열린다(결정 0144)", () => {
    const { inputRef, pane, update } = setup();
    inputRef.current!.value = " ";
    inputRef.current!.focus();
    update(INTRO);
    update(PICKING);
    expect(pane()?.dataset.dockPane).toBe("people");
  });

  it("쓰던 중이 아니면 고르기가 열릴 때 얼굴판이 열린다", () => {
    const { pane, update } = setup();
    update(INTRO);
    expect(pane()).toBeNull();
    update(PICKING);
    expect(pane()?.dataset.dockPane).toBe("people");
  });
});
