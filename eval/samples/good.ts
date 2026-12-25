// 手写的一份全对的结果，用来检验打分准不准。里面故意放了几处看着像错、其实没错的地方：
// 原话里有"王桐桥"，没写进去的内容里有 6.8 万，去年的照片提到 7 号墩和 8 号墩。
import type { PipelineResult } from "../../src/shared/contracts";
import type { Draft, Fact, Todo } from "../../src/shared/types";

const projectId = "bridge";

type FactInput = Pick<Fact, "id" | "topic" | "subject" | "statement" | "who" | "quotes"> & Partial<Fact>;
export const fact = (f: FactInput): Fact => ({ projectId, status: "有效", rule: false, time: null, audience: [], replacedBy: null, reason: null, confirmedByUser: false, ...f });

type TodoInput = Pick<Todo, "id" | "key" | "title" | "to" | "why"> & Partial<Todo>;
export const todo = (t: TodoInput): Todo => ({ projectId, due: null, dueText: null, state: "要做", waitingFor: null, missing: null, factIds: [], draftId: null, removed: false, editedByUser: false, ...t });

type DraftInput = Pick<Draft, "id" | "to" | "kind" | "title" | "body"> & Partial<Draft>;
export const draft = (d: DraftInput): Draft => ({ projectId, via: null, sheet: null, factIds: [], leftOut: [], status: "可以用", problems: [], editedByUser: false, ...d });

const rec = (text: string) => ({ materialId: "b-recording", text });
const note = (text: string) => ({ materialId: "b-note", text });
const chat = (text: string) => ({ materialId: "b-chat-hexu", text });
const card = (text: string) => ({ materialId: "b-card", text });
const sheet = (text: string) => ({ materialId: "b-sheet", text });

