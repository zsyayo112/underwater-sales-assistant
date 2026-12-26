// 领号：同时发出去的模型请求不能超过上限，全站一个上限，每个访客一个上限。
import { StoppedError } from "../shared/contracts";

interface Waiting {
  visitorId: string;
  go: () => void;
}

export class Slots {
  private running = new Map<string, number>();
  private total = 0;
  private waiting: Waiting[] = [];

  constructor(public max: number, public maxPerVisitor: number) {}

  /** 领到号才能发请求。返回的函数用来还号 */
  take(visitorId: string, signal?: AbortSignal): Promise<() => void> {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) return reject(new StoppedError("已经停止"));
      const giveUp = () => {
        this.waiting = this.waiting.filter(w => w !== me);
        reject(new StoppedError("已经停止"));
      };
      const me: Waiting = {
        visitorId,
        go: () => {
          signal?.removeEventListener("abort", giveUp);
          resolve(this.hold(visitorId));
        },
      };
      signal?.addEventListener("abort", giveUp, { once: true });
      this.waiting.push(me);
      this.next();
    });
  }

  private busy(visitorId: string) {
    return this.running.get(visitorId) ?? 0;
  }

  private hold(visitorId: string): () => void {
    this.total++;
    this.running.set(visitorId, this.busy(visitorId) + 1);
    let returned = false;
    return () => {
      if (returned) return;
      returned = true;
      this.total--;
      this.running.set(visitorId, this.busy(visitorId) - 1);
      if (!this.busy(visitorId)) this.running.delete(visitorId);
      this.next();
    };
  }

  /** 谁手上在做的少就先给谁，材料多的人堵不住别人；一样多就先来先得 */
  private next() {
    while (this.total < this.max) {
      const able = this.waiting.filter(w => this.busy(w.visitorId) < this.maxPerVisitor);
      if (!able.length) return;
      const first = able.reduce((a, b) => (this.busy(b.visitorId) < this.busy(a.visitorId) ? b : a));
      this.waiting = this.waiting.filter(w => w !== first);
      first.go();
    }
  }
}

const KEY = Symbol.for("sales-assistant.slots");

/** 整个程序共用一份。网页和后台各开一个闸口时，加起来也不能超过上限 */
export function sharedSlots(max: number, maxPerVisitor: number): Slots {
  const store = globalThis as { [KEY]?: Slots };
  const slots = (store[KEY] ??= new Slots(max, maxPerVisitor));
  slots.max = max;
  slots.maxPerVisitor = maxPerVisitor;
  return slots;
}
