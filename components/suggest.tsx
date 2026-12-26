"use client";
// 聊天里说到新情况，助手提议记成材料。点了才存，结果就写在原地
import { useEffect, useRef, useState } from "react";
import type { ChatTurn } from "@/src/shared/types";
import { useApp } from "./app-context";
import { titleFrom } from "./ask-words";
import { useNextButton } from "./run-strip";
import { toMs } from "./time";
import { Button, useWide } from "./ui";
import { isWorking } from "./words";

export function Suggest({ turn, text }: { turn: ChatTurn; text: string }) {
  const { state, act } = useApp();
  // 刷新以后也认得出来：同样的话已经在材料里，就不再问一遍
  const same = state.materials.filter(material => material.origin === "user" && material.text === text);
  const kept = same.find(material => !material.removed);
  const [isHidden, setHidden] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const justKept = useRef(false);

  function keep() {
    setProblem(null);
    justKept.current = true;
    // 时间用说这句话的时候。过了几天才点，写成今天就不对了
    const input = { projectId: turn.projectId, kind: "note" as const, title: titleFrom(text), time: turn.at, by: "林可", text };
    return act(backend => backend.addMaterial(input), setProblem);
  }
  function drop() {
    setProblem(null);
    setHidden(true);
    return act(backend => backend.dropSuggestion(turn.projectId, turn.id), why => { setHidden(false); setProblem(why); });
  }

  if (kept) return <Kept isNew={state.isStale && toMs(kept.addedAt) >= toMs(state.lastRunAt ?? kept.addedAt)} takesFocus={justKept} />;
  // 记过又去掉的，是她不要了
  if (isHidden || same.length) return null;
  return (
    <div className="mt-3 rounded-lg border border-main-line bg-main-soft px-4 py-3 text-sm text-ink">
      <p>“{text}”</p>
      {problem && <p role="status" className="mt-1 text-late">{problem}</p>}
      <div className="mt-2.5 flex gap-2.5"><Button look="main" onClick={keep}>记成材料</Button><Button onClick={drop}>不用记</Button></div>
    </div>
  );
}

/** 记好了。还没照它整理过的，接着放"重新整理" */
function Kept({ isNew, takesFocus }: { isNew: boolean; takesFocus: { current: boolean } }) {
  const { state, close } = useApp();
  const next = useNextButton();
  const wide = useWide();
  const box = useRef<HTMLParagraphElement>(null);
  // 刚才点的按钮没了，光标要有地方去
  useEffect(() => {
    if (takesFocus.current) (box.current!.querySelector("button") ?? box.current!).focus({ preventScroll: true });
    takesFocus.current = false;
  }, [takesFocus]);
  // 进度在页面最上面。手机上面板盖着页面，得先让开
  const press = () => { if (!wide) close(); return next!.press(); };
  return (
    <p ref={box} tabIndex={-1} className="mt-1 flex min-h-11 items-center gap-x-4 text-sm text-soft outline-none">
      <span role="status">记好了</span>
      {isNew && next && !isWorking(state.run) && <Button look="quiet" onClick={press}>{next.label}</Button>}
    </p>
  );
}
