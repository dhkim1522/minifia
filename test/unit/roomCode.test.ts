import { describe, expect, it } from "vitest";
import { generateRoomCode, isRoomCode } from "../../shared/roomCode";

describe("generateRoomCode", () => {
  it("앞자리 0 을 허용하는 6자리 숫자 코드를 만든다", () => {
    const seq = [0, 0, 0, 0, 0, 7];
    let i = 0;
    expect(generateRoomCode(() => seq[i++]!)).toBe("000007");
  });

  it("randInt 는 항상 인자 10 으로 여섯 번 불린다", () => {
    const args: number[] = [];
    generateRoomCode((n) => {
      args.push(n);
      return 3;
    });
    expect(args.join(",")).toBe("10,10,10,10,10,10");
  });
});

describe("isRoomCode", () => {
  it("6자리 숫자(앞자리 0 포함)만 참이다", () => {
    expect(isRoomCode("000123")).toBe(true);
    expect(isRoomCode("999999")).toBe(true);
  });

  it("4자리·문자 섞임·7자리·빈 문자열은 거짓이다", () => {
    expect(isRoomCode("1234")).toBe(false);
    expect(isRoomCode("12a456")).toBe(false);
    expect(isRoomCode("1234567")).toBe(false);
    expect(isRoomCode("")).toBe(false);
  });
});
