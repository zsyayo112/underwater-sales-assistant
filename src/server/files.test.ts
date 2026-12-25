import { readFileSync } from "node:fs";
import { describe, expect, test, vi } from "vitest";
import { fileToText } from "./files";

const noImage = vi.fn(async () => { throw new Error("不该来认图片"); });
const file = (name: string, content: string | Uint8Array<ArrayBuffer>) => new File([content], name);
const fixture = (name: string) => file(name, new Uint8Array(readFileSync(`src/server/fixtures/${name}`)));

describe("上传的文件转成文字", () => {
  test("Excel：每个工作表都读，空表不要；日期、逗号、引号都不乱", async () => {
    expect(await fileToText(fixture("sample.xlsx"), noImage)).toEqual({
      kind: "sheet", title: "sample.xlsx",
      text: '【7号墩】\n桥名,桥墩编号,拍摄时间,现场备注\n望桐桥,P07,2026-12-18 09:30,水浑，看不清\n望桐桥,P07,2026-12-19,"说""再来一次"", 没定"\n\n【8号墩】\n桥名,数量\n望桐桥,3.5',
    });
  });

  test("Word：段落都在", async () => {
    const { kind, text } = await fileToText(fixture("sample.docx"), noImage);
    expect(kind).toBe("document");
    expect(text.split(/\n+/)).toEqual(["巡查要求", "一、照片要对得上桥墩。", "二、原始文件一起给。"]);
  });

  test("csv：UTF-8 和 GBK 都认得；开头的隐藏标记去掉", async () => {
    const gbk = new Uint8Array([0xcd, 0xfb, 0xcd, 0xa9, 0xc7, 0xc5, 0x2c, 0x50, 0x30, 0x37]); // 望桐桥,P07
    expect(await fileToText(file("a.csv", gbk), noImage)).toMatchObject({ kind: "sheet", text: "望桐桥,P07" });
    expect((await fileToText(file("a.csv", "\ufeff望桐桥,P07"), noImage)).text).toBe("望桐桥,P07");
  });

  test("图片：看内容认，不看文件名；交给模型读", async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const read = vi.fn(async () => "14:02　贺旭\n好");
    expect(await fileToText(file("截图.txt", png), read)).toEqual({ kind: "image", title: "截图.txt", text: "14:02　贺旭\n好" });
    expect(read).toHaveBeenCalledWith({ mime: "image/png", base64: Buffer.from(png).toString("base64") });
  });

  test.each([
    ["旧版 Excel", file("a.xls", "xx"), /另存成新格式/],
    ["改了名字的程序", file("a.docx", "MZ 不是文档"), /认不出这种文件/],
    ["坏掉的 Excel", file("a.xlsx", new Uint8Array([0x50, 0x4b, 0x03, 0x04, 9, 9])), /打不开/],
    ["空文件", file("a.txt", "  \n"), /没有读到文字/],
  ])("%s：说清楚为什么不行", async (_, bad, why) => {
    await expect(fileToText(bad, noImage)).rejects.toMatchObject({ code: "bad_input", message: expect.stringMatching(why) });
  });
});
