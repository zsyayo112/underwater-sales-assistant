"use client";
// 材料：加、改、去掉、恢复。改过还没整理时，"重新整理"变成最显眼的按钮
import { type ReactNode, useState } from "react";
import type { Material } from "@/src/shared/types";
import { useApp } from "./app-context";
import { useNextButton } from "./run-strip";
import { PRODUCT_ID } from "./shared-names";
import { formatTime, toMs } from "./time";
import { Button, Section, Tag } from "./ui";
import { isFromElsewhere, isWorking, KIND_NAMES, projectName, startLabel } from "./words";

const FIRST = 10;
const SEARCH_FROM = 15;

export function Materials() {
  const { state, start, open } = useApp();
  const [word, setWord] = useState("");
  const [all, setAll] = useState(false);
  const next = useNextButton();
  const again = next ?? { label: "重新整理", look: "plain" as const, press: start };
  if (!state.materials.length) return null;
  const newestFirst = state.materials.toSorted((a, b) => toMs(b.time ?? b.addedAt) - toMs(a.time ?? a.addedAt));
  const mine = newestFirst.filter(material => !isFromElsewhere(state, material));
  const elsewhere = newestFirst.filter(material => isFromElsewhere(state, material) && !material.removed);
  const used = mine.filter(material => !material.removed);
  const removed = mine.filter(material => material.removed);
  const found = used.filter(material => `${material.title}${material.by ?? ""}${material.text}`.includes(word.trim()));
  return (
    <Section
      id="materials" title="材料" count={`${used.length} 份`}
      aside={(
        <div className="flex gap-3">
          <Button onClick={() => open({ kind: "material", id: null })}>加材料</Button>
          {/* 手机上最下面已经有这时候最该点的，这里就不放两个一样的 */}
          {!isWorking(state.run) && state.lastRunAt && <Button look={again.look} className={next ? "max-lg:hidden" : ""} onClick={again.press}>{again.label}</Button>}
        </div>
      )}
    >
      {used.length > SEARCH_FROM && (
        <input type="search" value={word} onChange={event => setWord(event.target.value)} aria-label="在材料里搜" placeholder="搜标题、人名、原文" className="mb-2 min-h-11 w-full rounded-lg border border-line bg-paper px-3" />
      )}
      <ul>{found.slice(0, all ? undefined : FIRST).map(material => <Row key={material.id} material={material} />)}</ul>
      {!all && found.length > FIRST && <Button look="quiet" onClick={() => setAll(true)}>再看 {found.length - FIRST} 份</Button>}
      {!found.length && <p className="text-soft">{word ? `没有找到“${word}”。` : "材料都去掉了。"}</p>}
      {elsewhere.length > 0 && (
        <Group title="别的项目里提到的" count={`${elsewhere.length} 份`}>
          {elsewhere.map(material => <Elsewhere key={material.id} material={material} />)}
        </Group>
      )}
      {removed.length > 0 && (
        <Group title="去掉的" count={`${removed.length} 份，整理时不看`}>
          {removed.map(material => <Row key={material.id} material={material} />)}
        </Group>
      )}
      <p className="mt-3 text-soft">
        整理时还会对照 <Button look="quiet" onClick={() => open({ kind: "source", materialId: PRODUCT_ID, quote: null })}>公司和产品说明</Button>
      </p>
    </Section>
  );
}

function Group({ title, count, children }: { title: string; count: string; children: ReactNode }) {
  return (
    <>
      <h3 className="mt-6 mb-1 font-semibold text-soft">{title} <span className="font-normal">{count}</span></h3>
      <ul>{children}</ul>
    </>
  );
}

/** 一份材料占一行：左边是时间，中间是名字和要说明的，右边是按钮 */
function Line({ material, tag, note, buttons }: { material: Material; tag?: ReactNode; note?: ReactNode; buttons: ReactNode }) {
  return (
    <li className="ledger border-t border-line py-3 lg:items-baseline">
      <span className="text-sm text-soft lg:text-base">{material.time ? formatTime(material.time) : "时间不清楚"}</span>
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-5">
        <div className="min-w-0 flex-1 basis-56">
          <p className="flex flex-wrap items-baseline gap-x-2">
            <span className={material.removed ? "text-soft line-through" : "font-semibold"}>{material.title}</span>
            <span className="text-sm text-soft">{KIND_NAMES[material.kind]}{material.by && `，${material.by}`}</span>
            {tag}
          </p>
          {note}
        </div>
        <div className="flex flex-wrap gap-x-5">{buttons}</div>
      </div>
    </li>
  );
}

function Row({ material }: { material: Material }) {
  const { state, act, open, setToast } = useApp();
  const failed = state.run?.failed.find(one => one.materialId === material.id);
  const unsorted = material.projectId === null;
  const edit = (patch: { removed?: boolean; projectId?: string }) => act(backend => backend.editMaterial(material.id, { version: material.version, patch }));
  async function remove() {
    if (!(await edit({ removed: true }))) return;
    setToast({ text: `去掉了“${material.title}”。${startLabel(state)}以后，靠它得出的结论会撤掉。` });
  }
  const see = <Button look="quiet" onClick={() => open({ kind: "source", materialId: material.id, quote: null })}>看原文</Button>;
  return (
    <Line
      material={material}
      tag={unsorted && <Tag tone="soon">还没分到项目</Tag>}
      note={failed && <p className="mt-1"><Tag tone="soon">没读成</Tag> {failed.reason}</p>}
      buttons={material.removed ? <>{see}<Button look="quiet" onClick={() => edit({ removed: false })}>恢复</Button></> : (
        <>
          {see}
          {unsorted && <Button look="quiet" onClick={() => edit({ projectId: state.projectId })}>放进这个项目</Button>}
          <Button look="quiet" onClick={() => open({ kind: "material", id: material.id })}>改</Button>
          <Button look="faint" onClick={remove}>去掉</Button>
        </>
      )}
    />
  );
}

/** 别的项目的材料，里面有话说的是这个项目。这里只能看，要改就换到那个项目去 */
function Elsewhere({ material }: { material: Material }) {
  const { state, open } = useApp();
  const line = state.facts.flatMap(fact => fact.quotes).find(quote => quote.materialId === material.id)?.text ?? null;
  return (
    <Line
      material={material}
      note={<p className="text-soft">“{projectName(state, material.projectId)}”那边的，里面有一句是这个项目的{line ? `：「${line}」` : "。"}</p>}
      buttons={<Button look="quiet" onClick={() => open({ kind: "source", materialId: material.id, quote: line })}>看原文</Button>}
    />
  );
}
