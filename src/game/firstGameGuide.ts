import type { RoomView } from "../../shared/protocol";
import type { FirstGameGuideStep } from "../components/FirstGameGuide";
import { PRIVATE_ACTION_TITLE } from "./phaseText";

const ROLE_FLIP: FirstGameGuideStep = {
  id: "role", title: "내 직업 확인", text: "카드를 눌러 내 직업을 확인해요.",
  target: ".mf-card[role='button']:not(.mf-card--front)", preferBelow: true,
};
const ROLE_READY: FirstGameGuideStep = {
  ...ROLE_FLIP, target: "[data-role-ready]", text: "직업을 읽었으면 확인을 눌러요.", avoid: ".mf-card",
};
const CLUE_INPUT: FirstGameGuideStep = {
  id: "clue", title: "첫 단서 남기기", text: "제시어를 떠올릴 단서를 써서 보내요.",
  target: "[data-answer-input]:not([readonly])", preferBelow: true,
  cardBoundary: "[data-keyword-card]", inFlowPanel: ".mf-pregame__participants [data-dock-pane='people']",
};
const LIAR_CLUE: FirstGameGuideStep = { ...CLUE_INPUT, text: "모두에게 보여 줄 단서를 써서 보내요." };
const CLUE_SEND: FirstGameGuideStep = { ...CLUE_INPUT, target: "[data-answer-send]", text: "보내기를 눌러 단서를 보내요." };
const ANSWER_SUSPECT: FirstGameGuideStep = {
  id: "answer-suspect", title: "단서에 의심 표시", text: "단서가 의심스러우면 눌러요.",
  target: "[data-answer-suspect]:not([aria-pressed='true'])", cardBoundary: "[data-answer-presentation]",
  inlineWhenShort: ".mf-answer-presentation__action",
};
/** 토론·유령 채팅처럼 오래 이어지는 단계의 안내는 이만큼 뒤에 글을 접는다 */
const FOLD_MS = 10_000;
const HOLD_SUSPECT: FirstGameGuideStep = {
  id: "hold-suspect", foldAfterMs: FOLD_MS, title: "의심 표시", text: "의심되는 사람의 카드를 꾹 눌렀다 떼면 의심 고깔을 씌워요.",
  target: "[data-dock-pane='people'] [data-table-controls]:has([data-suspect-holdable])",
  cardBoundary: "[data-dock-pane='people']",
};
const HOLD_SUSPECT_TAB: FirstGameGuideStep = {
  id: "hold-suspect-tab", foldAfterMs: FOLD_MS, title: "의심 표시", text: "참가자 목록에서 의심되는 사람을 골라요.",
  target: "[data-dock-tab='people'][aria-expanded='false']",
  completed: "[data-dock-pane='people']",
  cardBoundary: "[data-table-dock]",
};
const VERDICT: FirstGameGuideStep = {
  id: "verdict", title: "생사 투표", text: "살릴지 처형할지 골라요. 고르지 않으면 '살리기'로 처리돼요.",
  target: ".mv-verdict:has([data-verdict]:enabled)", cardBoundary: ".mf-phase-event__card",
};
const VOTE: FirstGameGuideStep = {
  id: "nomination", title: "지목 투표", text: "모두 동시에 골라요. 의심되는 사람의 카드를 눌러요.",
  target: "[data-dock-pane='people'] [data-table-controls]:has(button[data-pick]:enabled)", cardBoundary: "[data-dock-pane='people']",
};
const VOTE_TAB: FirstGameGuideStep = { ...VOTE, target: "[data-dock-tab='people'][data-dock-vote]", text: "지목을 열어 의심되는 사람을 골라요." };
const NIGHT_TARGET: FirstGameGuideStep = {
  id: "night", title: PRIVATE_ACTION_TITLE, text: "행동할 대상을 골라요.",
  target: "[data-night-targets] [data-table-controls]:has(button[data-pick]:enabled), [data-face-list]:has(button[data-face]:enabled)",
  cardBoundary: "[data-dock-pane='people']",
};
const NIGHT_MAFIA: FirstGameGuideStep = { ...NIGHT_TARGET, text: "마피아끼리 같은 사람을 골라야 해요." };
const NIGHT_POLICE: FirstGameGuideStep = { ...NIGHT_TARGET, text: "조사할 사람을 골라요." };
const NIGHT_DOCTOR: FirstGameGuideStep = { ...NIGHT_TARGET, text: "지킬 사람을 골라요." };
const NIGHT_TAB: FirstGameGuideStep = { ...NIGHT_TARGET, target: "[data-dock-tab='people'][data-dock-pending]", text: "대상 선택을 열어 사람을 골라요." };
const NIGHT_CITIZEN: FirstGameGuideStep = { ...NIGHT_TARGET, text: "가장 의심되는 사람을 골라요. 맞았는지는 게임이 끝나면 알려 줘요." };
const GHOST_CHAT: FirstGameGuideStep = {
  id: "ghost-chat", foldAfterMs: FOLD_MS, title: "유령 채팅", text: "여기서 다른 유령과 이야기할 수 있어요.",
  target: "[data-dock-tab='chat'][aria-expanded='false']",
};
const GHOST_INPUT: FirstGameGuideStep = {
  ...GHOST_CHAT, target: "[data-dock-pane='chat'] [data-chat-input]:not([readonly])",
  completed: "[data-dock-pane='chat'] [data-chat-input]:focus",
};

export function firstGameGuideSteps(view: RoomView, options: {
  blocked: boolean;
  canVote: boolean;
  nightAvailable: boolean;
  ghostChat: boolean;
  answerSuspect: boolean;
  holdSuspect: boolean;
}): readonly FirstGameGuideStep[] {
  if (options.blocked) return [];
  const steps: FirstGameGuideStep[] = [];
  if (view.phase === "roleReveal" && view.me.role !== undefined && view.me.roleReady !== true) {
    steps.push(ROLE_READY, ROLE_FLIP);
  }
  if (view.phase === "keyword" && view.me.answer?.final !== true) {
    steps.push(CLUE_SEND, view.me.keyword === undefined ? LIAR_CLUE : CLUE_INPUT);
  }
  if (options.answerSuspect) steps.push(ANSWER_SUSPECT);
  if (view.phase === "verdict" && view.day?.verdictCount === undefined && view.day?.candidate !== view.me.seat && view.me.verdictVote === undefined) steps.push(VERDICT);
  if (options.canVote) steps.push(VOTE, VOTE_TAB);
  if (options.nightAvailable && view.me.pick === undefined && view.me.nightDone !== true) {
    switch (view.me.role) {
      case "mafia": steps.push(NIGHT_MAFIA, NIGHT_TAB); break;
      case "police": steps.push(NIGHT_POLICE, NIGHT_TAB); break;
      case "doctor": steps.push(NIGHT_DOCTOR, NIGHT_TAB); break;
      case "citizen": steps.push(NIGHT_CITIZEN, NIGHT_TAB); break;
    }
  }
  if (options.ghostChat) steps.push(GHOST_INPUT, GHOST_CHAT);
  if (options.holdSuspect) {
    steps.push(HOLD_SUSPECT);
    if (view.day?.n === 1) steps.push(HOLD_SUSPECT_TAB);
  }
  return steps;
}
