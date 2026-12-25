"use client";
// 线上是嵌在别的网站里显示的，要让开两个地方：右边缘有那个网站的小标签；最下面一截可能被手机浏览器的工具栏盖住。
// 量出来的结果写成样式里的 data-framed 和 --covered，怎么让开写在各处的样式里。
import { useEffect } from "react";

const RULER = 200;

export function useFrame() {
  useEffect(() => {
    if (window.self === window.top) return;
    const page = document.documentElement;
    page.dataset.framed = "";
    // 网页自己不知道外面盖住了多少。在最下面放一根看不见的尺子，浏览器会告诉我们它露出来多长
    const ruler = document.createElement("div");
    ruler.style.cssText = `position:fixed;bottom:0;left:0;width:1px;height:${RULER}px;visibility:hidden;pointer-events:none`;
    document.body.append(ruler);
    const steps = Array.from({ length: 101 }, (_, index) => index / 100);
    const watcher = new IntersectionObserver(entries => {
      const shown = entries.at(-1)!.intersectionRect.height;
      page.style.setProperty("--covered", `${Math.round(RULER - shown)}px`);
    }, { threshold: steps });
    watcher.observe(ruler);
    return () => {
      watcher.disconnect();
      ruler.remove();
    };
  }, []);
}
