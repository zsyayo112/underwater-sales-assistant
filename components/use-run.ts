"use client";
// 整理：开始、停下、接着做，再每秒问一次做到哪了。没排上时写明原因，情况变了就收起来。
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { PageState } from "@/src/shared/api";
import type { RunView } from "@/src/shared/types";
import { type Backend, messageOf, RequestError } from "./api";
import { jumpTo } from "./ui";
import type { Toast } from "./use-assistant";
import { groupOf, isWorking, onlyForward } from "./words";

interface Page {
  ready: Promise<Backend>;
  state: PageState | null;
  setState: Dispatch<SetStateAction<PageState | null>>;
  /** 页面上现在显示的。整理完要拿它和新的比 */
  shown: RefObject<PageState | null>;
  load(): Promise<PageState>;
  setToast(toast: Toast): void;
}

/** 点了整理却没排上。canRetry 是 false，说明马上再点还是一样，例如次数用完了、一份材料也没有 */
export interface RunProblem {
  text: string;
  canRetry: boolean;
}

/** 按钮刚换了字，这么久以内再点不算：手快点了两下"重新整理"，第二下正好落在换上来的"停下"上 */
const DOUBLE_TAP = 800;
/** 再点也没用的那种，写这么久就收起来，把原来的按钮还给她。里面写的"还有几分钟"过一会儿也不准了 */
const PROBLEM_STAYS = 60_000;

const codeOf = (error: unknown) => (error instanceof RequestError ? error.code : null);

function doneToast(old: PageState | null, now: PageState): Toast {
  if (!old?.lastRunAt) {
    const count = now.todos.filter(todo => groupOf(todo) === "要做").length;
    return { text: count ? `有 ${count} 件事要做` : "没有要做的事" };
  }
  if (now.changes.length) return { text: `变了 ${now.changes.length} 处`, button: { label: "去看", press: () => jumpTo("changes"), onPage: true } };
  // 拿不准的说法不算"变了"，但要说一声，不然像是新材料白加了
  const known = new Set(old.facts.map(fact => fact.id));
  const unsure = now.facts.filter(fact => fact.status === "待确认" && !known.has(fact.id)).length;
  if (unsure) return { text: `有 ${unsure} 件要确认`, button: { label: "去看", press: () => jumpTo("facts"), onPage: true } };
  return { text: "整理好了，没有变化" };
}

/** 能不能排上，看的就是这几样。变了，上次的原因就不一定还对 */
const basisOf = ({ projectId, lastRunAt, isStale, materials }: PageState) =>
  JSON.stringify([projectId, lastRunAt, isStale, materials.map(({ id, version, removed }) => [id, version, removed])]);

export function useRun({ ready, state, setState, shown, load, setToast }: Page) {
  const [runProblem, setRunProblem] = useState<RunProblem | null>(null);
  const basis = state && basisOf(state);
  useEffect(() => setRunProblem(null), [basis]);
  useEffect(() => {
    if (!runProblem || runProblem.canRetry) return;
    const timer = setTimeout(() => setRunProblem(null), PROBLEM_STAYS);
    return () => clearTimeout(timer);
  }, [runProblem]);

  /** 按钮上一次换字是什么时候 */
  const changedAt = useRef(0);
  const setRun = useCallback((run: RunView) => setState(old => old && { ...old, run: onlyForward(old.run, run) }), [setState]);
  const run = state?.run ?? null;
  const watching = run && isWorking(run) ? run.id : null;

  // 整理的时候每秒问一次进度。断网了就接着问，连上以后自然接上
  useEffect(() => {
    if (!watching) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    async function look(id: string) {
      try {
        const next = await (await ready).getRun(id);
        if (gone) return;
        if (isWorking(next)) setRun(next);
        else {
          const old = shown.current;
          const now = await load();
          if (next.state === "完成") setToast(doneToast(old, now));
        }
      } catch { /* 下一秒再问 */ }
      if (!gone) timer = setTimeout(look, 1000, id);
    }
    timer = setTimeout(look, 1000, watching);
    return () => { gone = true; clearTimeout(timer); };
  }, [watching, ready, load, setRun, shown, setToast]);

  const start = useCallback(async () => {
    setRunProblem(null);
    try {
      // 整理的是页面上看到的这个项目。换项目换到一半时，记着的已经是下一个了
      setRun((await (await ready).startRun(shown.current!.projectId)).run);
      changedAt.current = Date.now();
    } catch (error) {
      setRunProblem({ text: messageOf(error), canRetry: !["too_many", "bad_input"].includes(codeOf(error) ?? "") });
    }
  }, [ready, setRun, shown]);

  const actOnRun = useCallback(async (action: "stop" | "resume") => {
    if (!run || Date.now() - changedAt.current < DOUBLE_TAP) return;
    try {
      setRun(await (await ready).actOnRun(run.id, action));
      changedAt.current = Date.now();
    } catch (error) {
      if (codeOf(error) === "too_many") setRunProblem({ text: messageOf(error), canRetry: false });
      else setToast({ text: messageOf(error) });
    }
  }, [run, ready, setRun, setToast]);

  return { runProblem, start, actOnRun };
}
