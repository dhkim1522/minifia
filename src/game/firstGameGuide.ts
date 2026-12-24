import type { RoomView } from "../../shared/protocol";
import type { FirstGameGuideStep } from "../components/FirstGameGuide";
import { PRIVATE_ACTION_READY, PRIVATE_ACTION_TITLE } from "./phaseText";

const ROLE_FLIP: FirstGameGuideStep = {
  id: "role", title: "내 역할 확인", text: "카드를 눌러 내 역할을 확인하세요.",
  target: ".mf-card[role='button']:not(.mf-card--front)", preferBelow: true,
};
const ROLE_READY: FirstGameGuideStep = {
  ...ROLE_FLIP, target: "[data-role-ready]", text: "역할을 읽었으면 확인을 눌러요.", preferBelow: false,
};
const CLUE_INPUT: FirstGameGuideStep = {
  id: "clue", title: "첫 단서 남기기", text: "제시어를 떠올릴 단서를 쓰고 보내세요.",
  target: "[data-answer-input]:not([readonly])", preferBelow: true,
  inFlowPanel: { selector: ".mf-pregame__participants [data-dock-pane='people']", cardBoundary: "[data-keyword-card]" },
};
const LIAR_CLUE: FirstGameGuideStep = { ...CLUE_INPUT, text: "다른 사람에게 보여 줄 답을 쓰고 보내세요." };
const CLUE_SEND: FirstGameGuideStep = { ...CLUE_INPUT, target: "[data-answer-send]", text: "전송 아이콘을 눌러 단서를 보내세요." };
const ANSWER_SUSPECT: FirstGameGuideStep = {
  id: "answer-suspect", title: "답안에 의심 표시", text: "발표자의 답이 의심스러우면 눌러 보세요.",
  target: "[data-answer-suspect]:not([aria-pressed='true'])", cardBoundary: "[data-answer-presentation]",
  inlineWhenShort: ".mf-answer-presentation__action", pointFromSide: true,
};
const HOLD_SUSPECT: FirstGameGuideStep = {
  id: "hold-suspect", title: "의심 표시", text: "의심 가는 상대의 카드를 꾹 눌렀다 떼면 의심 고깔을 씌울 수 있어요.",
  target: "[data-dock-pane='people'] [data-table-controls]:has([data-suspect-holdable])",
  cardBoundary: "[data-dock-pane='people']", hold: true, group: true,
};
const HOLD_SUSPECT_TAB: FirstGameGuideStep = {
  id: "hold-suspect-tab", title: "의심 표시", text: "참가자를 열어 의심할 상대를 찾아요.",
  target: "[data-dock-tab='people'][aria-expanded='false']",
  completed: "[data-dock-pane='people']",
  cardBoundary: "[data-table-dock]",
};
const VERDICT: FirstGameGuideStep = {
  id: "verdict", title: "생사 투표", text: "살릴지 처형할지 골라요. 누르지 않으면 살린다로 세요.",
  target: ".mv-verdict:has([data-verdict]:enabled)", cardBoundary: ".mf-phase-event__card", group: true,
};
const VOTE: FirstGameGuideStep = {
  id: "nomination", title: "지목 투표", text: "모두 동시에 골라요. 의심되는 사람의 카드를 누르세요.",
  target: "[data-dock-pane='people'] [data-table-controls]:has(button[data-pick]:enabled)", cardBoundary: "[data-dock-pane='people']", group: true,
};
const VOTE_TAB: FirstGameGuideStep = { ...VOTE, target: "[data-dock-tab='people'][data-dock-vote]", text: "지목을 열어 의심되는 사람을 골라요." };
const NIGHT_TARGET: FirstGameGuideStep = {
  id: "night", title: PRIVATE_ACTION_TITLE, text: "행동할 대상을 골라요.",
  target: "[data-night-targets] [data-table-controls]:has(button[data-pick]:enabled), [data-face-list]:has(button[data-face]:enabled)",
  cardBoundary: "[data-dock-pane='people']", group: true,
};
const NIGHT_MAFIA: FirstGameGuideStep = { ...NIGHT_TARGET, text: "마피아 전원이 같은 상대를 고르면 지목이 확정돼요." };
const NIGHT_POLICE: FirstGameGuideStep = { ...NIGHT_TARGET, text: "조사할 사람을 골라 주세요." };
const NIGHT_DOCTOR: FirstGameGuideStep = { ...NIGHT_TARGET, text: "보호할 사람을 골라 주세요." };
const NIGHT_TAB: FirstGameGuideStep = { ...NIGHT_TARGET, target: "[data-dock-tab='people'][data-dock-pending]", text: "대상 선택을 열어 상대를 골라요." };
const NIGHT_DONE: FirstGameGuideStep = {
  id: "night", title: PRIVATE_ACTION_TITLE, text: `${PRIVATE_ACTION_READY}를 누르고 결과를 기다려요.`,
  target: "[data-night-done]:enabled", preferBelow: true,
};
const GHOST_CHAT: FirstGameGuideStep = {
  id: "ghost-chat", title: "유령 채팅", text: "여기서 다른 유령과 이야기할 수 있어요.",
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
      case "citizen": steps.push(NIGHT_DONE); break;
    }
  }
  if (options.ghostChat) steps.push(GHOST_INPUT, GHOST_CHAT);
  if (options.holdSuspect) {
    steps.push(HOLD_SUSPECT);
    if (view.day?.n === 1) steps.push(HOLD_SUSPECT_TAB);
  }
  return steps;
}
