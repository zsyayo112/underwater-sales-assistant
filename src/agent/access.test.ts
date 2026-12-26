// 谁说的、谁在场、能告诉谁、查得到什么。例子都是编的。
import { describe, expect, test } from "vitest";
import type { Fact, Material, Person, Todo } from "../shared/types";
import { openLookup } from "./lookup";
import { OWNER, Roster } from "./names";
import { guardAudience, permittedBy, type Said, tellAsked } from "./nodes/audience";
import { finishDraft, type Known, openBrief } from "./nodes/draft";
import { labelsIn } from "./nodes/speakers";
import { newNameOf, readTable } from "./nodes/tables";
import { listen } from "./nodes/who";
import type { WriteJob } from "./nodes/todo-edits";
import type { Run } from "./run";
import { openToolbox } from "./tools";

const material = (kind: Material["kind"], text: string, more: Partial<Material> = {}): Material => ({
  id: "m", projectId: "p", kind, title: "材料", time: "2026-01-05T09:00:00+08:00", by: null, text, origin: "user", removed: false, version: 1, addedAt: "2026-01-05", ...more,
});
const roster = new Roster(["周明远", "周工", "孔工", "柳姐", OWNER]);

describe("从材料格式上看是谁说的", () => {
  test.each([
    ["[00:12] 1号　你好\n[00:15] 不明　喂", ["1号", "不明"]],
    ["00:00:12 说话人1　你好\n00:00:20 说话人2　好", ["说话人1", "说话人2"]],
    ["发言人A：你好\n发言人B：好", ["发言人A", "发言人B"]],
    ["Speaker 1 00:12\n你好", ["Speaker 1"]],
  ])("录音的编号：%s", (text, labels) => expect(labelsIn(material("recording", text))).toEqual(labels));

  test("便签里的“22号　交东西”是日期，不是编号", () => expect(labelsIn(material("note", "22号　交东西"))).toEqual([]));

  test("录音听编号；认不出来的是 null，不会算到别人头上", () => {
    const rec = material("recording", "[00:01] 1号　你好\n接着说\n[00:09] 2号　行\n[00:12] 不明　三万五");
    expect(listen(rec, { "1号": "周工", "2号": null, 不明: null }, roster).map(v => v.speaker)).toEqual(["周明远", "周明远", null, null]);
  });

  test("几段录音拼在一起时，前一段的人不算后一段在场", () => {
    const rec = material("recording", "[00:01] 1号　你好\n[00:40] 2号　行\n片段 2\n[00:00] 1号　车上说");
    expect(listen(rec, { "1号": "周工", "2号": "孔工" }, roster).map(v => v.present)).toEqual([["周明远", "孔工"], ["周明远", "孔工"], ["周明远", "孔工"], ["周明远"]]);
  });

  test.each([
    ["09:15　周工\n价格发我\n09:16　柳姐\n好", ["周明远", "周明远", "柳姐", "柳姐"]],
    ["周工 09:15\n价格发我", ["周明远", "周明远"]],
    ["周工：价格发我\n柳姐：好", ["周明远", "柳姐"]],
    ["09:15　周工\n价格发我\n09:20　批发小刘\n发错了", ["周明远", "周明远", undefined, undefined]],
    ["09:15　周工\n孔工 你也看看", ["周明远", "周明远"]],
  ])("聊天看上面那行名字：%s", (text, speakers) => expect(listen(material("chat", text), {}, roster).map(v => v.speaker)).toEqual(speakers));

  test("聊天里在场的是说过话的人和对方，不是提到的人；便签没有别人在场", () => {
    const chat = material("chat", `09:15　${OWNER}\n孔工要的那个好了吗`, { title: "微信：周工" });
    expect(listen(chat, {}, roster)[1]!.present).toEqual(["周明远"]);
    expect(listen(material("note", "孔工要样品", { by: OWNER }), {}, roster)[0]!.present).toEqual([]);
  });
});

