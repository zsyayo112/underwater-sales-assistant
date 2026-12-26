"use client";
// 材料：点标题看原文，原文那里能改。最后一行是公司和产品说明，去掉的收成一行
import { type ReactNode, useState } from "react";
import type { Material } from "@/src/shared/types";
import { useApp } from "./app-context";
import { hasWords } from "./find";
import { useNextButton } from "./run-strip";
import { PRODUCT_ID } from "./shared-names";
import { formatTime, toMs } from "./time";
import { Button, Cross, Folded, Search, Section, Tag } from "./ui";
import { failedAlone, isFromElsewhere, isWorking, projectName } from "./words";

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
  const found = used.filter(material => hasWords(`${material.title}${material.by ?? ""}${material.text}`, word));
  return (
    <Section
      id="materials" title="材料"
      aside={(
        <div className="flex gap-2">
          <Button onClick={() => open({ kind: "material", id: null })}>加材料</Button>
          {/* 手机上最下面已经有这时候最该点的，这里就不放两个一样的 */}
          {!isWorking(state.run) && state.lastRunAt && <Button look={again.look} className={next ? "max-lg:hidden" : ""} onClick={again.press}>{again.label}</Button>}
        </div>
      )}
    >
      {used.length > SEARCH_FROM && <div className="mb-3"><Search name="在材料里搜" value={word} onChange={setWord} /></div>}
      <ul>
        {found.slice(0, all ? undefined : FIRST).map(material => <Mine key={material.id} material={material} />)}
        {elsewhere.map(material => <Elsewhere key={material.id} material={material} />)}
        <Row title="公司和产品说明" onOpen={() => open({ kind: "source", materialId: PRODUCT_ID, quote: null })} />
      </ul>
      {!all && found.length > FIRST && <Button look="quiet" onClick={() => setAll(true)}>再看 {found.length - FIRST} 份</Button>}
      {removed.length > 0 && <Folded label={`去掉 ${removed.length}`}><ul>{removed.map(material => <Mine key={material.id} material={material} />)}</ul></Folded>}
    </Section>
  );
}

interface RowProps {
  time?: string | null;
  title: ReactNode;
  onOpen(): void;
  /** 标题下面要说明的：没读成、还没分到项目 */
  note?: ReactNode;
  button?: ReactNode;
}

/** 一份材料占一行：时间、标题、按钮。点标题看原文 */
function Row({ time, title, onOpen, note, button }: RowProps) {
  return (
    <li className="flex items-start gap-x-3 border-t border-line">
      <div className="min-w-0 flex-1">
        <button type="button" className="group grid min-h-11 w-full grid-cols-[7.75rem_minmax(0,1fr)] items-baseline gap-x-3 py-2.5 text-left lg:grid-cols-[8.5rem_minmax(0,1fr)] lg:gap-x-4" onClick={onOpen}>
          <span className="text-sm text-soft tabular-nums">{time && formatTime(time)}</span>
          <span className="text-base text-ink transition-colors group-hover:text-main">{title}</span>
        </button>
        {note && <div className="pb-2.5 pl-34 text-sm text-soft lg:pl-38">{note}</div>}
      </div>
      {button}
    </li>
  );
}

function Mine({ material }: { material: Material }) {
  const { state, act, open, setToast } = useApp();
  const failed = !material.removed && state.run?.failed.find(one => one.materialId === material.id);
  const isUnsorted = !material.removed && material.projectId === null;
  const edit = (patch: { removed?: boolean; projectId?: string }, version = material.version) => act(backend => backend.editMaterial(material.id, { version, patch }));
  async function remove() {
    const saved = await edit({ removed: true });
    if (saved) setToast({ text: "去掉了", button: { label: "恢复", press: () => edit({ removed: false }, saved.version) } });
  }
  return (
    <Row
      time={material.time} title={material.removed ? <s className="text-soft">{material.title}</s> : material.title}
      onOpen={() => open({ kind: "source", materialId: material.id, quote: null })}
      button={material.removed ? <Button look="quiet" className="lg:mt-1" onClick={() => edit({ removed: false })}>恢复</Button> : <Cross name={`去掉：${material.title}`} className="-mr-3 lg:mt-1" onClick={remove} />}
      note={(isUnsorted || failed) && (
        <>
          {isUnsorted && <p className="flex flex-wrap items-center gap-x-4"><Tag tone="soon">还没分到项目</Tag><Button look="quiet" onClick={() => edit({ projectId: state.projectId })}>放进这个项目</Button></p>}
          {failed && <p><Tag tone="soon">没读成</Tag> {failed !== failedAlone(state) && failed.reason}</p>}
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
    <Row
      time={material.time} title={<>{material.title}<span className="mt-0.5 block text-sm text-soft lg:text-xs">{projectName(state, material.projectId)}</span></>}
      onOpen={() => open({ kind: "source", materialId: material.id, quote: line })}
    />
  );
}
