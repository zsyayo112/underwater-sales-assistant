"use client";
// 页面的数据和动作：取数据、改东西、盯着整理的进度。页面各部分通过 app-context.ts 里的 useApp() 用它。
import { useCallback, useEffect, useRef, useState } from "react";
import type { PageState } from "@/src/shared/api";
import type { RunView } from "@/src/shared/types";
import { type Backend, messageOf, realBackend, RequestError } from "./api";
import { keep, recall } from "./saved";
import { toMs } from "./time";
import { jumpTo } from "./ui";
import { groupOf, isWorking, onlyForward } from "./words";

export interface Toast {
  text: string;
  button?: {
    label: string;
    press(): unknown;
    /** 点了以后要看的在页面上。手机上面板盖着页面，得先让开 */
    onPage?: boolean;
  };
}

const openBackend = async (demo: boolean, scenario: string | null): Promise<Backend> =>
  demo ? (await import("./demo")).createDemo(scenario) : realBackend;

/** 没拨过时间时，页面开着也要往前走，不然"还有 1 小时"会一直不变 */
function useNow(state: PageState | null): number {
  const [passed, setPassed] = useState(0);
  const base = state?.now;
  const isSet = state?.nowIsSet;
  useEffect(() => {
    setPassed(0);
    if (!base || isSet) return;
    const start = Date.now();
    const timer = setInterval(() => setPassed(Date.now() - start), 30_000);
    return () => clearInterval(timer);
  }, [base, isSet]);
  return base ? toMs(base) + (isSet ? 0 : passed) : 0;
}

/** 刷新以后还在同一个项目。除了记在浏览器里，也写进网址，发给别人能直接打开 */
function showInAddress(id: string) {
  const url = new URL(window.location.href);
  url.searchParams.set("project", id);
  window.history.replaceState(null, "", url.pathname + url.search);
}

/** 网址里记的项目可能已经清掉了，这时候打开第一个，不要停在报错上 */
async function loadProject(backend: Backend, id: string | null): Promise<PageState> {
  try {
    return await backend.load(id);
  } catch (error) {
    if (id && error instanceof RequestError && error.code === "not_found") return backend.load(null);
    throw error;
  }
}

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

const TOAST_STAYS = 7000;

export function useAssistant(demo: boolean, scenario: string | null, firstProject: string | null) {
  const [ready] = useState(() => openBackend(demo, scenario));
  const [state, setState] = useState<PageState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  // 计时放在这里：提示条会跟着面板搬进搬出，放在它自己身上，每搬一次就从头算
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_STAYS);
    return () => clearTimeout(timer);
  }, [toast]);
  /** 点了"重新整理"却没排上的原因 */
  const [runProblem, setRunProblem] = useState<string | null>(null);
  const project = useRef(firstProject);
  const latest = useRef(0);
  /** 页面上现在显示的。整理完要拿它和新的比 */
  const shown = useRef<PageState | null>(null);
  useEffect(() => { shown.current = state; }, [state]);

  const load = useCallback(async (): Promise<PageState> => {
    const mine = ++latest.current;
    if (!demo) project.current ??= recall("project");
    const next = await loadProject(await ready, project.current);
    // 连着点了几个项目时只认最后一次，免得先发的后到，盖掉新的
    if (mine === latest.current) {
      if (project.current && project.current !== next.projectId) showInAddress(next.projectId);
      project.current = next.projectId;
      if (!demo) keep("project", next.projectId);
      setState(next);
      setLoadError(null);
    }
    return next;
  }, [ready, demo]);

  const retry = useCallback(async () => {
    await load().catch(error => setLoadError(messageOf(error)));
  }, [load]);
  useEffect(() => { void retry(); }, [retry]);

  /** 做一件事，再把整页数据取一遍，保证看到的和存下的一样。没成功就告诉她原因，返回 null */
  const act = useCallback(async <T,>(work: (backend: Backend) => Promise<T>): Promise<T | null> => {
    try {
      const result = await work(await ready);
      await load();
      return result;
    } catch (error) {
      setToast({ text: messageOf(error) });
      // 别处已经改过或者已经没了，把最新的取回来，再点一次就能成
      if (error instanceof RequestError && ["conflict", "not_found"].includes(error.code)) await load().catch(() => {});
      return null;
    }
  }, [ready, load]);

  /** 问助手的框里还没发出去的字。右下角的框和面板里的框是同一句，在哪个框里都能接着写 */
  const [question, setQuestion] = useState("");
  /** 已经问出去、还没等到回答的那句 */
  const [asking, setAsking] = useState<string | null>(null);
  const ask = useCallback(async (text: string) => {
    setAsking(text);
    const answer = await act(backend => backend.ask({ id: crypto.randomUUID(), projectId: project.current!, question: text }));
    setAsking(null);
    // 没问成就把字还给她，不用重打。等的时候她又写了别的，就留新写的
    if (!answer) setQuestion(old => old || text);
  }, [act]);

  // ---------- 整理 ----------

  const setRun = useCallback((run: RunView) => setState(old => old && { ...old, run: onlyForward(old.run, run) }), []);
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
  }, [watching, ready, load, setRun]);

  const start = useCallback(async () => {
    setRunProblem(null);
    try {
      setRun((await (await ready).startRun(project.current!)).run);
    } catch (error) {
      setRunProblem(messageOf(error));
    }
  }, [ready, setRun]);

  const actOnRun = useCallback(async (action: "stop" | "resume") => {
    if (!run) return;
    try {
      setRun(await (await ready).actOnRun(run.id, action));
    } catch (error) {
      if (error instanceof RequestError && error.code === "too_many") setRunProblem(error.message);
      else setToast({ text: messageOf(error) });
    }
  }, [run, ready, setRun]);

  const switchProject = useCallback(async (id: string) => {
    project.current = id;
    if (!demo) keep("project", id);
    setRunProblem(null);
    setToast(null); // "去掉了，恢复"说的是上一个项目里的事
    showInAddress(id);
    window.scrollTo({ top: 0 });
    await load().catch(error => setToast({ text: messageOf(error) }));
  }, [load, demo]);

  /** 建一个空项目，建好就切过去。没建成返回 false */
  const addProject = useCallback(async (name: string): Promise<boolean> => {
    const added = await act(backend => backend.addProject({ name, code: null }));
    if (added) await switchProject(added.id);
    return added !== null;
  }, [act, switchProject]);

  return { state, setState, now: useNow(state), loadError, retry, act, question, setQuestion, asking, ask, toast, setToast, runProblem, start, actOnRun, switchProject, addProject };
}