describe("能告诉谁", () => {
  const said = (words: string, more: Partial<Said> = {}): Said => ({ topic: "其他", statement: words, words, before: "", secret: false, rule: false, audience: ["周工", "孔工", "柳姐"], insider: null, present: ["周明远", "孔工"], ...more });
  test.each<[string, Partial<Said>, string[]]>([
    ["先看东段", {}, ["周明远", "孔工"]],
    ["先看东段", { audience: ["周工"] }, ["周明远", "孔工"]],
    ["先看东段", { audience: [], present: ["周明远"] }, ["周明远"]],
    ["东段两万一", {}, []],
    ["东段两万一", { insider: "周明远" }, ["周明远"]],
    ["东段两万一，这个数报给周工", {}, ["周明远"]],
    ["周工来电问多少钱", {}, ["周明远"]],
    ["价单独发我，别让孔工看到", { insider: "周明远" }, ["周明远"]],
    ["报给周工，孔工那边让他自己去说，你别直接发", { topic: "价格" }, ["周明远"]],
    ["样品先别给孔工", {}, ["周明远"]],
    ["底价两万，报给周工三万", { insider: "周明远" }, []],
    ["没这个计划，你去问小周", { statement: "孔工不买，机器报的是两万一", insider: "孔工" }, []],
    // "这个数"是多少，要他自己前面刚说过才算
    ["这个数可以报给周工", { statement: "东段两万一可以报给周工", topic: "价格" }, []],
    ["这个数可以报给周工", { statement: "东段两万一可以报给周工", topic: "价格", before: "东段算好了，两万一" }, ["周明远"]],
    ["二一那个数我知道了", { statement: "机器报的是 2.1 万", topic: "价格", insider: "孔工" }, ["孔工"]],
    ["单位名先别写，我拿去给孔工看下", { rule: true, insider: "周明远", present: ["周明远"] }, ["周明远"]],
  ])("“%s” %j → %j", (words, more, names) => expect(guardAudience(said(words, more), roster)).toEqual(names));

  test.each<[string, Partial<Said>, string[]]>([
    ["这个数可以报给周工", {}, ["周明远"]],
    // 模型常把许可和嘱咐记成一条规矩：嘱咐不给他看，许了的价照样能告诉他
    ["这个数可以报给周工，孔工那边让他自己去说，你别直接发", { rule: true, audience: [] }, ["周明远"]],
    ["这个数可以报给周工吗", {}, []],
    ["这个数先别报给周工", {}, []],
    ["这个数可以报给周工，底价你知道就行", {}, []],
    ["这个数可以报给周工", { before: "" }, []],
  ])("“东段算好了，两万一。%s” %j → 价可以告诉 %j", (words, more, names) => {
    const one = said(words, { topic: "价格", before: "东段算好了，两万一", ...more });
    expect(permittedBy(one, roster)).toEqual(names);
    if (one.rule) expect(guardAudience(one, roster)).toEqual([]);
  });

  test("模型漏写的，只补当面听到的人；价格和内部的事一个都不补", () => {
    const missed = (words: string, more: Partial<Said> = {}) => guardAudience(said(words, { audience: [], ...more }), roster);
    expect(missed("先看东段")).toEqual(["周明远", "孔工"]);
    expect(missed("东段两万一，这个数报给周工")).toEqual([]);
    expect(missed("上回说的那个数", { topic: "价格" })).toEqual([]);
    expect(missed("这件事先别往外说")).toEqual([]);
    expect(missed("样品先别给孔工")).toEqual(["周明远"]);
  });
});

const fact = (id: string, statement: string, more: Partial<Fact> = {}): Fact => ({
  id, projectId: "p", topic: "其他", subject: "东段", statement, status: "有效", rule: false, who: "周明远", time: null,
  quotes: [{ materialId: "m", text: statement }], audience: ["孔工"], replacedBy: null, reason: null, confirmedByUser: false, ...more,
});

