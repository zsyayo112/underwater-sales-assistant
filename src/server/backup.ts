// 数据库放在机器自己的盘上，又快又可靠，但机器休眠或重新部署以后，那块盘会清空。
// 所以每隔一会儿拷一份到能留下来的网络盘，启动时再拷回来。数据库不直接放网络盘：SQLite 在那上面又慢又容易坏。
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { backup, DatabaseSync } from "node:sqlite";

/** 轮流写两份：写到一半机器没了，另一份还是好的 */
const COPIES = ["assistant-a.db", "assistant-b.db"];

interface Label {
  /** 第几次拷的，大的新 */
  n: number;
  sha256: string;
}

const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const labelOf = (copy: string) => `${copy}.json`;

/** 都是运行时才有的文件。不加这句注释，打包工具会以为整个项目都要带上 */
const inside = (dir: string, name: string) => join(/* turbopackIgnore: true */ dir, name);

/** 完整的那几份，新的在前。没拷完整的，内容和标签对不上，不算 */
function goodCopies(dir: string): (Label & { bytes: Buffer })[] {
  return COPIES.flatMap(copy => {
    try {
      const label = JSON.parse(readFileSync(inside(dir, labelOf(copy)), "utf8")) as Label;
      const bytes = readFileSync(inside(dir, copy));
      return hash(bytes) === label.sha256 ? [{ ...label, bytes }] : [];
    } catch {
      return [];
    }
  }).sort((a, b) => b.n - a.n);
}

/** 启动时调。机器自己的盘上已经有了，就用自己的。返回有没有拷回来 */
export function restore(file: string, dir: string): boolean {
  const [newest] = existsSync(/* turbopackIgnore: true */ file) ? [] : goodCopies(dir);
  if (!newest) return false;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, newest.bytes);
  return true;
}

export interface Copies {
  /** 有东西变了，下次到点就拷 */
  changed(): void;
  /** 退出前调：不再定时拷，有没拷过的就马上拷 */
  close(): Promise<void>;
}

export function keepCopies(file: string, dir: string, everyMs = 20_000): Copies {
  let n = goodCopies(dir)[0]?.n ?? 0;
  let isNew = false;
  let working = Promise.resolve();

  async function copyOnce(): Promise<void> {
    if (!isNew) return;
    isNew = false; // 先清掉：拷的时候又有变化，下次还会拷
    const mine = `${file}.copy`;
    await rm(mine, { force: true });
    const source = new DatabaseSync(file, { readOnly: true });
    // 一次拷完。分批拷的话，中间只要有人写过，它就从头再来
    await backup(source, mine, { rate: 1_000_000 }).finally(() => source.close());
    const copy = new DatabaseSync(mine);
    // 不带报到记录：新机器不用等旧机器"过期"，马上能接手没做完的
    copy.exec("delete from alive; pragma journal_mode = delete;");
    copy.close();

    const bytes = await readFile(mine);
    const name = COPIES[(n + 1) % COPIES.length]!;
    await mkdir(dir, { recursive: true });
    await writeFile(inside(dir, name), bytes);
    await writeFile(inside(dir, labelOf(name)), JSON.stringify({ n: n + 1, sha256: hash(bytes) } satisfies Label));
    n += 1;
  }

  /** 上一次还没拷完，就排在它后面 */
  const save = () => (working = working.then(copyOnce).catch(error => {
    isNew = true;
    console.error("这次没拷成，下次再拷", error);
  }));
  const timer = setInterval(save, everyMs).unref();
  return {
    changed: () => void (isNew = true),
    close() {
      clearInterval(timer);
      return save();
    },
  };
}
