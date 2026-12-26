"use client";
// 聊天滚到哪：来了新的一句时，她在最下面才跟着走，她在上面翻就不动她；去看原话再回来，还在原来的地方。
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";

/** 去看原话之前滚到了哪、那时候最新的是哪一句。每个项目各记各的，回来用掉就忘 */
const places = new Map<string, { top: number; latest: string }>();
/** 离最下面这么近，就算在最下面 */
const NEAR = 60;

/** latest 变了就是有了新的一句：自己刚问出去的，或者刚答好的。asked 是正在答的那句的编号 */
export function useChatScroll(projectId: string, latest: string, asked: string | null) {
  const box = useRef<HTMLDivElement>(null);
  const isAtEnd = useRef(true);
  const [isBelow, setBelow] = useState(false);

  /** 最后一问一答放得下，就滚到最下面；放不下，让那句问题停在最上面，从头读 */
  const showLast = useCallback(() => {
    const { current } = box;
    if (!current) return;
    const question = [...current.querySelectorAll<HTMLElement>("[data-question]")].at(-1);
    const top = question ? question.getBoundingClientRect().top - current.getBoundingClientRect().top + current.scrollTop : Number.POSITIVE_INFINITY;
    current.scrollTo({ top: Math.min(top, current.scrollHeight - current.clientHeight), behavior: "instant" });
    isAtEnd.current = true;
    setBelow(false);
  }, []);

  /** 看一眼现在是不是在最下面 */
  const measure = useCallback(() => {
    const { scrollTop, scrollHeight, clientHeight } = box.current!;
    isAtEnd.current = scrollHeight - scrollTop - clientHeight < NEAR;
    if (isAtEnd.current) setBelow(false);
  }, []);

  const old = useRef<{ latest: string; asked: string | null } | null>(null);
  useLayoutEffect(() => {
    const before = old.current;
    old.current = { latest, asked };
    const place = places.get(projectId);
    if (!before && place !== undefined) {
      places.delete(projectId);
      box.current!.scrollTo({ top: place.top, behavior: "instant" });
      measure();
      if (place.latest !== latest) setBelow(true);
      return;
    }
    const isMine = asked !== null && asked !== before?.asked;
    if (!before || isMine || isAtEnd.current) showLast();
    else if (latest !== before.latest) setBelow(true);
  }, [projectId, latest, asked, showLast, measure]);

  // 键盘弹出来、输入框变高，聊天就变矮。原来在最下面的，还停在最下面
  useEffect(() => {
    const { current } = box;
    if (!current) return;
    const watcher = new ResizeObserver(() => { if (isAtEnd.current) showLast(); });
    watcher.observe(current);
    return () => watcher.disconnect();
  }, [showLast]);

  const remember = useCallback(() => void places.set(projectId, { top: box.current!.scrollTop, latest }), [projectId, latest]);

  return { box, onScroll: measure, remember, isBelow, showLast };
}
