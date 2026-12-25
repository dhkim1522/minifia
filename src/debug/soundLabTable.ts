// 소리 시험 페이지의 표 — 합격 문턱·단계 묶음·한글 이름 (12-06, D-18, D-19, UI-SPEC E).
// 시험 페이지 본체(soundLab.ts)만 가져온다: 운영 번들의 perfProbe 가 가져오는 soundLabData.ts 와 분리해 이 표가 진입 번들에 들어가지 않게 한다.
import type { SfxId, SoundId } from "../audio/recipes";

/**
 * 오프라인 렌더 합격 문턱 (D-18, T-12-22).
 * E2E 쪽 문턱(scripts/e2e/lib.mjs SOUND_RENDER_LIMITS)과 같아야 하고 e2eContract 시험이 대조한다.
 */
export const SOUND_LIMITS = {
  /** 소리 id 수: 침대 7 + 효과음 48 = 55 */
  count: 58,
  peakMaxDb: -3,
  rmsMinDb: -60,
  /** 효과음 측정 길이와 선언 길이의 허용 차이(ms) */
  lengthTolMs: 50,
} as const;

/** 필터가 잡음의 피크를 감쇠하므로 엔벨로프만으로 길이를 추정할 수 없는 소리의 참조값. */
export const AUDIBLE_LENGTH_REFERENCE_MS: Readonly<Partial<Record<SfxId, number>>> = {
  // 처형 먼지. 고정 시드, 44.1kHz, −60dBFS 오프라인 참조 렌더 1820.9ms를 반올림했다.
  "execution.rise": 1820,
};

export interface LabGroup {
  key: string;
  title: string;
  ids: readonly SfxId[];
}

/** 효과음을 단계로 묶는다(UI-SPEC C-2 의 표 제목 순서). 합집합이 SFX_IDS 전부 — 시험이 확인한다 */
export const LAB_GROUPS: readonly LabGroup[] = [
  { key: "common", title: "공통·로비·역할", ids: ["ui.tap", "ui.toggle", "ui.deny", "ui.card", "ui.host", "lobby.join", "game.start", "role.flip"] },
  {
    key: "day",
    title: "낮·지목·변론",
    ids: ["day.start", "timer.tick", "suspect.mark", "phase.vote", "pin.on", "tension.strings", "pick.tick", "pick.point", "runoff.intro", "runoff.reveal", "showdown.reveal", "vote.cast"],
  },
  { key: "verdict", title: "판결·처형", ids: ["verdict.heart", "verdict.flip", "execution.gavel", "verdict.reject", "fate.red", "fate.cold", "execution.rise"] },
  { key: "night", title: "밤·아침", ids: ["night.fall", "night.cue", "night.step", "morning.blow", "kill.slash", "morning.dawn", "morning.calm", "chalk.draw", "morning.saved", "will.quill", "will.seal", "will.fold"] },
  { key: "emote", title: "동작", ids: ["emote.clap", "emote.praise", "emote.handshake", "emote.dance", "emote.surprise", "emote.cry", "emote.deny", "emote.point", "emote.throat"] },
  { key: "result", title: "결과", ids: ["result.win", "result.lose"] },
  {
    key: "voice",
    title: "사회자 목소리",
    ids: ["voice.syl"],
  },
];

/** 소리마다 한글 이름 한 줄(C-1·C-2 의 '언제' 앞 구절) */
export const SOUND_NAMES: Readonly<Record<SoundId, string>> = {
  "bed.lobby": "대기실 배경음",
  "bed.reveal": "직업 공개 배경음",
  "bed.day": "낮 토론 배경음",
  "bed.vote": "지목·생사 투표 배경음",
  "bed.night": "밤 배경음",
  "bed.dawn": "아침 배경음",
  "bed.result": "결과 배경음",
  "ui.tap": "주요 버튼",
  "ui.toggle": "소리 단추",
  "ui.deny": "거절 토스트",
  "ui.card": "카드 도착",
  "ui.host": "사회자 알림",
  "lobby.join": "사람 입장",
  "game.start": "게임 시작",
  "role.flip": "직업 카드 공개",
  "day.start": "낮 시작 종",
  "timer.tick": "마지막 5초 틱",
  "suspect.mark": "의심표 붙이기",
  "phase.vote": "지목 시작 노크",
  "pin.on": "핀 조명 켜짐",
  "tension.strings": "긴장 현",
  "pick.tick": "지목 셋·둘·하나",
  "pick.point": "동시에 가리킴",
  "runoff.intro": "결선 시작",
  "runoff.reveal": "결선 득표 공개",
  "showdown.reveal": "마지막 3인 공개",
  "vote.cast": "생사 선택",
  "verdict.heart": "심장 박동",
  "verdict.flip": "표 뒤집힘",
  "execution.gavel": "처형 확정",
  "fate.red": "마피아였어요",
  "fate.cold": "마피아가 아니었어요",
  "execution.rise": "유령 떠오름",
  "verdict.reject": "살아남았어요",
  "night.fall": "밤 시작",
  "night.cue": "밤 기척",
  "night.step": "밤 발소리",
  "morning.blow": "습격음",
  "kill.slash": "암살 칼날",
  "morning.dawn": "아침 시작",
  "morning.calm": "평화로운 밤",
  "chalk.draw": "분필 윤곽",
  "morning.saved": "누군가 살아남",
  "will.quill": "편지 쓰기",
  "will.seal": "편지 인장",
  "will.fold": "편지 접힘",
  "emote.clap": "박수",
  "emote.praise": "최고",
  "emote.handshake": "악수",
  "emote.dance": "춤",
  "emote.surprise": "깜짝",
  "emote.cry": "엉엉",
  "emote.deny": "손사래",
  "emote.point": "손가락",
  "emote.throat": "목 긋기",
  "result.win": "내 팀 승리",
  "result.lose": "내 팀 패배",
  "voice.syl": "사회자 웅얼 음절",
};
