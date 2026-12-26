"use client";
// 带表格的一页资料：预览、改、打印
import { type ReactNode, useState } from "react";
import type { Draft, Sheet } from "@/src/shared/types";
import { Button, Cross, FIELD, GrowingText, Words } from "./ui";
import { headingOf } from "./words";

const isBlank = (value: string) => !value.trim();
export const countBlanks = (sheet: Sheet) => sheet.rows.flat().filter(isBlank).length;

/** 屏幕上的样子。空格子涂上颜色，提醒林可去填，不替她编 */
export function SheetPreview({ draft, sheet }: { draft: Draft; sheet: Sheet }) {
  return (
    <div className="rounded-lg border border-line bg-paper p-4">
      <p className="text-base font-semibold text-ink text-balance"><Words text={headingOf(draft)} /></p>
      {sheet.notice && <p className="mt-2.5 border-y border-line-strong bg-surface px-2.5 py-1.5 text-sm font-semibold text-ink text-pretty">{sheet.notice}</p>}
      {draft.body && <p className="mt-2.5 text-base leading-relaxed whitespace-pre-line text-ink lg:text-sm">{draft.body}</p>}
      {/* 格子能窄就窄，七八列也尽量一眼看全；文件名太长时才需要左右滑 */}
      <div tabIndex={0} role="region" aria-label="表格，太宽时可以左右滑" className="mt-3 overflow-x-auto rounded-md border border-line">
        <table className="w-full border-collapse text-sm tabular-nums lg:text-xs">
          <Head columns={sheet.columns} cell="min-w-10 border-r border-b border-line bg-surface px-1 py-2 text-left align-top font-semibold text-soft last:border-r-0 lg:px-2" />
          <tbody>
            {sheet.rows.map((row, index) => (
              <tr key={index}>
                {row.map((value, column) => (
                  <td key={column} className={`border-r border-b border-line px-1 py-2 align-top text-ink break-keep wrap-normal last:border-r-0 lg:px-2 [tr:last-child>&]:border-b-0 ${isBlank(value) ? "bg-soon-soft" : ""}`}>{isBlank(value) ? <span className="sr-only">待填</span> : value}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Head({ columns, cell }: { columns: string[]; cell: string }) {
  return <thead><tr>{columns.map((column, index) => <th key={index} scope="col" className={`text-balance wrap-normal ${cell}`}><Words text={column} /></th>)}</tr></thead>;
}

interface EditorProps {
  sheet: Sheet;
  /** 没写标题时，打印出来用的那个 */
  title: string;
  onChange(sheet: Sheet): void;
  /** 表格上面那段说明的输入框 */
  children: ReactNode;
}

/** 一格一行地填，手机上也好点 */
export function SheetEditor({ sheet, title, onChange, children }: EditorProps) {
  const setRows = (rows: string[][]) => onChange({ ...sheet, rows });
  // 点"填几格"就是要填空格子，一打开先把光标放到第一个空格子里
  const [first] = useState(() => sheet.rows.flatMap((row, at) => row.map((value, column) => ({ at, column, value }))).find(cell => isBlank(cell.value)));
  const setCell = (at: number, column: number, value: string) =>
    setRows(sheet.rows.map((row, index) => (index === at ? row.map((old, i) => (i === column ? value : old)) : row)));
  return (
    <div className="space-y-3">
      <Cell label="标题"><input value={sheet.heading} placeholder={title} onChange={event => onChange({ ...sheet, heading: event.target.value })} className={FIELD} /></Cell>
      <Cell label="必须写明的话"><GrowingText value={sheet.notice} onChange={notice => onChange({ ...sheet, notice })} /></Cell>
      <Cell label="说明">{children}</Cell>
      {sheet.rows.map((row, at) => (
        <div key={at} role="group" aria-label={`第 ${at + 1} 行`} className="space-y-2.5 border-t border-line pt-3">
          {sheet.rows.length > 1 && (
            <div className="flex min-h-11 items-center justify-between">
              <p className="text-sm font-semibold text-ink">第 {at + 1} 行</p>
              <Cross name={`去掉第 ${at + 1} 行`} className="-mr-3" onClick={() => setRows(sheet.rows.filter((_, index) => index !== at))} />
            </div>
          )}
          {sheet.columns.map((name, column) => (
            <Cell key={column} label={name}><input autoFocus={at === first?.at && column === first.column} value={row[column] ?? ""} onChange={event => setCell(at, column, event.target.value)} className={`${FIELD} scroll-my-24`} /></Cell>
          ))}
        </div>
      ))}
      <Button look="quiet" onClick={() => setRows([...sheet.rows, sheet.columns.map(() => "")])}>再加一行</Button>
    </div>
  );
}

function Cell({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="grid items-center gap-x-3 gap-y-1.5 sm:grid-cols-[7rem_minmax(0,1fr)]">
      <span className="text-sm font-medium text-soft lg:text-xs">{label}</span>{children}
    </label>
  );
}

/** 平时看不见，打印时只出这一页。空格子就留空，方便手写 */
export function PrintPage({ draft }: { draft: Draft | undefined }) {
  if (!draft?.sheet) return null;
  const { notice, columns, rows } = draft.sheet;
  return (
    <div className="hidden p-[16mm] text-[11pt] leading-normal print:block">
      <p className="mb-[4mm] text-[18pt] font-bold">{headingOf(draft)}</p>
      {notice && <p className="mb-[4mm] border-y-2 border-ink py-[2mm] text-[13pt] font-bold">{notice}</p>}
      <p className="mb-[5mm] whitespace-pre-line">{draft.body}</p>
      <table className="w-full border-collapse">
        <Head columns={columns} cell="border border-line p-[2mm] text-left font-bold" />
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className="break-inside-avoid">{row.map((value, column) => <td key={column} className="h-[14mm] border border-line p-[2mm] align-top">{value}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
