// 역할 이름·카드 문구 한 문장(18.1 P181-0. 2026-11-12 사용자 요청으로 첫 문장(정체 선언)과 줄바꿈 제거 — 할 일 한 문장만 남긴다)·동료 줄 문구의 단일 출처. 구성표·배정은 shared/game/roles.ts, 화면 문구는 여기(roles.ts 주석 4행).
import type { RoleId } from "../../shared/game/roles";
import type { RoomView } from "../../shared/protocol";

export const ROLE_TEXT: Readonly<Record<RoleId, { name: string; desc: string }>> = {
  mafia: { name: "마피아", desc: "밤마다 동료와 한 명을 노려요." },
  police: { name: "경찰", desc: "밤이 되면 한 사람을 조사해요." },
  doctor: { name: "의사", desc: "밤마다 한 명을 살려요." },
  citizen: { name: "시민", desc: "단서와 행동을 살펴 마피아를 찾아요." },
};

/** 직업 카드의 할 일 문장. 동료가 없는 마피아에게는 동료를 말하지 않는다. */
export function roleDesc(role: RoleId, allies: readonly string[] | null): string {
  return role === "mafia" && allies?.length === 0 ? "밤마다 한 명을 노려요." : ROLE_TEXT[role].desc;
}

/** 마피아 동료 줄. 동료가 없으면 "혼자예요". */
export function alliesText(names: readonly string[]): string {
  return names.length === 0 ? "혼자예요" : `동료 · ${names.join(", ")}`;
}

/**
 * 마피아 본인 화면의 동료 닉네임. 서버가 마피아에게만 보낸 me.allies 의 자리 번호로 players 에서 찾는다.
 * 마피아가 아니면(또는 역할이 없으면) null — 동료 줄 자체가 없다. 마피아인데 동료가 없으면 [] ("혼자예요").
 */
export function allyNicknames(view: RoomView): string[] | null {
  if (view.me.role !== "mafia") return null;
  return (view.me.allies ?? []).flatMap((seat) => {
    const p = view.players.find((q) => q.seat === seat);
    return p ? [p.nickname] : [];
  });
}