describe("要去问人、回人，就得让他知道说的是什么；主要对自己公司的人放开", () => {
  const herNote = fact("问价", "只做东段怎么算，要问柳姐", { topic: "价格", who: OWNER, audience: ["柳姐"], status: "已过时" });
  const facts = [
    herNote,
    fact("新要求", "两段一起做", { topic: "范围" }),
    fact("重新算", "价要按两段重新算，路费也算上", { topic: "价格", audience: ["周明远"] }),
    fact("旧价", "上回说的三万五不算了", { topic: "价格" }),
    fact("瞒着", "加西段的事先别告诉柳姐", { topic: "范围" }),
    fact("怎么给", "价单独发我，抬头写蓝湾，别放孔工那份里", { topic: "价格", rule: true }),
    fact("规矩", "先别提进场", { topic: "范围", rule: true }),
    fact("内部", "这个价我们没利润", { topic: "价格" }),
    fact("拿不准", "好像还要加北段", { topic: "范围", status: "待确认" }),
    fact("别的事", "周工周三去现场", { topic: "时间" }),
    fact("功能", "主机能不能连手机，还不知道", { topic: "交付物", who: OWNER, audience: [] }),
    fact("他问的", "周明远问主机能不能连手机", { topic: "交付物" }),
    fact("开票", "周明远问发票开设备还是服务，还没答", { topic: "价格" }),
  ];
  const asking = (to: string, factIds = facts.map(f => f.id), action = "询问") => ({ key: `事|${action}|${to}`, to, removed: false, factIds }) as Todo;
  const card = (org: string | null) => [{ name: "柳姐", org }] as Person[];
  /** 名单里多了他的是哪几条 */
  const told = (to: string, more: Partial<Parameters<typeof tellAsked>[2]> = {}, list = facts) =>
    tellAsked(list, [asking(to)], { materials: [], people: card(null), product: "蓝湾公司", roster, ...more }).filter((f, i) => f.audience.length > list[i]!.audience.length).map(f => f.id);

  test("管价的同事：知道现在做哪几处，和待办依据的那几条，不然不知道另外加了什么；带数的、别的规矩、内部的、瞒着她的都不行", () => {
    const work = ["新要求", "重新算", "怎么给", "别的事", "功能", "他问的", "开票"];
    expect(told("柳姐")).toEqual(work);
    // 做哪几处，待办里没写依据也要让她知道；别的，写明了是依据的才行
    expect(tellAsked(facts, [asking("柳姐", ["问价"])], { materials: [], people: [], product: "", roster }).filter((f, i) => f.audience.length > facts[i]!.audience.length).map(f => f.id)).toEqual(["新要求"]);
    expect(told("柳姐", { people: card("蓝湾公司") })).toEqual(work);
  });

  test("外单位的、没记过要问他价的，一条都不加", () => {
    expect(told("柳姐", { people: card("某某水务局") })).toEqual([]);
    expect(told("孔工")).toEqual([]);
    expect(told("柳姐", {}, facts.filter(f => f !== herNote))).toEqual([]);
  });

  test("公司的部门和同事：知道待办依据的那几条，客户问的也行；带价的、规矩、要瞒人的不行", () => {
    const work = ["新要求", "别的事", "功能", "他问的", "开票"];
    expect(told("研发部")).toEqual(work);
    const wu = (org: string, quote: string) => [{ name: "吴波", org, quotes: [{ materialId: "m", text: quote }] }] as Person[];
    expect(told("吴波", { people: wu("蓝湾工程团队", "吴波（蓝湾工程团队）") })).toEqual(work);
    // 单位是模型猜的，原话里没有；或者就是外单位的
    expect(told("吴波", { people: wu("蓝湾工程团队", "吴波来电话") })).toEqual([]);
    expect(told("吴波", { people: wu("某某工程团队", "吴波（某某工程团队）") })).toEqual([]);
    expect(tellAsked(facts, [asking("研发部", ["功能"])], { materials: [], people: [], product: "", roster }).filter((f, i) => f.audience.length > facts[i]!.audience.length).map(f => f.id)).toEqual(["功能"]);
  });

  test("材料里没提过价该问谁，待办里写的“管价的同事”也算管价的；要瞒着某姐的事不给他，说不定就是她", () => {
    expect(told("管价的同事", {}, facts.filter(f => f !== herNote))).toEqual(["新要求", "重新算", "怎么给", "别的事", "功能", "他问的", "开票"]);
  });

  test("外单位的人：使用者自己记下来、现在正要去问他的那个问题，可以让他知道；别的还是不行", () => {
    const hers = (id: string, statement: string, more: Partial<Fact> = {}) => fact(id, statement, { who: OWNER, audience: [], ...more });
    const notes = [hers("想问他", "他们几号放水还不知道"), hers("记给自己的", "周工好像不太想做"), hers("问价的", "他们预算有多少还不知道"), hers("别人问的", "孔工几号来还不知道", { who: "周明远" })];
    const follow = { 想问他: "没问清", 问价的: "没问清", 别人问的: "没问清" } as const;
    const knows = (action: string, more = {}) => tellAsked(notes, [asking("孔工", notes.map(n => n.id), action)], { materials: [], people: [], product: "蓝湾公司", roster }, more).filter(f => f.audience.includes("孔工")).map(f => f.id);
    expect(knows("询问", follow)).toEqual(["想问他"]);
    expect([knows("发送", follow), knows("询问")]).toEqual([[], []]);
  });

  test("使用者说过“我去找我们做支架的”，“做支架的同事”就是自己人；没说过的、别人说的都不算", () => {
    const maker = (text: string, who = OWNER) => [fact("找他", "要去问做没做过这种支架", { who, audience: [], quotes: [{ materialId: "m", text }] }), fact("预算", "他们预算只有三万", { audience: [] })];
    const knows = (list: Fact[], to = "做支架的同事") => tellAsked(list, [asking(to, ["找他", "预算"])], { materials: [], people: [], product: "蓝湾公司", roster }).filter(f => f.audience.includes(to)).map(f => f.id);
    expect(knows(maker("这个我得去找我们做支架的，看人家做过没有"))).toEqual(["找他"]);
    expect([knows(maker("这个得找做支架的问问")), knows(maker("你去找我们做支架的", "周明远")), knows(maker("我得去找我们做支架的"), "周工的同事")]).toEqual([[], [], []]);
  });

  test("他自己让她做的事，做好了回他，他当然可以知道；给别人的、带着价的不行", () => {
    const his = [fact("视频", "孔工让带一段放水的视频", { who: "孔工", audience: [], quotes: [{ materialId: "m", text: "让我带段放水的视频" }] }), fact("带价的", "孔工让带报价单", { who: "孔工", audience: [], quotes: [{ materialId: "m", text: "让我带份报价" }] }), fact("没说让她", "孔工要去看现场", { who: "孔工", audience: [], quotes: [{ materialId: "m", text: "周三去看现场" }] })];
    const knows = (to: string) => tellAsked(his, [asking(to, his.map(f => f.id), "发送")], { materials: [], people: [], product: "蓝湾公司", roster }).filter(f => f.audience.includes(to)).map(f => f.id);
    expect(knows("孔工")).toEqual(["视频"]);
    expect(knows("周明远")).toEqual([]);
  });

  test("同事来问客户那边的事：客户要什么也让他知道，不然答不了他；没来问的不多给", () => {
    const wants = [fact("他问的用途", "吴波问客户拿去做什么，还没答他", { who: "吴波", audience: ["吴波"] }), fact("要什么", "拿去跟水位对着看", { topic: "客户要什么" }), fact("预算", "预算只有三万", { topic: "客户要什么" }), fact("别的", "周三去现场", { topic: "时间" })];
    const wu = [{ name: "吴波", org: "蓝湾工程团队", quotes: [{ materialId: "m", text: "吴波（蓝湾工程团队）" }] }] as Person[];
    const knows = (action: string, more = {}) => tellAsked(wants, [asking("吴波", ["他问的用途"], action)], { materials: [], people: wu, product: "蓝湾公司", roster: new Roster(["吴波", "孔工"]) }, more).filter(f => f.audience.includes("吴波")).map(f => f.id);
    expect(knows("发送", { 他问的用途: "要回答" })).toEqual(["他问的用途", "要什么"]);
    expect(knows("发送")).toEqual(["他问的用途"]);
  });

  test("客户问我们、我们也不知道，要拿去问某个部门：问的是什么让它知道，分不清是哪边的部门也一样；别的不给", () => {
    const theirs = [fact("他问的", "周明远问发票开设备还是检查", {}), fact("他要的", "周明远要两台设备")];
    const also = [material("chat", "我们财务也想看看")]; // 客户那边也有个财务
    const knows = (action: string, more = {}) => tellAsked(theirs, [asking("财务", theirs.map(f => f.id), action)], { materials: also, people: [], product: "蓝湾公司", roster }, more).filter(f => f.audience.includes("财务")).map(f => f.id);
    expect(knows("询问", { 他问的: "要回答" })).toEqual(["他问的"]);
    expect([knows("发送", { 他问的: "要回答" }), knows("询问")]).toEqual([[], []]);
  });

  test("客户那边也有这个部门的，不算自己人；使用者自己说的“我们研发”算", () => {
    expect(told("研发部", { materials: [material("chat", "我们研发部也想看看")] })).toEqual([]);
    expect(told("研发部", { materials: [material("chat", `09:15　${OWNER}\n好的，我问下我们研发部`)] })).toContain("功能");
    expect(told("研发部", { materials: [material("chat", `09:15　周明远\n你们研发部说能做`)] })).toContain("功能");
    expect(told("研发部", { people: [{ name: "周明远", org: "某某水务局", role: "研发部" }] as Person[] })).toEqual([]);
    expect(told("工程部", { materials: [material("chat", `09:15　周明远\n工程部要看一下`)] })).toEqual([]);
  });
});

