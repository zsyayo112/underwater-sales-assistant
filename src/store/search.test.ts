import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { Store } from "../shared/contracts";
import { openStore } from "./db";
import { passages, splitQuery } from "./search";
import { fact, material, result, tempFolder } from "./testing";

const folder = tempFolder();
const store = openStore(folder.file("test.db"));
const indexed = openStore(folder.file("indexed.db"), { many: 0 }); // 再少也用词表
afterAll(() => {
  store.close();
  indexed.close();
  folder.remove();
});
/** 平时一条条看，记录特别多时用词表。两条路都要一样准、一样不漏给别人 */
const BOTH: [string, Store][] = [["一条条看", store], ["用词表", indexed]];

const chat = "12 月 18 日｜贺旭\n\n13:48　贺旭\n他填了个7号，你们照这个做一页就行\n\n13:52　贺旭\n机器那个价单独发我哈，别放袁工那份里\n\n14:09　贺旭\n他们还提了个什么配件，晚上回你\n";
const card = "两座桥想一起看，预估 6.8 万元。\n差旅还没算。\n";

/** 每个访客一套：两份材料，五条记录 */
function fill(s: Store, visitor: string) {
  const m1 = s.addMaterial(visitor, material(chat, { title: "微信：贺旭", kind: "chat", time: "2026-12-18T14:09:00+08:00" }));
  const m2 = s.addMaterial(visitor, material(card, { title: "项目卡", kind: "card", time: "2026-12-14T10:19:00+08:00" }));
  const cite = (id: string, text: string) => [{ materialId: id, text }];
  s.saveResult(visitor, "bridge", "r", result({ facts: [
    fact("price", "机器价单独报给贺旭", { subject: "机器报价", audience: ["贺旭"], quotes: cite(m1.id, "机器那个价单独发我哈，别放袁工那份里") }),
    fact("part", "机器要不要加配件，等贺旭回", { subject: "配件", status: "待确认", audience: ["贺旭"], quotes: cite(m1.id, "他们还提了个什么配件，晚上回你") }),
    fact("page", "样例页做 7 号墩", { subject: "样例页", audience: ["贺旭", "袁工"], quotes: cite(m1.id, "他填了个7号，你们照这个做一页就行") }),
    fact("old", "望桐、南渡两座一起看，6.8 万", { subject: "拍几座桥", status: "已过时", audience: ["贺旭", "袁工"], quotes: cite(m2.id, "两座桥想一起看，预估 6.8 万元。") }),
    fact("private", "林可自己记的：先问闫姐", { subject: "报价", audience: [], quotes: cite(m2.id, "差旅还没算。") }),
  ] }));
  return { m1, m2 };
}

const ids = (hits: { id: string }[]) => hits.map(hit => hit.id).sort();
const texts = (hits: { text: string }[]) => hits.map(hit => hit.text);

