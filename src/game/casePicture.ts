// 사건 기록 그림 한 장(결정 0132): 승리 팀, 전원의 얼굴과 직업, 사건의 전말 제목을 1080×1350 에 그린다.
// 아래에 첫 화면 주소만 싣는다(결정 0138). 방 코드·토큰은 싣지 않는다 — 방은 곧 사라지고, 그림은 모르는 사람도 본다.
// 사용자가 저장을 누를 때만 이 기기 안에서 만든다.
import type { RoomView } from "../../shared/protocol";
import { faceSrc } from "../net/assets";
import type { Highlight } from "./highlights";
import { ROLE_TEXT } from "./roleText";
import { RESULT_TEXT } from "./verdict";

const W = 1080;
const H = 1350;
const FILE_NAME = "minifia-case.png";

type Finished = RoomView & { result: NonNullable<RoomView["result"]> };
export type PictureOutcome = "shared" | "saved" | "cancelled" | "failed";

const loadFace = (src: string): Promise<HTMLImageElement | null> => new Promise((resolve) => {
  const img = new Image();
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = src;
});

/** 폭을 넘는 글은 뒤를 줄인다 */
function fit(g: CanvasRenderingContext2D, text: string, width: number): string {
  if (g.measureText(text).width <= width) return text;
  const chars = [...text];
  while (chars.length > 1 && g.measureText(`${chars.join("")}…`).width > width) chars.pop();
  return `${chars.join("")}…`;
}

async function draw(view: Finished, highlights: readonly Highlight[]): Promise<Blob | null> {
  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const g = canvas.getContext("2d");
  if (g === null) return null;
  const css = getComputedStyle(document.documentElement);
  const token = (name: string, fallback: string) => css.getPropertyValue(name).trim() || fallback;
  const paper = token("--gray-50", "#f4f1ea");
  const mute = token("--gray-300", "#b9b4c4");
  const red = token("--crimson-300", "#ff7d86");
  const lamp = token("--noir-accent", "#ffd98a");
  const family = getComputedStyle(document.body).fontFamily || "sans-serif";
  const font = (px: number, weight = 700) => { g.font = `${weight} ${px}px ${family}`; };

  g.fillStyle = token("--night-950", "#0d0b1a");
  g.fillRect(0, 0, W, H);
  const glow = g.createRadialGradient(W / 2, 0, 0, W / 2, 0, 900);
  glow.addColorStop(0, "rgba(255, 217, 138, 0.28)");
  glow.addColorStop(1, "rgba(255, 217, 138, 0)");
  g.fillStyle = glow;
  g.fillRect(0, 0, W, 900);

  const mafiaWon = view.result.winner === "mafiaWin";
  g.textAlign = "center";
  g.fillStyle = mafiaWon ? red : lamp;
  font(84, 800);
  g.fillText(RESULT_TEXT.title[view.result.winner], W / 2, 170);

  const seats = [...view.result.seats].sort((a, b) => a.seat - b.seat);
  const faces = await Promise.all(seats.map((s) => loadFace(faceSrc(s.seat, view.players.find((p) => p.seat === s.seat)?.animal))));
  const cols = 4;
  const cell = 240;
  seats.forEach((s, i) => {
    const row = Math.floor(i / cols);
    const inRow = Math.min(cols, seats.length - row * cols);
    const x = W / 2 + ((i % cols) - (inRow - 1) / 2) * cell;
    const y = 330 + row * 290;
    g.save();
    g.beginPath();
    g.arc(x, y, 78, 0, Math.PI * 2);
    g.fillStyle = "rgba(255, 255, 255, 0.08)";
    g.fill();
    g.clip();
    const face = faces[i];
    if (face) g.drawImage(face, x - 78, y - 78, 156, 156);
    g.restore();
    g.strokeStyle = s.job === "mafia" ? red : "rgba(255, 255, 255, 0.25)";
    g.lineWidth = 5;
    g.beginPath();
    g.arc(x, y, 78, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = paper;
    font(28);
    g.fillText(fit(g, view.players.find((p) => p.seat === s.seat)?.nickname ?? `${s.seat + 1}번 자리`, cell - 20), x, y + 122);
    g.fillStyle = s.job === "mafia" ? red : mute;
    font(28, 600);
    g.fillText(ROLE_TEXT[s.job].name, x, y + 160);
  });

  const top = 330 + Math.ceil(seats.length / cols) * 290;
  highlights.forEach((h, i) => {
    const y = top + 60 + i * 100;
    g.textAlign = "left";
    g.fillStyle = mute;
    font(30, 600);
    g.fillText(`${h.n}일째`, 130, y);
    g.fillStyle = paper;
    font(44);
    g.fillText(fit(g, h.title, 660), 280, y + 4);
  });
  g.textAlign = "center";
  g.fillStyle = mute;
  font(28, 600);
  g.fillText(fit(g, `minifia · ${location.host}`, W - 160), W / 2, H - 50);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
}

/** 그림을 만들어 공유 창을 열고, 공유가 없는 기기는 파일로 내려받는다 */
export async function saveCasePicture(view: Finished, highlights: readonly Highlight[]): Promise<PictureOutcome> {
  try {
    const blob = await draw(view, highlights);
    if (blob === null) return "failed";
    const file = new File([blob], FILE_NAME, { type: "image/png" });
    const picture: ShareData = { files: [file] };
    const invited: ShareData = { ...picture, text: `마피아 찾기 게임, 같이 해요 ${location.origin}` };
    // 글을 함께 받지 않는 기기에는 그림만 넘긴다
    const data = typeof navigator.canShare === "function" ? [invited, picture].find((row) => navigator.canShare(row)) : undefined;
    if (data !== undefined) {
      try {
        await navigator.share(data);
        return "shared";
      } catch (err) {
        // 사용자가 닫은 것은 실패가 아니다. 그 밖(제스처 만료 등)은 내려받기로 넘어간다
        if (err instanceof DOMException && err.name === "AbortError") return "cancelled";
      }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = FILE_NAME;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return "saved";
  } catch {
    return "failed";
  }
}
