"use client";
// 提问：发出去、盯着进度、停下。正在答的那句以后端为准，所以刷新、换项目、断网再连上都接得着。
import { type Dispatch, type RefObject, type SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import type { AskView, PageState } from "@/src/shared/api";
import { type Backend, isOffline, messageOf, RequestError } from "./api";

interface Page {
  ready: Promise<Backend>;
  state: PageState | null;
  setState: Dispatch<SetStateAction<PageState | null>>;
  load(): Promise<PageState>;
  /** 取一遍整页，取不到就过一会儿再取，不用等 */
  refresh(): Promise<PageState | null>;
  /** 现在开着哪个项目 */
  project: RefObject<string | null>;
}

const EVERY = 1000;
/** 刚发出去这么久以内点的"停下"不算：手快连点两下"问"，第二下正好落在换上来的"停下"上 */
const DOUBLE_TAP = 800;
const PROBLEM = "没答成，出了点问题。";

const pause = () => new Promise(done => setTimeout(done, EVERY));
const codeOf = (error: unknown) => (error instanceof RequestError ? error.code : null);
const lastTurn = (state: PageState) => state.chat.at(-1)?.id ?? "";
/** 这句话在聊天里最近的一次。前后不一样，就是刚才那句已经答完、存下了 */
const asked = (state: PageState | null, { question }: AskView) => state?.chat.findLast(turn => turn.role === "林可" && turn.text === question)?.id;
/** 聊天里最新的是什么。和她上次看到的不一样，就是有新的 */
const newest = (state: PageState, asking: AskView | null) => (asking?.state === "没答成" ? asking.id : lastTurn(state));

export function useAsking({ ready, state, setState, load, refresh, project }: Page) {
  /** 还没发出去的字。每个项目各留各的，免得问错项目 */
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  /** 后端还不知道的那一句：正在发，或者没能登记上 */
  const [mine, setMine] = useState<Record<string, AskView | undefined>>({});
  const [offline, setOffline] = useState(false);
  /** 每个项目的聊天她看到哪了 */
  const [seen, setSeen] = useState<Record<string, string>>({});
  /** 每个项目正在往外发的是哪一句。停下了、换了一句，原来的就不再发 */
  const sending = useRef(new Map<string, string>());
  const startedAt = useRef(0);
  /** 正在告诉后端停下。没说完就问下一句，后端会说上一句还没答完 */
  const stopping = useRef<Promise<unknown>>(Promise.resolve());

  const projectId = state?.projectId ?? "";
  const asking = mine[projectId] ?? state?.asking ?? null;
  const show = useCallback((id: string, view: AskView | undefined) => setMine(old => ({ ...old, [id]: view })), []);
  const write = useCallback((id: string, text: string) => setDrafts(old => ({ ...old, [id]: text })), []);
  /** 把字还给她，不用重打。她已经写了别的，就留新写的 */
  const giveBack = useCallback((view: AskView) => setDrafts(old => (old[view.projectId]?.trim() ? old : { ...old, [view.projectId]: view.question })), []);

  const ask = useCallback(async (question: string) => {
    const at = project.current!;
    const view: AskView = { id: crypto.randomUUID(), projectId: at, question, state: "在答", looked: [], fixing: false, error: null, canRetry: false };
    startedAt.current = Date.now();
    sending.current.set(at, view.id);
    show(at, view);
    write(at, "");
    const backend = await ready;
    await stopping.current;
    const isStill = () => sending.current.get(at) === view.id;
    let registered = false;
    while (isStill()) {
      try {
        if (!registered) await backend.ask({ id: view.id, projectId: at, question });
        registered = true;
        // 发到一半点了停下：后端刚登记上，要再告诉它一次
        if (!isStill()) return void backend.stopAsk(at, view.id).catch(() => {});
        // 取回来以后就以后端的为准。已经换到别的项目了就不用取，换回来时会取
        if (project.current === at) await load();
        setOffline(false);
        break;
      } catch (error) {
        // 断网时一直试到发出去为止。编号没变，后端收到过也不会重答
        if (registered || isOffline(error)) {
          setOffline(isOffline(error));
          await pause();
          continue;
        }
        const isTooMany = codeOf(error) === "too_many";
        const there = project.current === at ? (await load().catch(() => null))?.asking : null;
        if (!isStill()) return;
        // 其实已经登记上了，或者别的窗口里问的那句还没答完：显示后端的
        const useTheirs = there && (there.id === view.id || there.state === "在答");
        show(at, useTheirs ? undefined : { ...view, state: "没答成", error: messageOf(error), canRetry: !isTooMany });
        if (isTooMany) giveBack(view);
        sending.current.delete(at);
        return;
      }
    }
    if (!isStill()) return;
    sending.current.delete(at);
    show(at, undefined);
  }, [ready, load, project, show, write, giveBack]);

  // 后端在答的时候，每秒问一次做到哪了
  const watched = state?.asking?.state === "在答" ? state.asking : null;
  const current = useRef({ watched, state });
  useEffect(() => { current.current = { watched, state }; });
  const watching = watched?.id;
  useEffect(() => {
    if (!watching) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    async function look(id: string) {
      const { watched: view, state: before } = current.current;
      if (gone || !view) return;
      try {
        const next = await (await ready).getAsk(view.projectId, id);
        if (gone) return;
        setOffline(false);
        if (next.state === "在答") setState(old => (old?.asking?.id === id && JSON.stringify(old.asking) !== JSON.stringify(next) ? { ...old, asking: next } : old));
        else {
          await load();
          if (next.state === "没答成" && !next.canRetry) giveBack(next);
        }
      } catch (error) {
        if (gone) return;
        setOffline(isOffline(error));
        if (codeOf(error) === "not_found") {
          // 服务重启过，它不记得这一句了。也可能是答完才重启的，那就在聊天里
          const now = await load().catch(() => null);
          if (now && !now.asking && asked(now, view) === asked(before, view)) show(view.projectId, { ...view, state: "没答成", error: PROBLEM, canRetry: true });
        }
      }
      if (!gone) timer = setTimeout(look, EVERY, id);
    }
    timer = setTimeout(look, EVERY, watching);
    return () => { gone = true; clearTimeout(timer); };
  }, [watching, ready, load, setState, show, giveBack]);

  /** 停下正在答的。页面马上回到没问之前，字放回框里 */
  const stop = useCallback(async () => {
    if (asking?.state !== "在答" || Date.now() - startedAt.current < DOUBLE_TAP) return;
    sending.current.delete(asking.projectId);
    show(asking.projectId, undefined);
    setState(old => (old?.asking?.id === asking.id ? { ...old, asking: null } : old));
    setOffline(false);
    giveBack(asking);
    const { state: before } = current.current;
    stopping.current = ready.then(backend => backend.stopAsk(asking.projectId, asking.id)).catch(() => {});
    await stopping.current;
    const now = await refresh();
    // 点停的时候刚好答完了：回答已经在聊天里，框里就不用再留一份
    if (now?.projectId === asking.projectId && asked(now, asking) !== asked(before, asking)) setDrafts(old => (old[asking.projectId] === asking.question ? { ...old, [asking.projectId]: "" } : old));
  }, [asking, ready, refresh, setState, show, giveBack]);

  const latest = state ? newest(state, asking) : "";
  // 刚打开时，以前聊的都算看过了
  useEffect(() => { if (state) setSeen(old => (state.projectId in old ? old : { ...old, [state.projectId]: lastTurn(state) })); }, [state]);
  const markSeen = useCallback(() => setSeen(old => (old[projectId] === latest ? old : { ...old, [projectId]: latest })), [projectId, latest]);

  return {
    question: drafts[projectId] ?? "",
    setQuestion: useCallback((text: string) => write(projectId, text), [write, projectId]),
    asking, offline, ask, stop, markSeen,
    /** 聊天里有她还没看到的 */
    hasNews: latest !== "" && seen[projectId] !== undefined && seen[projectId] !== latest,
  };
}
