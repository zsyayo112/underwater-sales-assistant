// 记在浏览器里的两个编号：我是哪个访客、现在开着哪个项目。每次请求都带上它们。
// 线上是嵌在别的网站里显示的，有的浏览器不让存东西，读和写都可能报错。存不了也要能用，所以先放在内存里。
type Name = "visitor" | "project";
const memory = new Map<Name, string>();

export function recall(name: Name): string | null {
  try {
    return memory.get(name) ?? localStorage.getItem(name);
  } catch {
    return null;
  }
}

export function keep(name: Name, value: string): void {
  memory.set(name, value);
  try {
    localStorage.setItem(name, value);
  } catch { /* 存不了，这次打开的时候照样能用 */ }
}
