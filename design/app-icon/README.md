# 미니피아 앱 아이콘

승인본: **등불 아래 여우**(결정 0137) — 중절모와 선글라스를 쓴 여우의 얼굴, 등불 빛에서 밤 남색으로 가라앉는 배경.

- `fox.png` : 배경이 투명한 원화. `node scripts/render-entry-scene.mjs <로컬 서버> icon` 이 게임 모델로 굽는다
- `node scripts/make-noir-brand.mjs` 가 원화로 아래 파일과 앱용 `public/`(favicon-32/96.png, apple-touch-icon.png, icon-192/512.png, icon-maskable-512.png)을 만든다
- `minifia-app-icon-1024.png` : 원본(정사각, 모서리는 OS 가 처리)
- `ios/AppIcon-1024.png` : 투명도 없음
- `android/` : 어댑티브 foreground/background 분리(핵심 그림은 가운데 66% 안), 스토어용 512

이전 승인본(중절모)의 원본은 git 이력에, 대안 `minifia-app-icon-A-moon.*` 와 `resume/minifia.png` 는 예전 그림 그대로 있다.
