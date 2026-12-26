// 认出材料里给的表格。后面写资料要照抄它的列名，一个都不能少。
import type { Material } from "../../shared/types";
import type { Table } from "../rules";

/** 逗号隔开的一行。引号里的逗号不算 */
const byComma = (line: string) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(m => (m[1]?.replaceAll('""', '"') ?? m[2] ?? "").trim());

function cellsOf(line: string): string[] {
  if (line.includes("\t")) return line.split("\t").map(c => c.trim());
  if (/[|｜]/.test(line)) return line.replace(/^\s*[|｜]|[|｜]\s*$/g, "").split(/[|｜]/).map(c => c.trim());
  return byComma(line);
}

/** 表名会印在交出去的那一页最上面，所以不要文件后缀和后面括号里的话，例如"目录.xlsx（节选）"只留"目录" */
export const nameOf = ({ title }: Table) => title.replace(/（[^（）]*）$/, "").replace(/\.[a-z]{3,4}$/i, "");

const isRuler = (cells: string[]) => cells.every(c => /^:?-{2,}:?$/.test(c));

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** 新名字要么带引号，要么后面就断句了，不然会把后半句也当成名字 */
const NEW_NAME = "(?:[“\"「]([^”\"」]{2,12})[”\"」]|([\\p{Script=Han}A-Za-z0-9]{2,8}?)(?=[了吧啊哈]?(?:[，。；、！,;!\\s]|$)))";

/**
 * 有人说了"第三栏不是甲，是乙""甲那一栏改成乙"的，由代码改列名。只靠模型的话，它常常忘了改。
 * 说到了"栏""列"的才算：光说"朝向改成东侧"，改的是格子里填什么。
 */
export function newNameOf(column: string, said: string): string | null {
  if (!/[栏列]|表头/.test(said)) return null;
  const old = `[“"「]?${escape(column)}[”"」]?`;
  const [notOld, change] = [`不(?:是|叫|要写|该写)${old}`, "(?:应该|应当|应|要)?(?:改成|改为|改叫|改名叫|换成|是|为|叫|写)"];
  const forms = [`${notOld}[，,；;、\\s]*(?:而)?${change}${NEW_NAME}`, `${old}(?:[这那]?一?[栏列])?(?:应该|要|得)?(?:改成|改为|改叫|改名叫|换成)${NEW_NAME}`, `(?:改成|改为|改叫|改名叫|换成|应为|应该是|应该叫)${NEW_NAME}[，,；;、\\s]*(?:而)?${notOld}`];
  const found = forms.map(form => new RegExp(form, "u").exec(said)).find(Boolean);
  return found?.[1] ?? found?.[2] ?? null;
}

/** 表格材料的第一行就是列名。别的材料只有连着两行都分成同样多格，才当成表格 */
export function readTable(material: Material): Table | null {
  const rows = material.text.split(/\r?\n/).filter(l => l.trim()).map(cellsOf).filter(r => !isRuler(r));
  const start = rows.findIndex((r, i) => r.length >= 3 && r.every(c => c) && (material.kind === "sheet" || rows[i + 1]?.length === r.length));
  if (start < 0) return null;
  const columns = rows[start]!;
  const body = rows.slice(start + 1).filter(r => r.length === columns.length || material.kind === "sheet");
  return { title: material.title, columns, rows: body.map(r => columns.map((_, i) => r[i] ?? "")) };
}
