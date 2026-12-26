"use client";
// 页面最下面：示例项目能恢复原样，自己建的项目能删掉
import { useState } from "react";
import { useApp } from "./app-context";
import { dropHalfDone } from "./half-done";
import { Button } from "./ui";

export function Footer() {
  const { state, act, close, pickDraft, setToast, removeProject } = useApp();
  const [asking, setAsking] = useState(false);
  // 示例项目都带着题目给的材料，去掉了也还查得到。没有的就是自己建的
  const isSample = state.materials.some(material => material.projectId === state.projectId && material.origin === "given");
  const words = isSample
    ? { button: "恢复示例", warning: "你在这里加的、改的都会清掉，不能恢复。", sure: "清掉", done: "恢复好了" }
    : { button: "删掉这个项目", warning: "里面的材料和整理好的都会删掉，不能恢复。", sure: "删掉", done: "删掉了" };
  async function clear() {
    if (!(isSample ? await act(async backend => { await backend.reset(); return true; }) : await removeProject())) return;
    dropHalfDone(state.projectId);
    setAsking(false);
    close();
    pickDraft("");
    setToast({ text: words.done });
    window.scrollTo({ top: 0 });
  }
  return (
    <footer className="mt-16 border-t border-line pt-2">
      {asking ? (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <p className="text-sm text-ink max-lg:basis-full">{words.warning}</p>
          <Button onClick={clear}>{words.sure}</Button>
          <Button look="quiet" onClick={() => setAsking(false)}>取消</Button>
        </div>
      ) : <Button look="faint" onClick={() => setAsking(true)}>{words.button}</Button>}
    </footer>
  );
}
