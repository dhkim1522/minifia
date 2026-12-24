// 이 기기에서 채팅을 가린 사람(결정 0135). 상대에게 알리지 않고 서버로도 보내지 않는다. 방이 바뀌면 비운다.
// 자리는 대기실에서 다른 사람에게 넘어갈 수 있어 닉네임으로 기억한다(한 방 안에서 겹치지 않는다).
import { useCallback, useEffect, useMemo, useState } from "react";
import type { PublicPlayer } from "../../shared/protocol";
import type { ChatStore } from "./chatStore";

export const MUTED_KEY = "minifia:muted";

function load(code: string): readonly string[] {
  try {
    const v = JSON.parse(globalThis.sessionStorage.getItem(MUTED_KEY) ?? "null") as { code?: unknown; names?: unknown } | null;
    return v?.code === code && Array.isArray(v.names) ? v.names.filter((n): n is string => typeof n === "string") : [];
  } catch {
    return [];
  }
}

function save(code: string, names: readonly string[]): void {
  try {
    globalThis.sessionStorage.setItem(MUTED_KEY, JSON.stringify({ code, names }));
  } catch {
    // 저장이 막혀도 이 화면에서는 적용된다
  }
}

const NOBODY: readonly PublicPlayer[] = [];

export interface MutedPeople {
  seats: ReadonlySet<number>;
  toggle(nickname: string): void;
}

export function useMutedPeople(code: string, players: readonly PublicPlayer[] | undefined, chat: ChatStore): MutedPeople {
  const [names, setNames] = useState(() => load(code));
  const list = players ?? NOBODY;
  const seats = useMemo(() => new Set(list.filter((p) => names.includes(p.nickname)).map((p) => p.seat)), [list, names]);
  useEffect(() => chat.setMuted(seats), [chat, seats]);
  const toggle = useCallback((nickname: string) => {
    setNames((prev) => {
      const next = prev.includes(nickname) ? prev.filter((n) => n !== nickname) : [...prev, nickname];
      save(code, next);
      return next;
    });
  }, [code]);
  return { seats, toggle };
}
