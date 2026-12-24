import type { Plugin as PostcssPlugin, Rule as PostcssRule } from "postcss";

// 앱 설정의 "움직임 줄이기"(결정 0134): 기기 설정용 규칙마다 루트 표식을 보는 같은 규칙을 하나 더 만든다.
// 스타일 파일에는 지금처럼 @media (prefers-reduced-motion: reduce) 만 쓰면 된다.
export const reducedMotionSwitch = (): PostcssPlugin => ({
  postcssPlugin: "minifia:reduced-motion-switch",
  AtRule: {
    media(at) {
      if (at.params !== "(prefers-reduced-motion: reduce)") return;
      const copies = (at.nodes ?? []).map((node) => {
        const copy = node.clone();
        const mark = (rule: PostcssRule): void => {
          rule.selectors = rule.selectors.map((s) => (/^(:root|html)/.test(s) ? s.replace(/^(:root|html)/, "html[data-reduced-motion]") : `html[data-reduced-motion] ${s}`));
        };
        if (copy.type === "rule") mark(copy);
        else if (copy.type === "atrule" && copy.name !== "keyframes") copy.walkRules(mark);
        return copy;
      });
      at.after(copies);
    },
  },
});