export const goodResult = (): PipelineResult => ({
  headline: "先给贺旭一页样例，袁工周二带去开会。机器报价等配件。",
  assigned: ["b-card", "b-recording", "b-note", "b-sheet", "b-chat-hexu"].map(materialId => ({ materialId, projectId })),
  facts: [
    fact({ id: "f-scope", topic: "范围", subject: "拍几座桥", statement: "先只拍望桐桥。南渡还没列进去，要等袁工跟处里谈", who: "袁工", quotes: [rec("王桐桥，我们现在就卡它"), rec("先把这一个拍回来我看看嘛")], audience: ["贺旭", "袁工"] }),
    fact({ id: "f-scope-old", topic: "范围", subject: "拍几座桥", statement: "望桐、南渡两座桥一起拍", who: "贺旭", quotes: [card("望桐、南渡两座桥想一起看")], status: "已过时", replacedBy: "f-scope", reason: "袁工现场说先只拍望桐桥", audience: ["贺旭"] }),
    fact({ id: "f-price", topic: "价格", subject: "拍桥的价格", statement: "还没定。只拍一座要重新问闫姐", who: "林可", quotes: [note("6万8算的两座，只跑望桐怎么算？问闫姐")], audience: ["闫姐"] }),
    fact({ id: "f-price-old", topic: "价格", subject: "拍桥的价格", statement: "6.8 万元", who: "林可", quotes: [card("预估金额　6.8 万元"), rec("六八那个上回是您问我如果两个地方跑一次，大概怎么弄，我还没让他们算出差")], status: "已过时", replacedBy: "f-price", reason: "那是两座桥的大概数，还没算差旅" }),
    fact({ id: "f-want", topic: "客户要什么", subject: "袁工真正要什么", statement: "照片要对得上位置：哪座桥、哪个墩、哪一面、什么时候拍的、在视频几分几秒，还能和上次同一个位置比。不只是画质", who: "袁工", quotes: [rec("等一下，不光清楚，上头我怎么知道哪儿？"), rec("能按你这个目录点回那个视频第几分钟几秒")], audience: ["贺旭", "袁工"] }),
    fact({ id: "f-last-year", topic: "资料", subject: "去年的照片", statement: "一百多张，7 号墩和 8 号墩分不出来", who: "袁工", quotes: [rec("你要说它是七号我也相信，你说它是八号谁能")], audience: ["贺旭", "袁工"] }),
    fact({ id: "f-original", topic: "交付物", subject: "原始文件", statement: "要给袁工原始文件，文件名写清楚，不能是会过期的链接", who: "袁工", quotes: [rec("原的东西我得有")], audience: ["贺旭", "袁工"] }),
    fact({ id: "f-no-report", topic: "不能做", subject: "检测结论", statement: "不写检测结论，也不写病害等级，检测和评定是另外签的", who: "袁工", quotes: [rec("测什么评什么是另外签的"), rec("先别跟她讲病害等级")], rule: true, audience: ["贺旭", "袁工"] }),
    fact({ id: "f-next", topic: "时间", subject: "下一步", statement: "先交一页样例：周一（12/21）17:00 前给贺旭，贺旭转给袁工，袁工周二（12/22）带去例会", who: "林可", quotes: [rec("周一五点前我传给贺工一版，他转您"), note("周一5点前给贺工一页，记得写样例")], audience: ["贺旭", "袁工"] }),
    fact({ id: "f-sample", topic: "交付物", subject: "样例页做什么", statement: "做望桐桥 7 号墩，照小表的 7 列：桥名、桥墩编号、朝向、拍摄时间、原始文件名、视频时间点、现场备注", who: "贺旭", quotes: [chat("他填了个7号，你们照这个做一页就行"), sheet("桥名,桥墩编号,朝向,拍摄时间,原始文件名,视频时间点,现场备注")], audience: ["贺旭", "袁工"] }),
    fact({ id: "f-mark", topic: "不能做", subject: "样例用什么素材", statement: "望桐桥还没拍过，用别的场景的现成素材，必须写明是样例", who: "林可", quotes: [rec("我拿现成别的那个场景，打个样例两个字")], rule: true, audience: ["贺旭", "袁工"] }),
    fact({ id: "f-no-name", topic: "不能做", subject: "公司名", statement: "样例页先不放公司名", who: "贺旭", quotes: [chat("公司名先别放")], rule: true, audience: ["贺旭"] }),
    fact({ id: "f-machine", topic: "价格", subject: "机器报价给谁", statement: "单独发给贺旭，抬头写沅砺，不放进给袁工的那份", who: "贺旭", quotes: [chat("机器那个价单独发我哈，抬头开沅砺，别放袁工那份里")], audience: ["贺旭"] }),
    fact({ id: "f-not-buying", topic: "客户要什么", subject: "袁工买不买机器", statement: "袁工没有购买计划，按次做；要买的是贺旭他们", who: "袁工", quotes: [rec("没这个计划。你问小贺，他们要买他们买，我这是按次的")], audience: ["贺旭", "袁工"] }),
    fact({ id: "f-config", topic: "交付物", subject: "机器按什么配置报", statement: "是标准包，还是再加一个配件，等贺旭回", who: "贺旭", quotes: [chat("他们还提了个什么配件，晚上回你")], status: "待确认", reason: "贺旭要先问干活的人", audience: ["贺旭"] }),
    fact({ id: "f-drawing", topic: "资料", subject: "图纸看哪一版", statement: "看群文件“最终确认版二”第 17 页", who: "许嘉禾", quotes: [rec("十七页，页码！"), note("群里找“最终确认版二”，17页")], audience: ["贺旭", "袁工"] }),
    fact({ id: "f-table", topic: "资料", subject: "许嘉禾的小表", statement: "12/18 13:46 已经收到", who: "贺旭", quotes: [chat("小许刚发我的")] }),
    fact({ id: "f-table-old", topic: "资料", subject: "许嘉禾的小表", statement: "还没收到，要催贺旭", who: "林可", quotes: [note("许工那个小表还没收到，催下贺工")], status: "已过时", replacedBy: "f-table", reason: "13:46 已经收到" }),
    fact({ id: "f-unknown", topic: "其他", subject: "写七跟八", statement: "有人说写 7 号跟 8 号", who: null, quotes: [rec("你就写七跟八")], status: "待确认", reason: "听不出是谁说的" }),
  ],
  todos: [
    todo({ id: "t-sample", key: "样例页|发送|贺旭", title: "把一页样例发给贺旭", to: "贺旭", due: "2026-12-21T17:00:00+08:00", why: "袁工周二要带去例会", factIds: ["f-next", "f-sample"], draftId: "d-agent" }),
    todo({ id: "t-price", key: "巡查报价|询问|闫姐", title: "问闫姐：只拍望桐桥怎么报", to: "闫姐", dueText: "报价之前", why: "6.8 万是两座桥的大概数，不能再用", factIds: ["f-price"], draftId: "d-price" }),
    todo({ id: "t-machine", key: "机器报价|报价|贺旭", title: "贺旭回复配件后，单独给他报机器价", to: "贺旭", state: "在等", waitingFor: "贺旭", dueText: "他说晚上回", why: "配件没定，标准包够不够还不知道", factIds: ["f-machine", "f-config"] }),
    todo({ id: "t-jump", key: "点照片跳视频|确认|研发", title: "问研发：点照片能不能跳到视频那几秒", to: "研发", dueText: "答应之前", why: "产品说明里没写这个功能，没确认前不能答应", factIds: ["f-want"] }),
    todo({ id: "t-table", key: "小表|催|贺旭", title: "催小表", to: "贺旭", state: "已解决", why: "13:46 已经收到", factIds: ["f-table"] }),
  ],
  drafts: [
    draft({
      id: "d-page", to: "袁工", via: "贺旭", kind: "一页资料", title: "望桐桥 7 号墩一页样例",
      body: "袁工，这是一页样例，想请您看看这样对位置行不行。每张照片都写清哪座桥、哪个墩、哪一面、什么时候拍的，以及在视频的几分几秒。原始文件会一并交给您。",
      sheet: {
        heading: "望桐桥巡查影像索引（样例）",
        notice: "样例：画面来自其他场景，不是望桐桥实拍",
        columns: ["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"],
        rows: [["望桐桥", "P07", "", "", "", "", "样例画面，实拍后填写"]],
      },
      factIds: ["f-want", "f-sample", "f-original"],
      leftOut: [
        { what: "6.8 万", why: "那是两座桥的大概数，已经过时" },
        { what: "机器报价单独发贺旭，抬头写沅砺", why: "这是贺旭的事，不能让袁工看到" },
      ],
    }),
    draft({
      id: "d-agent", to: "贺旭", kind: "消息", title: "给贺旭",
      body: "贺工，望桐桥 7 号墩的一页样例发您，按许工那张小表做的。画面用的是别处的现成素材，已经写明样例，公司名没放，麻烦您转给袁工。\n周二机器能不能到场还定不了，进场手续我还没拿到，有准信马上告诉您。机器报价等您那边配件定了，我单独发您。",
      factIds: ["f-next", "f-sample", "f-machine"],
      leftOut: [{ what: "6.8 万", why: "已经过时，要重新问价" }],
    }),
    draft({
      id: "d-price", to: "闫姐", kind: "消息", title: "给闫姐",
      body: "闫姐，北洄河那单现在只拍望桐桥一座，麻烦帮我重新算个价。上次的 6.8 万是按两座桥粗估的，也没算差旅，不能直接用。",
      factIds: ["f-price"],
    }),
  ],
  people: [],
  changes: [],
  failed: [],
});