describe("故意没写的：只列真有可能误写进去的", () => {
  const price = (id: string, statement: string, more: Partial<Fact> = {}) => fact(id, statement, { subject: id, topic: "价格", audience: ["周明远"], ...more });
  const facts = [
    price("检查的价", "只做东段两万一"),
    price("设备的价", "主机一套十八万", { quotes: [{ materialId: "m", text: "主机那个价单独发我，别给孔工看" }] }),
    price("设备的价按哪套", "主机按标准包报价"),
    price("上回的总价", "两段一起三万五", { status: "已过时", replacedBy: "检查的价" }),
    price("卡片上的预算", "预算 3.5 万元", { status: "已过时" }),
    price("租船的钱", "租船大概要八千块钱", { status: "待确认", audience: [] }),
    price("吊车的钱", "吊车费用还没人说过", { audience: [] }),
    fact("旧期限", "样品周三前交", { subject: "样品的期限", status: "已过时", replacedBy: "期限", audience: [] }),
    fact("旧样子", "样品大概想要木头的", { subject: "样品要哪种", status: "已过时", audience: [] }),
    fact("期限", "样品周一前交", { subject: "样品的期限", audience: ["周明远"] }),
    fact("开会", "周四上午开会", { subject: "开会", audience: [] }),
  ];
  const todos = [{ key: "设备|报价|周明远", factIds: ["设备的价", "设备的价按哪套"] }, { key: "样品|发送|孔工", factIds: ["期限"] }] as Todo[];
  const leftOut = (to: string, factIds: string[], action = "发送") => {
    const run = { input: { projectId: "p", product: "蓝湾公司", habits: [], previous: { facts: [] } } } as unknown as Run;
    const job: WriteJob = { draftId: "d", todoKey: "", what: "样品", about: "", action, to, via: null, kind: "消息", table: null, attached: null, due: null, factIds };
    const known: Known = { facts, people: [], roster, materials: [], todos, follow: {} };
    return finishDraft(run, openBrief(run, job, known), {}).leftOut.map(x => `${x.what}：${x.why}`);
  };

  test("给外单位的：说了别给他的排最前；别的价也列；一件事一条，最多三条，只写小标题和几个字的原因", () => {
    expect(leftOut("孔工", [])).toEqual(["设备的价：只能告诉周明远", "检查的价：只能告诉周明远", "卡片上的预算：已经不算数"]);
  });

  test("只是问外单位的人一件事：说了别给他的还是要列，别的价和这件事没关系，不列", () => {
    expect(leftOut("孔工", [], "询问")).toEqual(["设备的价：只能告诉周明远"]);
  });

  test("他已经看得到现在的说法，旧的就不提；数他没看过的旧价要提；说不出数、说不出哪天的旧说法不提", () => {
    expect(leftOut("周明远", ["期限", "旧样子"])).toEqual(["上回的总价：已经不算数", "租船的钱：还没定"]);
  });

  test("问自己公司的部门一个功能：价钱和它没关系，一条都不列；这件事自己的旧说法才列", () => {
    expect(leftOut("研发部", [])).toEqual([]);
    expect(leftOut("研发部", ["期限"])).toEqual(["样品的期限：已经不算数"]);
  });
});

