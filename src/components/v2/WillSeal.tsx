import { useId, useState } from "react";
import type { CSSProperties } from "react";
import "../../styles/letter.css";
import { LETTER_SEAL_AT_MS, LETTER_SEAL_MS, SEAL_GLYPH } from "../../game/willLetter";
import { stationeryArt } from "../../net/assets";

export function WillSeal({ delay }: { delay?: string }) {
  const [failed, setFailed] = useState(false);
  const animation = delay === undefined ? undefined : {
    "data-seal-at": LETTER_SEAL_AT_MS,
    style: { "--lw-delay": delay, "--lw-seal-duration": `${LETTER_SEAL_MS}ms` } as CSSProperties,
  };
  return (
    <span className="mf-letter__seal" data-will-seal="" aria-hidden="true" {...animation}>
      {failed ? <VectorSeal /> : (
        <img src={stationeryArt("seal")} alt="" width={84} height={84} draggable={false} onError={() => setFailed(true)} />
      )}
    </span>
  );
}

function VectorSeal() {
  const gradId = `lw-wax-${useId().replace(/[^a-zA-Z0-9]/g, "")}`;
  return (
    <svg viewBox="0 0 100 100" width="84" height="84">
      <defs>
        <radialGradient id={gradId} cx="38%" cy="30%" r="75%">
          <stop offset="0" className="mf-letter__wax-1" />
          <stop offset="0.55" className="mf-letter__wax-2" />
          <stop offset="1" className="mf-letter__wax-3" />
        </radialGradient>
      </defs>
      <path
        d="M50 4c10 0 14 6 22 7 9 1 18 6 18 16 0 7 4 10 4 20 0 8-5 12-4 20 1 10-8 17-17 18-8 1-12 8-23 8s-14-7-22-8C19 84 9 77 10 66c1-8-4-12-4-20 0-9 5-12 5-20C11 16 22 11 30 10 38 9 41 4 50 4z"
        fill={`url(#${gradId})`}
      />
      <circle className="mf-letter__seal-ring" cx="50" cy="50" r="30" />
      <circle className="mf-letter__seal-ring-hi" cx="50" cy="50" r="30" transform="translate(-1.5 -1.5)" />
      <text className="mf-letter__seal-glyph is-dark" x="50" y="63">
        {SEAL_GLYPH}
      </text>
      <text className="mf-letter__seal-glyph is-light" x="49" y="62">
        {SEAL_GLYPH}
      </text>
      <path className="mf-letter__seal-gloss" d="M22 28c4-8 12-12 22-12" />
    </svg>
  );
}