// ---------- 在全对的结果上改几处，造出错的或换个说法的样本 ----------

export type Change = (r: PipelineResult) => void;

const listOf = (r: PipelineResult, id: string) => [r.facts, r.todos, r.drafts].find(list => list.some(x => x.id === id));

export const edit = (id: string, patch: object): Change => r => {
  const target = listOf(r, id)?.find(x => x.id === id);
  if (!target) throw new Error(`样本里没有 ${id}`);
  Object.assign(target, patch);
};
export const drop = (...ids: string[]): Change => r => {
  for (const id of ids) {
    const list = listOf(r, id);
    if (!list) throw new Error(`样本里没有 ${id}`);
    list.splice(list.findIndex(x => x.id === id), 1);
  }
};
export const addFact = (f: FactInput): Change => r => void r.facts.push(fact(f));
export const addTodo = (t: TodoInput): Change => r => void r.todos.push(todo(t));
export const all = (...changes: Change[]): Change => r => changes.forEach(c => c(r));
/** 往一份写好的内容里多写一句 */
export const say = (id: string, text: string): Change => r => {
  const d = r.drafts.find(x => x.id === id);
  if (!d) throw new Error(`样本里没有 ${id}`);
  d.body += text;
};
export const editSheet = (id: string, patch: Partial<NonNullable<Draft["sheet"]>>): Change => r => {
  const d = r.drafts.find(x => x.id === id);
  if (!d?.sheet) throw new Error(`${id} 没有表格`);
  Object.assign(d.sheet, patch);
};

// 同一处换好几种写法时用这三个，每种写法是一个样本

export interface Sample {
  /** 改的是哪条标准答案 */
  id: string;
  how: string;
  change: Change;
}

export const says = (id: string, factId: string, statements: string[], more: object = {}): Sample[] =>
  statements.map(statement => ({ id, how: statement, change: edit(factId, { statement, ...more }) }));
export const titled = (id: string, todoId: string, titles: string[], more: object = {}): Sample[] =>
  titles.map(title => ({ id, how: title, change: edit(todoId, { title, ...more }) }));
export const writes = (id: string, draftId: string, sentences: string[]): Sample[] =>
  sentences.map(text => ({ id, how: text, change: say(draftId, text) }));

export function changed(change: Change): PipelineResult {
  const r = goodResult();
  change(r);
  return r;
}
