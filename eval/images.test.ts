// 比对的办法自己也要对：漏一句、记错人、改了字、多写了，都要看得出来
import { describe, expect, test } from "vitest";
import { compare } from "./images";

const RIGHT = "某群\n1月5日 09:10\n老周：东段先不做\n小唐：收到";

describe("图片转文字：和正确文字比", () => {
  test("名字和话分两行写、每句重写时间，都算对", () => {
    expect(compare(RIGHT, "某群\n1月5日 09:10\n09:10　老周\n东段先不做\n09:10　小唐\n收到")).toEqual({ total: 4, missing: [], extra: "" });
  });
  test("漏了一句", () => {
    expect(compare(RIGHT, "某群\n1月5日 09:10\n小唐\n收到").missing).toEqual(["老周：东段先不做"]);
  });
  test("话对，人记错了", () => {
    expect(compare(RIGHT, "某群\n1月5日 09:10\n小唐\n东段先不做\n小唐\n收到").missing).toContain("老周：东段先不做");
  });
  test("改了一个字", () => {
    expect(compare(RIGHT, "某群\n1月5日 09:10\n老周：西段先不做\n小唐：收到").missing).toEqual(["老周：东段先不做"]);
  });
  test("多写了图里没有的话", () => {
    expect(compare(RIGHT, "某群\n1月5日 09:10\n老周：东段先不做\n小唐：收到\n这是一张聊天截图").extra).toBe("这是一张聊天截图");
  });
  test("表格里的空行不算多写", () => {
    expect(compare("桥名,编号\n某桥,P1", "桥名,编号\n某桥,P1\n,\n,")).toEqual({ total: 2, missing: [], extra: "" });
  });
});
