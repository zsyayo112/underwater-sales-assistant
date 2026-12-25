// 上传的文件转成文字。转完先给林可看，她改好了再加进材料。
import { extractRawText } from "mammoth";
import readSheets from "read-excel-file/node";
import type { UploadResult } from "../shared/api";
import { Refusal } from "./errors";

type ReadImage = (image: { mime: string; base64: string }) => Promise<string>;
type Kind = UploadResult["kind"];

/** 看开头几个字节，不信文件名。docx 和 xlsx 都是 zip */
const STARTS: [mime: string, bytes: number[]][] = [
  ["image/png", [0x89, 0x50, 0x4e, 0x47]],
  ["image/jpeg", [0xff, 0xd8, 0xff]],
  ["zip", [0x50, 0x4b, 0x03, 0x04]],
];

export async function fileToText(file: File, readImage: ReadImage): Promise<UploadResult> {
  const bytes = Buffer.from(await file.arrayBuffer());
  const type = STARTS.find(([, start]) => start.every((byte, i) => bytes[i] === byte))?.[0];
  const ending = file.name.toLowerCase().split(".").pop() ?? "";
  const done = (kind: Kind, text: string): UploadResult => {
    if (!text.trim()) throw new Refusal("bad_input", "这个文件里没有读到文字。");
    return { kind, title: file.name.slice(0, 100), text: text.trim() };
  };

  if (type?.startsWith("image/")) return done("image", await readImage({ mime: type, base64: bytes.toString("base64") }));
  if (type === "zip" && ending === "docx") return done("document", (await open(() => extractRawText({ buffer: bytes }))).value);
  if (type === "zip" && ending === "xlsx") return done("sheet", sheetsToText(await open(() => readSheets(bytes))));
  if (["csv", "txt", "md"].includes(ending)) return done(ending === "csv" ? "sheet" : "other", decode(bytes));
  throw new Refusal("bad_input", "认不出这种文件。可以传 docx、xlsx、csv、txt 和 png、jpg 图片；旧版的 doc、xls 先另存成新格式。");
}

async function open<T>(read: () => Promise<T>): Promise<T> {
  try {
    return await read();
  } catch {
    throw new Refusal("bad_input", "这个文件打不开，可能损坏了或者设了密码。");
  }
}

type Cell = string | number | boolean | Date | null | undefined;

function sheetsToText(sheets: { sheet: string; data: Cell[][] }[]): string {
  const filled = sheets.filter(({ data }) => data.length);
  return filled.map(({ sheet, data }) => [...(filled.length > 1 ? [`【${sheet}】`] : []), ...data.map(toLine)].join("\n")).join("\n\n");
}

const toLine = (row: Cell[]) => row.map(cell => {
  const text = cell instanceof Date ? cell.toISOString().replace("T00:00:00.000Z", "").replace("T", " ").replace(/(:00)?\.000Z$/, "") : String(cell ?? "");
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}).join(",");

/** 国内的 Excel 存 csv 时常用 GBK，按 UTF-8 读不通就换它 */
function decode(bytes: Buffer): string {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("gb18030").decode(bytes);
  }
}