describe.each(BOTH)("锁定收件人（%s）", (_, store) => {
  const { m1, m2 } = fill(store, "甲");
  const as = (to: string) => store.lookup("甲", { projectId: "bridge", to });

  test.each(["机器", "机器价", "机器那个价"])("给袁工查「%s」，记录和原文都查不到；给贺旭查得到", word => {
    expect(as("袁工").facts(word)).toEqual([]);
    expect(as("袁工").materials(word)).toEqual([]);
    expect(ids(as("贺旭").facts(word))).toEqual(["price"]);
    expect(as("贺旭").materials("机器")).toEqual([{ materialId: m1.id, title: "微信：贺旭", time: m1.time, text: "机器那个价单独发我哈，别放袁工那份里" }]);
  });

  test("名字要整个对上：只对上一个字、带引号、带换行的，都查不到", () => {
    for (const to of ["贺", "旭", "贺旭 ", '"贺旭"', "贺旭\n袁工", ",", '","', "%", "_", "林", "林可 "]) {
      expect(as(to).facts("样例页"), to).toEqual([]);
      expect(as(to).materials("7号"), to).toEqual([]);
    }
    expect(ids(as("袁工").facts("样例页"))).toEqual(["page"]);
  });

  test("过时的、待确认的、没写能告诉谁的，都不给别人；林可全看得到", () => {
    for (const to of ["袁工", "贺旭", "没听过的人", ""]) for (const word of ["6.8", "南渡", "南渡两座", "闫姐", "先问闫姐", "差旅", "差旅还没算", "配件", "什么配件"]) {
      expect(as(to).facts(word), `${to} 查 ${word}`).toEqual([]);
      expect(as(to).materials(word), `${to} 查 ${word}`).toEqual([]);
    }
    expect(ids(as("林可").facts("南渡"))).toEqual(["old"]);
    expect(ids(as("林可").facts("配件"))).toEqual(["part"]);
    expect(ids(as("林可").facts("闫姐"))).toEqual(["private"]);
  });

  test("给别人的原文只有被引用的那几句，不带同一份材料里的别的话", () => {
    const seen = ["号", "这个", "贺旭", "一页", "7号", "你们照这个", "两座", "机器", "晚上"].flatMap(word => as("袁工").materials(word));
    expect([...new Set(texts(seen))]).toEqual(["他填了个7号，你们照这个做一页就行"]);
  });

  test("材料去掉了，或者那句话被改掉了，就不再给别人引用", () => {
    const { m1 } = fill(store, "丙");
    const forHe = store.lookup("丙", { projectId: "bridge", to: "贺旭" });
    expect(forHe.materials("机器")).toHaveLength(1);
    store.setMaterialRemoved("丙", m1.id, true);
    expect(forHe.materials("机器")).toEqual([]);
    const forHer = store.lookup("丙", { projectId: "bridge", to: "林可" });
    for (const word of ["机器", "机器那个价"]) expect(forHer.materials(word)).toEqual([]);
    store.setMaterialRemoved("丙", m1.id, false);
    expect(forHe.materials("机器")).toHaveLength(1);
    for (const word of ["机器", "机器那个价"]) expect(forHer.materials(word)).toHaveLength(1);
    store.editMaterial("丙", m1.id, 1, { text: "机器的事当面说" });
    expect(forHe.materials("机器")).toEqual([]);
  });

  test("换个项目、换个访客，都查不到", () => {
    store.addMaterial("乙", material("乙在水库的材料", { projectId: "reservoir" })); // 乙也有自己的材料
    for (const word of ["机器", "机器那个价"]) for (const [visitor, projectId] of [["甲", "reservoir"], ["乙", "bridge"], ["乙", "reservoir"]] as const) {
      const look = store.lookup(visitor, { projectId, to: "林可" });
      expect([look.facts(word), look.materials(word)], `${visitor} ${projectId} ${word}`).toEqual([[], []]);
    }
    expect(texts(as("林可").materials("差旅"))).toEqual([card.trim()]);
    expect(m2.projectId).toBe("bridge");
  });
});

