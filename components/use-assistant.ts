"use client";
// 页面的数据和动作：取数据、改东西、换项目。整理在 use-run.ts，提问在 use-asking.ts。页面各部分通过 app-context.ts 里的 useApp() 用它。
import { useCallback, useEffect, useRef, useState } from "react";
import type { PageState } from "@/src/shared/api";
import { type Backend, isOffline, messageOf, realBackend, RequestError } from "./api";
import { addingOnce } from "./once";
import { keep, recall } from "./saved";
import { useAsking } from "./use-asking";
import { useNow } from "./use-now";
import { useRun } from "./use-run";

export interface Toast {
  text: string;
  button?: {
    label: string;
    press(): unknown;
    /** 点了以后要看的在页面上。手机上面板盖着页面，得先让开 */
    onPage?: boolean;
  };
}

const openBackend = async (demo: boolean, scenario: string | null, projectNow: () => string | null): Promise<Backend> =>
  addingOnce(demo ? (await import("./demo")).createDemo(scenario) : realBackend, projectNow);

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

const TOAST_STAYS = 7000;

export function useAssistant(demo: boolean, scenario: string | null, firstProject: string | null) {
  const project = useRef(firstProject);
  const [ready] = useState(() => openBackend(demo, scenario, () => project.current));
  const [state, setState] = useState<PageState | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [toast, setToast] = useState<Toast | null>(null);
  // 计时放在这里：提示条会跟着面板搬进搬出，放在它自己身上，每搬一次就从头算
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(null), TOAST_STAYS);
    return () => clearTimeout(timer);
  }, [toast]);
  const latest = useRef(0);
  /** 页面上现在显示的 */
  const shown = useRef<PageState | null>(null);
  useEffect(() => { shown.current = state; }, [state]);

  const load = useCallback(async (): Promise<PageState> => {
    const mine = ++latest.current;
    if (!demo) project.current ??= recall("project");
    const next = await loadProject(await ready, project.current);
    // 连着点了几个项目时只认最后一次，免得先发的后到，盖掉新的
    if (mine === latest.current) {
      // 取到了才改网址和记住的项目。先改的话，断网时页面还是原来那个，存东西却存到新的里去了
      const before = shown.current?.projectId ?? project.current;
      if (before && before !== next.projectId) showInAddress(next.projectId);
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

  /** 页面上的已经旧了，还没取到新的。取不到就隔两秒再取 */
  const [isBehind, setBehind] = useState(false);
  useEffect(() => {
    if (!isBehind) return;
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    const again = async () => {
      if (await load().catch(() => null)) setBehind(false);
      else if (!gone) timer = setTimeout(again, 2000);
    };
    timer = setTimeout(again, 2000);
    return () => { gone = true; clearTimeout(timer); };
  }, [isBehind, load]);
  const refresh = useCallback(() => load().catch(() => { setBehind(true); return null; }), [load]);

  /**
   * 做一件事，再把整页数据取一遍，保证看到的和存下的一样。没成功返回 null，并告诉她原因：默认用提示条，给了 tell 就交给它。
   * 事情做成了、只是整页没取到，不能说没成功，不然她会再做一遍。过一会儿再取就行。
   */
  const act = useCallback(async <T,>(work: (backend: Backend) => Promise<T>, tell?: (problem: string) => void): Promise<T | null> => {
    try {
      const result = await work(await ready);
      await refresh();
      return result;
    } catch (error) {
      (tell ?? (text => setToast({ text })))(messageOf(error));
      // 别处已经改过或者已经没了，把最新的取回来，再点一次就能成。断网时说不准做成了没有，也要看一眼
      if (isOffline(error) || (error instanceof RequestError && ["conflict", "not_found"].includes(error.code))) await refresh();
      return null;
    }
  }, [ready, refresh]);

  const chat = useAsking({ ready, state, setState, load, refresh, project });
  const run = useRun({ ready, state, setState, shown, load, setToast });

  /** 换到另一个项目。没取到就还留在原来那个，返回 false */
  const switchProject = useCallback(async (id: string): Promise<boolean> => {
    project.current = id;
    try {
      await load();
    } catch (error) {
      // 这时又点了别的项目，就听后点的
      if (project.current === id) project.current = shown.current?.projectId ?? null;
      setToast({ text: messageOf(error) });
      return false;
    }
    setToast(null); // "去掉了，恢复"说的是上一个项目里的事
    window.scrollTo({ top: 0 });
    return true;
  }, [load]);

  /** 建一个空项目，建好就切过去。没建成、没切过去都返回 false */
  const addProject = useCallback(async (name: string): Promise<boolean> => {
    const added = await act(backend => backend.addProject({ name, code: null }));
    return added !== null && switchProject(added.id);
  }, [act, switchProject]);

  /** 删掉现在开着的这个，换到后端说的下一个。先记下再取数据，不然取的是已经删掉的 */
  const removeProject = useCallback(async (): Promise<boolean> => {
    const next = await act(async backend => {
      const left = await backend.removeProject(shown.current!.projectId);
      project.current = left.id;
      return left;
    });
    return next !== null;
  }, [act]);

  return { state, setState, now: useNow(state), loadError, retry, act, ...chat, ...run, toast, setToast, switchProject, addProject, removeProject };
}
