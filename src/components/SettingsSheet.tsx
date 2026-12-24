import { useId, useState } from "react";
import type { SoundView } from "../audio/useSound";
import { setDevicePrefs, useDevicePrefs, type DevicePrefs } from "../net/devicePrefs";
import { Sheet } from "./Sheet";
import "../styles/room-menu.css";

// 설정(결정 0134): 배경음·효과음 크기, 움직임 줄이기, 가벼운 화질, 거친 말 가리기. 이 기기에만 저장되고 서버로 가지 않는다.
// 설명 문장 없이 바로 만지고 바로 듣는다 — 효과음 크기는 손을 떼면 한 번 들려준다.

const STEP = 0.1;

export interface SettingsSheetProps {
  sound: SoundView;
  onClose(): void;
}

export function SettingsSheet({ sound, onClose }: SettingsSheetProps) {
  const prefs = useDevicePrefs();
  const [volumes, setVolumes] = useState(() => sound.engine.volumes());
  const change = (key: "bgm" | "sfx", value: number): void => {
    sound.engine.setVolumes({ [key]: value });
    setVolumes(sound.engine.volumes());
  };
  return (
    <Sheet label="설정" centered showClose className="mf-room-menu" onClose={onClose}>
      <div className="mf-room-menu__header">
        <h2 className="mf-t-heading mf-room-menu__title">설정</h2>
      </div>
      <div className="mf-room-menu__actions" data-settings="">
        {sound.supported ? (
          <>
            <Volume label="배경음" name="bgm" value={volumes.bgm} onChange={(v) => change("bgm", v)} />
            <Volume label="효과음" name="sfx" value={volumes.sfx} onChange={(v) => change("sfx", v)} onRelease={() => sound.engine.sampleSfx()} />
          </>
        ) : null}
        <Toggle label="움직임 줄이기" name="reduceMotion" on={prefs.reduceMotion} />
        <Toggle label="가벼운 화질" name="lightGraphics" on={prefs.lightGraphics} />
        <Toggle label="거친 말 가리기" name="softWords" on={prefs.softWords} />
      </div>
    </Sheet>
  );
}

function Volume({ label, name, value, onChange, onRelease }: { label: string; name: string; value: number; onChange(v: number): void; onRelease?(): void }) {
  const id = useId();
  return (
    <div className="mf-setting">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        type="range"
        min={0}
        max={1}
        step={STEP}
        value={value}
        data-setting={name}
        aria-valuetext={`${Math.round(value * 100)}%`}
        style={{ "--fill": `${value * 100}%` } as React.CSSProperties}
        onChange={(e) => onChange(Number(e.target.value))}
        onPointerUp={onRelease}
        onKeyUp={onRelease}
      />
    </div>
  );
}

function Toggle({ label, name, on }: { label: string; name: keyof DevicePrefs; on: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="mf-setting mf-setting--switch" data-setting={name} onClick={() => setDevicePrefs({ [name]: !on })}>
      <span>{label}</span>
      <span className="mf-setting__knob" aria-hidden="true" />
    </button>
  );
}
