// 问助手这一块，不打开网页就能测的部分：等的时候写什么、哪个价要划掉、网断了会不会存成两份。
import { describe, expect, it } from "vitest";
import { type Backend, RequestError } from "@/components/api";
import { chatNews, progressText, questionIdeas, titleFrom } from "@/components/ask-words";
import { addingOnce } from "@/components/once";
import { cutAtAmounts, deadNumbers } from "@/components/words";
import type { AskView, PageState } from "@/src/shared/api";
import type { Fact, Material } from "@/src/shared/types";

const asking = (more: Partial<AskView> = {}): AskView => ({ id: "q1", projectId: "bridge", question: "6.8 万还能用吗？", state: "在答", looked: [], fixing: false, error: null, canRetry: false, ...more });
const price = (id: string, status: Fact["status"], statement: string) => ({ id, topic: "价格", status, statement }) as Fact;

describe("等的时候写的那一行", () => {
  it("照着后端说的来，只写最近一次", () => {
    expect(progressText(asking(), false)).toBe("正在查…");
    expect(progressText(asking({ looked: [{ words: "报价", found: 0 }] }), false)).toBe("查了“报价”，没找到，换个说法…");
    expect(progressText(asking({ looked: [{ words: "报价", found: 0 }, { words: "6.8", found: 3 }] }), false)).toBe("查了“6.8”，找到 3 条…");
    expect(progressText(asking({ looked: [{ words: "6.8", found: 3 }], fixing: true }), false)).toBe("有一处对不上，正在改…");
    expect(progressText(asking({ fixing: true }), true)).toBe("网断了，连上接着等…");
  });
  it("聊天关着时，按钮上说得出进展；看过了就不说", () => {
    expect(chatNews(asking(), false)).toBe("正在答…");
    expect(chatNews(null, true)).toBe("答好了");
    expect(chatNews(asking({ state: "没答成" }), true)).toBe("没答成");
    expect(chatNews(asking({ state: "没答成" }), false)).toBeNull();
    expect(chatNews(null, false)).toBeNull();
  });
});

describe("记成材料时叫什么", () => {
  it("用这句话的开头，太长的截短，只看第一行", () => {
    expect(titleFrom("贺旭今晚不回了。")).toBe("贺旭今晚不回了");
    expect(titleFrom("袁工说样例页先不要写价\n别的照旧")).toBe("袁工说样例页先不要写价");
    expect(titleFrom("一二三四五六七八九十一二三四五六七八")).toBe("一二三四五六七八九十一二三四五六…");
  });
});

describe("不能再用的价", () => {
  const old = price("a", "已过时", "项目卡上的预估金额是6.8万元。");

  it("换了写法也认得是同一个数，整个数一起切出来", () => {
    const [dead] = deadNumbers([old]);
    for (const text of ["就按 6.8 万报", "就按6 万 8报", "就按六万八报", "就按 68000 元报"]) {
      expect(cutAtAmounts(text).filter(part => part.yuan === dead!.yuan), text).toHaveLength(1);
    }
    expect(cutAtAmounts("6 万 8 是两座的，6 万是一座的").filter(part => part.yuan !== undefined).map(part => part.text)).toEqual(["6 万 8", "6 万"]);
  });
  it("后来又定了同一个数，就能用了", () => {
    expect(deadNumbers([old, price("b", "有效", "闫姐说只跑望桐就按 6.8 万报。")])).toEqual([]);
  });
  it("后来只是提到它、还没定，仍然不能用", () => {
    expect(deadNumbers([old, price("b", "有效", "6 万 8 是按两座算的，只跑望桐怎么算还没定，要问闫姐。")])).toHaveLength(1);
    expect(deadNumbers([old, price("b", "待确认", "只跑望桐就按 6.8 万报。")])).toHaveLength(1);
  });
  it("没有不能用的价，就不问它", () => {
    expect(questionIdeas([old], [])[0]).toBe("6.8 万还能用吗？");
    expect(questionIdeas([], [])).toEqual(["哪些话不能跟客户说？"]);
  });
});

describe("加材料时回来的路上断了", () => {
  const input = { projectId: "bridge", kind: "note" as const, title: "贺旭今晚不回", time: "2026-12-18T20:00:00+08:00", by: "林可", text: "贺旭今晚不回" };
  /** 假后端：第一回的回音丢了，arrives 是其实存进去没有。looks 是接下来几次看整页看不看得到 */
  function setup({ arrives, looks }: { arrives: boolean; looks: boolean[] }) {
    const materials: Material[] = [];
    let lost = true;
    const backend = {
      async addMaterial(one: typeof input) {
        const drop = lost;
        lost = false;
        if (!drop || arrives) materials.push({ ...one, id: `m${materials.length}`, origin: "user", removed: false } as Material);
        if (drop) throw new RequestError("offline", "网络断了");
        return materials.at(-1)!;
      },
      async load() {
        if (looks.shift() === false) throw new RequestError("offline", "网络断了");
        return { materials: [...materials] } as PageState;
      },
    } as unknown as Backend;
    return { materials, once: addingOnce(backend, () => "bridge") };
  }

  it("其实存进去了，马上看到，就当存好了", async () => {
    const { materials, once } = setup({ arrives: true, looks: [] });
    expect((await once.addMaterial(input)).id).toBe("m0");
    expect(materials).toHaveLength(1);
  });
  it("存进去了但当时看不到，再点一次不会多一份", async () => {
    const { materials, once } = setup({ arrives: true, looks: [false] });
    await expect(once.addMaterial(input)).rejects.toThrow("网络断了");
    expect((await once.addMaterial(input)).id).toBe("m0");
    expect(materials).toHaveLength(1);
  });
  it("真的没存进去，再点一次就存", async () => {
    const { materials, once } = setup({ arrives: false, looks: [] });
    await expect(once.addMaterial(input)).rejects.toThrow("网络断了");
    await once.addMaterial(input);
    expect(materials).toHaveLength(1);
  });
});
