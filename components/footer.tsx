"use client";
// 页面最下面：说明材料是虚构的，和回到示例
import { useState } from "react";
import { useApp } from "./app-context";
import { Button } from "./ui";

export function Footer() {
  const { act, close, pickDraft, setToast } = useApp();
  const [asking, setAsking] = useState(false);
  async function reset() {
    if ((await act(async backend => { await backend.reset(); return true; })) === null) return;
    setAsking(false);
    close();
    pickDraft("");
    setToast({ text: "回到示例了。" });
    window.scrollTo({ top: 0 });
  }
  return (
    <footer className="mt-16 border-t border-line pt-4 text-sm text-soft">
      <p>示例材料里的机构、人物和项目都是虚构的。你加的、改的，只有你自己看得到。</p>
      {asking ? (
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-2 text-base text-ink">
          <p>你加的材料和改动都会清掉，不能恢复。</p>
          <Button onClick={reset}>清掉，回到示例</Button>
          <Button look="quiet" onClick={() => setAsking(false)}>先不清</Button>
        </div>
      ) : <Button look="quiet" onClick={() => setAsking(true)}>清掉我的改动，回到示例</Button>}
    </footer>
  );
}