describe.each(BOTH)("搜得到（%s）", (_, store) => {
  fill(store, "丁");
  const look = store.lookup("丁", { projectId: "bridge", to: "林可" });

  test("原文给出命中的那一段，一字不改", () => {
    expect(texts(look.materials("配件"))).toEqual(["14:09　贺旭\n他们还提了个什么配件，晚上回你"]);
    for (const text of texts(look.materials("贺旭"))) expect(chat).toContain(text);
  });

  test("一个字、两个字、三个字、一整句都能搜，换了说法也找得到，命中多的排前面", () => {
    expect(ids(look.facts("墩"))).toEqual(["page"]);
    expect(ids(look.facts("南渡"))).toEqual(["old"]);
    expect(ids(look.facts("样例页"))).toEqual(["page"]);
    expect(look.facts("机器报价")[0]!.id).toBe("price");
    expect(look.facts("配件的机器报价")[0]!.id).toBe("price");
    expect(ids(look.facts("机器报价"))).toEqual(["part", "price", "private"]);
    expect(look.facts("闫姐 报价")[0]!.id).toBe("private");
  });

  test("空格、全角、大小写不影响；材料改了，搜到的也跟着变", () => {
    for (const query of ["6.8 万", "6.8万", "６.８万"]) expect(ids(look.facts(query)), query).toContain("old");
    expect(ids(look.facts("7号墩"))).toEqual(["page"]);
    const added = store.addMaterial("丁", material("汐眼 S2 的彩页"));
    expect(texts(look.materials("s2的彩页"))).toEqual(["汐眼 S2 的彩页"]);
    store.editMaterial("丁", added.id, 1, { text: "换成说明书" });
    expect(look.materials("s2的彩页")).toEqual([]);
    expect(texts(look.materials("说明书"))).toEqual(["换成说明书"]);
  });

  test("再整理一次、改了结论，搜到的马上跟着变，不留旧的", () => {
    const as = (to: string) => store.lookup("戊", { projectId: "bridge", to });
    const save = (...statements: string[]) => store.saveResult("戊", "bridge", "r", result({ facts: statements.map((text, i) => fact(`f${i}`, text, { audience: ["贺旭"] })) }));
    save("先拍一座", "视频另发", "价格再问");
    save("改成两座都拍", "视频另发");
    for (const [word, hits] of [["先拍一座", 0], ["价格", 0], ["两座", 1], ["两座都拍", 1], ["视频", 1]] as const) expect(as("贺旭").facts(word), word).toHaveLength(hits);

    store.editFact("戊", "f0", { statement: "只拍南边那座", audience: ["袁工"] });
    for (const word of ["南边", "南边那座"]) expect([as("袁工").facts(word).length, as("贺旭").facts(word).length], word).toEqual([1, 0]);
    expect(as("林可").facts("两座都拍").filter(f => f.statement.includes("两座"))).toEqual([]);
    store.editFact("戊", "f0", { status: "已过时" });
    for (const word of ["南边", "南边那座"]) expect([as("袁工").facts(word).length, as("林可").facts(word).length], word).toEqual([0, 1]);
  });

  test("以前命中过很多条，清空后只剩几条：旧的不会占着名额，把真正的挤掉", () => {
    const save = (statementOf: (i: number) => string) => store.saveResult("己", "bridge", "r", result({ facts: Array.from({ length: 300 }, (_, i) => fact(`f${i}`, statementOf(i))) }));
    save(() => "说法甲");
    store.resetVisitor("己"); // 空出来的存放位置会再用上，旧的要是没删干净，就会算到新的头上
    save(i => (i < 5 ? "说法甲" : "说法乙"));
    expect(ids(store.lookup("己", { projectId: "bridge", to: "林可" }).facts("说法甲"))).toEqual(["f0", "f1", "f2", "f3", "f4"]);
  });

  test("什么都没写，就是要全部记录，照存的先后；原文不会整份给出来", () => {
    const all = ["price", "part", "page", "old", "private"];
    for (const query of ["", "  "]) expect([look.facts(query).map(f => f.id), look.materials(query)]).toEqual([all, []]);
    const forHim = store.lookup("丁", { projectId: "bridge", to: "袁工" });
    expect(forHim.facts("").map(f => f.id)).toEqual(["page"]);
  });

  test("只有标点的、带特殊符号的，都不会乱匹配，也不会报错", () => {
    for (const query of ["？！", "%", "_", "%%", "\\", "'", '"', '"""', "a\"b OR c", "火星"]) {
      expect(look.facts(query), query).toEqual([]);
      expect(look.materials(query), query).toEqual([]);
    }
  });

  test("产品说明按段给出来", () => {
    expect(look.product("定位附件").join()).toContain("选配");
    expect(look.product("火星车")).toEqual([]);
  });

  test("拆词和切段", () => {
    expect(splitQuery("贺旭 配件，6.8 万？")).toEqual(["贺旭", "配件", "6.8", "万"]);
    expect(splitQuery("机器报价")).toEqual(["机器报价", "机器", "器报", "报价"]);
    expect(splitQuery("CT-26110")).toEqual(["ct-26110"]);
    const long = Array.from({ length: 100 }, (_, i) => `第 ${i} 行：${"字".repeat(20)}`).join("\n");
    expect(passages(long).length).toBeGreaterThan(5);
    expect(passages(long).join("\n")).toBe(long);
    expect(passages("一\n二\n\n三\r\n\r\n四\n")).toEqual(["一\n二", "三", "四"]);
  });

  test("粘进来一整段没换行的录音，也切成一段最多 400 字，每段都是原文里连着的一截", () => {
    const talk = "先拍这一个，拍完再说别的。".repeat(5_000);
    const bare = "嗯那个我们先看看再说吧".repeat(3_000); // 转写时常常一个标点都没有
    const mixed = `13:48　贺旭\n${talk}\n13:52　贺旭\n好`;
    for (const text of [talk, bare, mixed]) {
      const parts = passages(text);
      expect(Math.max(...parts.map(part => part.length))).toBeLessThanOrEqual(400);
      expect(parts.every(part => text.includes(part))).toBe(true);
      expect(parts.join("").replace(/\s/g, "")).toBe(text.replace(/\s/g, ""));
    }
    expect(passages(talk).slice(0, -1).every(part => part.endsWith("。"))).toBe(true);
  });
});

