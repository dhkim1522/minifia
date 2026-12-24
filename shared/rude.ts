// 거친 말 가리기(결정 0135). 채팅은 받는 기기에서 글자 수만큼 동그라미로 바꾸고, 이름은 처음부터 받지 않는다.
// 이 게임에서 늘 쓰는 말("죽어", "죽여", "처형")은 넣지 않는다. 띄어쓰기로 떨어진 글자는 잇지 않는다("다시 발표").
// 뒤돌아보기 정규식은 옛 사파리에서 파일 전체를 멈추므로 쓰지 않는다 — 앞뒤 글자는 콜백에서 본다.

/** 글자 사이에 끼운 기호·숫자(두 개까지)는 건너뛰고 본다. */
const GAP = "[^\\p{L}\\s]{0,2}";
const spread = (word: string): string => [...word].join(GAP);

const WORDS = [
  "씨발", "씨빨", "씨팔", "씨벌", "씨바", "쒸발", "시발", "시팔", "시벌",
  "병신", "븅신", "지랄", "좆", "존나", "썅", "개새끼", "개색기", "개색끼", "새끼야", "새끼들", "이새끼", "저새끼", "그새끼", "미친새끼",
  "미친놈", "미친년", "씹새", "씹년", "씹놈", "씹할", "창녀", "느금마", "니애미", "니에미", "엠창", "섹스", "강간",
  "ㅅㅂ", "ㅆㅂ", "ㅂㅅ", "ㅄ", "ㅈㄹ", "ㅗㅗ",
  "fuck", "bitch", "nigger", "faggot",
];
const RUDE = new RegExp([...WORDS].sort((a, b) => b.length - a.length).map(spread).join("|"), "giu");

/** 욕처럼 보이지만 아닌 자리: "다시발표", "시발점", "글씨바꿔", "아저씨바로". */
function innocent(found: string, before: string, after: string): boolean {
  if (/^시/u.test(found)) return /[가-힣]$/u.test(before) || /^[점역]/u.test(after);
  if (/^씨바/u.test(found)) return /[가-힣]$/u.test(before) || /^[가-힣]/u.test(after);
  return false;
}

function eachRude(text: string, onFound: (found: string) => string): string {
  return text.replace(RUDE, (...args) => {
    const found = args[0] as string;
    const at = args[1] as number;
    return innocent(found, text.slice(0, at), text.slice(at + found.length)) ? found : onFound(found);
  });
}

/** 거친 말을 글자 수만큼 ○ 로 바꾼다. 없으면 받은 글 그대로다. */
export function softenText(text: string): string {
  return eachRude(text, (found) => "○".repeat([...found].length));
}

export function isRude(text: string): boolean {
  return softenText(text) !== text;
}