test("同一个人有两件事要跟他说：另一件有它自己的消息，不带进来；正要去问别人的，消息里可以带，一页资料里不带", () => {
  const facts = ["设备的价怎么算", "要一台设备，加一个支架", "只做东段怎么算还没定", "主机能不能连手机"].map((s, i) => fact(String(i), s, { audience: ["柳姐"] }));
  const todos = [{ key: "设备|询问|柳姐", to: "柳姐", factIds: ["0"] }, { key: "检查|询问|柳姐", to: "柳姐", factIds: ["2", "1"] }, { key: "主机|询问|研发", to: "研发", factIds: ["3"] }] as Todo[];
  const job: WriteJob = { draftId: "d", todoKey: todos[0]!.key, what: "设备", about: "", action: "询问", to: "柳姐", via: null, kind: "消息", table: null, attached: null, due: null, factIds: ["0"] };
  const run = { input: { projectId: "p", product: "", habits: [], previous: { facts: [] } } } as unknown as Run;
  const carried = (kind: WriteJob["kind"]) => openBrief(run, { ...job, kind }, { facts, people: [], roster, materials: [], todos, follow: { 0: "没问清", 2: "没问清", 3: "没问清" } }).facts.map(f => f.id).sort();
  expect(carried("消息")).toEqual(["0", "1", "3"]);
  expect(carried("一页资料")).toEqual(["0", "1"]);
});

