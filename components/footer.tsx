"use client";
// 页面最下面：清掉这个项目里自己加的、改的，恢复示例
import { useState } from "react";
import { useApp } from "./app-context";
import { Button } from "./ui";

export function Footer() {
  const { state, act, close, pickDraft, setToast } = useApp();
  const [asking, setAsking] = useState(false);
  async function reset() {
    if ((await act(async backend => { await backend.reset(); return true; })) === null) return;
    setAsking(false);
    close();
    pickDraft("");
    setToast({ text: "恢复好了" });
    window.scrollTo({ top: 0 });
  }
  // 他自己建的项目里没有示例可恢复。示例项目都带着题目给的材料，去掉了也还查得到
  if (!state.materials.some(material => material.projectId === state.projectId && material.origin === "given")) return null;
  return (
    <footer className="mt-16 border-t border-line pt-2">
      {asking ? (
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
          <p>你在这里加的、改的都会清掉，不能恢复。</p>
          <Button onClick={reset}>清掉</Button>
          <Button look="quiet" onClick={() => setAsking(false)}>取消</Button>
        </div>
      ) : <Button look="faint" onClick={() => setAsking(true)}>恢复示例</Button>}
    </footer>
  );
}
