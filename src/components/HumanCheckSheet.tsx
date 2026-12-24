import { useEffect, useRef } from "react";
import { Sheet } from "./Sheet";
import "../styles/room-menu.css";

// 사람 확인(결정 0135): 서버가 HUMAN_CHECK 를 돌려줄 때만 뜬다. 확인 창의 코드는 그때 처음 내려받는다.

const SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

interface Turnstile {
  render(el: HTMLElement, options: { sitekey: string; theme: "dark"; language: "ko"; callback(token: string): void; "error-callback"(): void }): string;
  remove(id: string): void;
}
const turnstileOf = (): Turnstile | undefined => (globalThis as { turnstile?: Turnstile }).turnstile;

let loading: Promise<Turnstile> | null = null;
function loadTurnstile(): Promise<Turnstile> {
  loading ??= new Promise<Turnstile>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      const api = turnstileOf();
      if (api) resolve(api);
      else reject(new Error("turnstile"));
    };
    script.onerror = () => reject(new Error("turnstile"));
    document.head.append(script);
  }).catch((e: unknown) => {
    loading = null; // 다음에 다시 받는다
    throw e;
  });
  return loading;
}

export interface HumanCheckSheetProps {
  siteKey: string;
  onPass(token: string): void;
  onFail(): void;
  onClose(): void;
}

export function HumanCheckSheet({ siteKey, onPass, onFail, onClose }: HumanCheckSheetProps) {
  const box = useRef<HTMLDivElement>(null);
  const handlers = useRef({ onPass, onFail });
  handlers.current = { onPass, onFail };
  useEffect(() => {
    let widget: string | null = null;
    let gone = false;
    loadTurnstile().then(
      (api) => {
        if (gone || box.current === null) return;
        widget = api.render(box.current, {
          sitekey: siteKey,
          theme: "dark",
          language: "ko",
          callback: (token) => handlers.current.onPass(token),
          "error-callback": () => handlers.current.onFail(),
        });
      },
      () => {
        if (!gone) handlers.current.onFail();
      },
    );
    return () => {
      gone = true;
      if (widget !== null) turnstileOf()?.remove(widget);
    };
  }, [siteKey]);
  return (
    <Sheet label="사람 확인" centered showClose className="mf-room-menu" onClose={onClose}>
      <div className="mf-room-menu__header">
        <h2 className="mf-t-heading mf-room-menu__title">사람 확인</h2>
      </div>
      <div ref={box} className="mf-human-check" data-human-check="" />
    </Sheet>
  );
}