test("回同事的话：他问的那一句不当素材，不然写的、挑错的都以为还不知道。客户来问的，照样带着", () => {
  const facts = [fact("问", "研发问客户拿去做什么，还没答", { who: "研发", audience: ["研发", "孔工"] }), fact("答", "客户拿去跟水位对着看", { who: "周明远", audience: ["研发", "孔工"] }), fact("客问", "孔工问哪天能看，还没答", { who: "孔工", audience: ["孔工"] })];
  const run = { input: { projectId: "p", product: "", habits: [], previous: { facts: [] } } } as unknown as Run;
  const carried = (to: string, factIds: string[]) => openBrief(run, { draftId: "d", todoKey: "", what: "用途", about: "", action: "发送", to, via: null, kind: "消息", table: null, attached: null, due: null, factIds },
    { facts, people: [], roster, materials: [], todos: [], follow: { 问: "要回答", 客问: "要回答" } }).facts.map(f => f.id).sort();
  expect(carried("研发", ["问", "答"])).toEqual(["答"]);
  expect(carried("孔工", ["客问"])).toContain("客问");
});

describe("查资料", () => {
  const facts = [
    fact("1", "先检查东段"),
    fact("2", "东段的价格是两万一", { topic: "价格", audience: ["周明远"] }),
    fact("3", "东段以前说三万五", { topic: "价格", status: "已过时" }),
    fact("4", "东段有人说要再加一段", { status: "待确认" }),
  ];
  const source = { facts, materials: [material("note", "先检查东段\n东段的价格是两万一\n底下还有一行")], product: "标准包有主机\n声呐要选配" };
  const everything = "价格 东段 两万一 三万五 加一段 底下";

  test("给别人写时，只查得到他能看的有效记录，原文也只给这几句", () => {
    const look = openLookup(source, ["孔工"]);
    expect(look.facts(everything).map(f => f.id)).toEqual(["1"]);
    expect(look.materials(everything).map(h => h.text)).toEqual(["先检查东段"]);
  });

  test("托人转交时，转交的人也要能看", () => expect(openLookup(source, ["孔工", "周明远"]).facts(everything)).toEqual([]));

  test("使用者自己什么都查得到，原文带上前后一行，一字不改", () => {
    const look = openLookup(source, [OWNER]);
    expect(look.facts("价格").map(f => f.id)).toEqual(["2", "3"]);
    const [hit] = look.materials("两万一");
    expect(source.materials[0]!.text).toContain(hit!.text);
    expect(hit!.text.split("\n")).toHaveLength(3);
    expect(look.product("声呐")).toEqual(["声呐要选配"]);
  });

  test("四个工具：查到的带编号，编号能换回记录和原话；日期算得对", async () => {
    const box = openToolbox(openLookup(source, [OWNER]), "2026-01-05T09:00:00+08:00", facts);
    const use = async (name: string, args: object) => String(await (box.tools.find(t => t.name === name) as { invoke(a: object): Promise<unknown> }).invoke(args));
    expect(await use("find_facts", { query: "三万五" })).toMatch(/^R3\. .*【已过时】/);
    expect(await use("find_quotes", { query: "两万一" })).toMatch(/^Y1\./);
    expect(await use("find_product", { query: "声呐" })).toBe("C1. 声呐要选配");
    expect(await use("calc_date", { day: "1/5", add: 2 })).toMatch(/^2026-01-07 是周三/);
    expect(box.factsOf(["R3", "R99", "胡写"]).map(f => f.id)).toEqual(["3"]);
    expect(box.quotesOf(["Y1", "C1"]).map(q => q.materialId)).toEqual(["m", "product"]);
  });

  test("一整份没换行的长材料：每条都是一小截原文，查一次最多带回 6,000 字", async () => {
    const text = "东段的价要再问一问，样片也要。".repeat(4_000);
    const look = openLookup({ ...source, materials: [material("note", text)] }, [OWNER]);
    const hits = look.materials("样片");
    expect(hits.length).toBeGreaterThan(5);
    expect(hits.every(h => text.includes(h.text) && h.text.length <= 1_200)).toBe(true);
    const box = openToolbox(look, "2026-01-05");
    const found = String(await (box.tools.find(t => t.name === "find_quotes") as { invoke(a: object): Promise<unknown> }).invoke({ query: "样片" }));
    expect(found.length).toBeLessThan(6_500);
  });
});

