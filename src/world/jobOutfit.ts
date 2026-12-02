// 직업 → 3D 의상 한 표. 탈락자가 보는 유령과 결과 역할 공개에 쓴다.
import { DEFAULT_LOOK } from "../../shared/game/look";
import type { OutfitId } from "./characterData";

/** 직업(RoleId) → 3D 의상 id. 시민은 기본 코트다 */
export const JOB_OUTFIT: Readonly<Record<string, OutfitId>> = {
  mafia: "mafia",
  police: "police",
  doctor: "doctor",
  citizen: DEFAULT_LOOK,
};

/** 알 수 없는 값·없는 값은 기본 코트. */
export function jobOutfit(job: string | undefined): OutfitId {
  return (job !== undefined && Object.hasOwn(JOB_OUTFIT, job) ? JOB_OUTFIT[job] : undefined) ?? DEFAULT_LOOK;
}
