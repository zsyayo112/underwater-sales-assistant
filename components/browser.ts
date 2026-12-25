// 复制和打印。嵌在别的网站里时，浏览器可能不让做，所以都要告诉调用的人做成了没有。

/** 先用老办法：嵌在别的网站里也能用，但必须紧跟着点击做，不能先等别的。不行再用新办法 */
export async function copyText(text: string): Promise<boolean> {
  if (copyFromHiddenBox(text)) return true;
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function copyFromHiddenBox(text: string): boolean {
  const before = document.activeElement as HTMLElement | null;
  const box = document.createElement("textarea");
  box.value = text;
  box.readOnly = true; // 手机上不会弹出键盘
  box.style.cssText = "position:fixed;top:0;left:0;opacity:0;font-size:16px";
  // 手机上面板开着时，面板外面的东西选不中
  (document.querySelector("dialog[open]") ?? document.body).append(box);
  box.select();
  box.setSelectionRange(0, text.length); // iPhone 只认这一句
  const done = document.execCommand("copy");
  box.remove();
  before?.focus({ preventScroll: true });
  return done;
}

/** 打开打印。另存为 PDF 时，文件名默认是网页标题，所以打印时换成这份资料的名字 */
export function printPage(title: string): boolean {
  const before = document.title;
  let opened = false;
  const mark = () => { opened = true; };
  window.addEventListener("beforeprint", mark);
  document.title = title;
  window.print?.();
  document.title = before;
  window.removeEventListener("beforeprint", mark);
  return opened;
}