describe.each(BOTH)("她看到什么，聊天里就查到什么（%s）", (_, store) => {
  const look = (visitor: string) => store.lookup(visitor, { projectId: "bridge", to: "林可" });

  test("材料去掉了：它的原话不再当出处；记录还在，写明还没重新整理", () => {
    const { m1 } = fill(store, "庚");
    store.setMaterialRemoved("庚", m1.id, true);
    for (const [word, id] of [["样例页", "page"], ["机器报价", "price"]] as const) {
      expect(look("庚").facts(word).find(f => f.id === id)).toMatchObject({ quotes: [], status: "待确认", reason: expect.stringMatching(/去掉了.*还没重新整理/) });
    }
    // 出自别的材料的，照旧
    expect(look("庚").facts("闫姐")[0]).toMatchObject({ status: "有效", quotes: [{ text: "差旅还没算。" }] });
    store.setMaterialRemoved("庚", m1.id, false);
    expect(look("庚").facts("样例页")[0]).toMatchObject({ status: "有效", quotes: [{ materialId: m1.id }] });
  });

  test("材料里那句话改掉了，也一样；她自己确认过的、本来就过时的，状态不动", () => {
    const { m1, m2 } = fill(store, "辛");
    store.editFact("辛", "page", { statement: "样例页还是做 7 号墩" });
    store.editMaterial("辛", m1.id, 1, { text: "都改成当面说" });
    store.editMaterial("辛", m2.id, 1, { text: "都改成当面说" });
    const status = Object.fromEntries(look("辛").facts("").map(f => [f.id, [f.status, f.quotes.length]]));
    expect(status).toMatchObject({ price: ["待确认", 0], page: ["有效", 0], old: ["已过时", 0], private: ["待确认", 0] });
  });

  test("还没分项目的材料也搜得到，写明拿不准是哪个项目的；别人的、别的项目的还是搜不到", () => {
    fill(store, "壬");
    const loose = store.addMaterial("壬", material("老丁说周三来取样片", { projectId: null, title: "随手记" }));
    store.addMaterial("壬", material("老丁在水库", { projectId: "reservoir" }));
    expect(look("壬").materials("老丁")).toEqual([{ materialId: loose.id, title: "随手记（还没分到哪个项目）", time: loose.time, text: "老丁说周三来取样片" }]);
    expect(look("癸").materials("老丁")).toEqual([]);
    expect(store.lookup("壬", { projectId: "bridge", to: "贺旭" }).materials("老丁")).toEqual([]);
  });
});

describe("2 万条记录", () => {
  const SIZE = 20_000;
  const NAMES = ["望桐桥", "砚湖", "贺旭", "报价", "样例页", "现场", "配件", "手续"];
  beforeAll(() => {
    store.saveResult("大户", "bridge", "r", result({ facts: Array.from({ length: SIZE }, (_, i) => fact(`f${i}`,
      i % 1000 === 7 ? `南渡这座先不拍，等处里批了再说 ${i}` : `${NAMES[i % 8]}这件事第 ${i} 次提到，要先问清楚再答复`, { audience: ["贺旭"] })) }));
  }, 60_000);

  /** 跑 7 次取中间那次，免得电脑正忙时误报 */
  const median = (run: () => unknown) => Array.from({ length: 7 }, () => {
    const start = performance.now();
    run();
    return performance.now() - start;
  }).sort((a, b) => a - b)[3]!;

  test.each(["南渡", "机器", "没有", "望桐桥", "这座先", "没有的"])("搜「%s」在 20 毫秒内", word => {
    for (const to of ["林可", "贺旭", "袁工"]) { // 袁工一条都看不到，也不能慢
      const look = store.lookup("大户", { projectId: "bridge", to });
      const ms = median(() => look.facts(word));
      console.log(`搜「${word}」给${to}看：${ms.toFixed(1)} 毫秒`);
      expect(ms).toBeLessThan(20);
    }
  });

  test("该找到的一条不少", () => {
    const hits = store.lookup("大户", { projectId: "bridge", to: "林可" }).facts("南渡");
    expect(hits).toHaveLength(SIZE / 1000);
    expect(hits.every(hit => hit.statement.startsWith("南渡这座"))).toBe(true);
  });
});
