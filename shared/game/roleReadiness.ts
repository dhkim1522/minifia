import { isAlive } from "./alive";
import type { Player, RoomState } from "./room";

/** 기다리는 사람 — 산 사람 가운데 봇·나간 사람·자리 비움(결정 0130)을 뺀다. */
export function humanSeats(state: RoomState): Player[] {
  return state.players.filter((p) => isAlive(p) && p.isBot !== true && p.left !== true && p.away !== true);
}

type ActionResult = { ok: true; state: RoomState } | { ok: false; error: "BAD_MESSAGE" | "WRONG_PHASE" };

export function confirmRole(state: RoomState, actorId: string): ActionResult {
  if (state.phase !== "roleReveal") return { ok: false, error: "WRONG_PHASE" };
  const actor = humanSeats(state).find((p) => p.id === actorId);
  if (!actor?.role) return { ok: false, error: "BAD_MESSAGE" };
  if (actor.roleReady === true) return { ok: true, state };
  const players = state.players.map((p) => (p.id === actorId ? { ...p, roleReady: true as const } : p));
  return { ok: true, state: { ...state, players } };
}

export function allRolesReady(state: RoomState): boolean {
  const humans = humanSeats(state);
  return humans.length > 0 && humans.every((p) => p.roleReady === true);
}