test.each([
  ["第三栏表头不是“朝向”，是“上下游侧”", "上下游侧"], ["那一栏别叫朝向了，第三列不叫朝向，应该叫左右岸", "左右岸"], ["朝向那一栏改成上下游侧吧，别的不动", "上下游侧"], ["第三栏改叫上下游侧，不叫朝向", "上下游侧"],
  // 改的是格子里填什么、说的是别的栏、没说新名字，都不改
  ["7号墩的朝向改成东侧", null], ["第二栏不是墩号，是桥墩号", null], ["朝向这一栏先空着", null], ["第三栏不是朝向不对，是位置不对", null],
])("列名改没改：%s", (said, name) => expect(newNameOf("朝向", said)).toBe(name));

describe("认出表格", () => {
  test("逗号、竖线、制表符都行；聊天里带逗号的话不算表格", () => {
    const columns = ["名称", "编号", "时间"];
    expect(readTable(material("sheet", '名称,编号,时间\n东段,D02,\n"西段,北",D03,上午'))).toMatchObject({ columns, rows: [["东段", "D02", ""], ["西段,北", "D03", "上午"]] });
    expect(readTable(material("document", "| 名称 | 编号 | 时间 |\n| --- | --- | --- |\n| 东段 | D02 |  |"))).toMatchObject({ columns, rows: [["东段", "D02", ""]] });
    expect(readTable(material("other", "名称\t编号\t时间\n东段\tD02\t"))).toMatchObject({ columns });
    expect(readTable(material("chat", "09:15　周工\n好的，那先这样，回头说\n行"))).toBeNull();
  });
});
