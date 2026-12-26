// 测试数据，不是程序的一部分：场景 B 里，一个靠谱的模型会怎么回答。
// 有了它，不连真模型也能检查：回答得好的时候，流程能不能把它整理成对的结果。
import type { FakeOptions, FakeRequest } from "../fake";
import type { READ } from "../prompts";
import type { z } from "zod";

type RawFact = z.infer<typeof READ.schema>["facts"][number];

interface Known extends Partial<Omit<RawFact, "quotes">> {
  /** 哪份材料，写标题 */
  from: string;
  topic: RawFact["topic"];
  subject: string;
  statement: string;
  who: string | null;
  quotes: string[];
  /** 同一件事里谁说了算：数大的盖掉数小的 */
  rank?: number;
  /** 意思。和说了算的那条一样，就是"同样" */
  means?: string;
  /** 它盖掉别的说法时，原因怎么写 */
  because?: string;
}

const CARD = "项目卡 CT-26110";
const RECORDING = "现场录音转写";
const NOTE = "手机便签";
const SHEET = "望桐桥巡查影像索引.xlsx（节选）";
const CHAT = "微信：贺旭";
/** 后来加的：闫姐回了价 */
const PRICED = "微信：闫姐";
const ALL = ["贺工", "袁工", "许嘉禾"];
const DONE = "贺旭 13:46 已经发来了";

export const KNOWN: Known[] = [
  { from: CARD, topic: "范围", subject: "拍几座桥", statement: "贺旭想望桐、南渡两座桥一起看", who: "贺工", quotes: ["望桐、南渡两座桥想一起看"], audience: ["贺工"], rank: 1, means: "两座" },
  { from: RECORDING, topic: "范围", subject: "拍几座桥", statement: "先只拍望桐桥，南渡还没列进去，要等袁工跟处里谈", who: "袁工", quotes: ["王桐桥，我们现在就卡它", "先把这一个拍回来我看看嘛"], audience: ALL, rank: 2, means: "一座", because: "袁工后来当面说先只拍望桐桥，南渡还没跟处里谈" },
  { from: CHAT, topic: "范围", subject: "拍几座桥", statement: "处里批了，望桐、南渡两座一起拍", who: "贺旭", quotes: ["处里批了，南渡也一起拍"], audience: ["贺旭"], rank: 3, means: "两座", because: "处里后来批了，南渡也一起拍" },

  { from: CARD, topic: "价格", subject: "拍桥的价格", statement: "两座桥一起拍预估 6.8 万元，是电话里说的大概数，没算差旅", who: "林可", quotes: ["预估金额　6.8 万元", "电话里说了个大概，差旅还没算"], secret: true, rank: 1, means: "6.8 万" },
  { from: RECORDING, topic: "价格", subject: "拍桥的价格", statement: "6.8 万是两个地方跑一次的大概数，还没算差旅", who: "林可", quotes: ["六八那个上回是您问我如果两个地方跑一次，大概怎么弄，我还没让他们算出差"], audience: ["贺工"], secret: true, rank: 1, means: "6.8 万" },
  { from: NOTE, topic: "价格", subject: "拍桥的价格", statement: "只拍望桐桥的价还没定，要问闫姐；6.8 万是按两座算的，不能直接用", who: "林可", quotes: ["6万8算的两座，只跑望桐怎么算？问闫姐"], audience: ["闫姐"], secret: true, follow: "没问清", rank: 2, means: "问一座", because: "按两座桥算的大概数，没算差旅，现在先只拍一座" },
  { from: CHAT, topic: "价格", subject: "拍桥的价格", statement: "价要按两座重新算，路费住宿都算进去，电话里那个数不算了", who: "贺旭", quotes: ["价你按两座从新算一个哈，路费住宿都算进去，上回电话里那个数不算了"], audience: ["贺旭"], secret: true, follow: "没问清", rank: 3, means: "问两座", because: "南渡批下来了，要按两座重新算" },

  { from: PRICED, topic: "价格", subject: "拍桥的价格", statement: "只拍望桐桥 4.3 万，差旅含在里面", who: "闫姐", quotes: ["只拍望桐桥4.3万，差旅含在里面了"], secret: true, rank: 3, means: "4.3 万", because: "闫姐已经算好了只拍一座的价" },
  { from: PRICED, topic: "价格", subject: "拍桥的价报给谁", statement: "4.3 万可以报给贺旭，袁工那边不要直接发", who: "闫姐", quotes: ["这个数可以报给贺工，袁工那边让他自己去说，你别直接发"], audience: ["贺工", "袁工"], secret: true },

  { from: CARD, topic: "价格", subject: "机器报价给谁", statement: "贺旭也要一份机器的价格", who: "贺工", quotes: ["贺工说机器价格也给他一份"], audience: ["贺工"], secret: true, rank: 1, means: "给贺旭" },
  { from: RECORDING, topic: "价格", subject: "机器报价给谁", statement: "机器是贺旭要问价，另外单独报", who: "贺工", quotes: ["机器那个是我要问，另外报一下"], audience: ALL, secret: true, rank: 2, means: "给贺旭" },
  { from: CHAT, topic: "价格", subject: "机器报价给谁", statement: "机器报价单独发给贺旭，抬头写沅砺，不要放进给袁工的那份", who: "贺旭", quotes: ["机器那个价单独发我哈，抬头开沅砺，别放袁工那份里"], audience: ["贺旭"], secret: true, rule: true, rank: 3, means: "给贺旭" },
  { from: CHAT, topic: "价格", subject: "机器按什么配置报", statement: "机器按什么配置报还没定：标准包要不要再加一个配件，贺旭晚上回", who: "贺旭", quotes: ["他们还提了个什么配件，晚上回你", "按上回那套标准包报？"], audience: ["贺旭"], secret: true, follow: "在等别人" },

  { from: CARD, topic: "客户要什么", subject: "照片要对得上位置", statement: "去年拍的照片对不上位置，养护中心一直在问", who: "贺工", quotes: ["去年拍的有些照片\n对不上位置，中心那边一直在问"], audience: ["贺工"], rank: 1, means: "对得上" },
  { from: RECORDING, topic: "客户要什么", subject: "照片要对得上位置", statement: "袁工要的不只是画面清楚，每张照片要对得上位置：哪座桥、哪个墩、哪一面、什么时候拍的、在视频第几分几秒，还能和上次同一个位置比", who: "袁工", quotes: ["等一下，不光清楚，上头我怎么知道哪儿？", "两次是不是一个位置", "能按你这个目录点回那个视频第几分钟几秒"], audience: ALL, rank: 2, means: "对得上" },
  { from: RECORDING, topic: "客户要什么", subject: "谁要买机器", statement: "袁工没有买机器的计划，他这边按次做；要买的是贺旭他们", who: "袁工", quotes: ["没这个计划。你问小贺，他们要买他们买，我这是按次的"], audience: ALL, rank: 2, means: "贺旭买" },
  { from: NOTE, topic: "客户要什么", subject: "谁要买机器", statement: "贺旭他们想自己买一台机器", who: "林可", quotes: ["贺工他们想自己买一台？"], audience: ["贺工"], rank: 1, means: "贺旭买" },

  { from: RECORDING, topic: "交付物", subject: "原始文件", statement: "袁工要拿到原始文件，文件名要写清楚，不能给会过期的链接", who: "袁工", quotes: ["原的东西我得有", "文件名你不要给我个链接一过期"], audience: ALL },
  { from: RECORDING, topic: "交付物", subject: "样例页做什么", statement: "样例页先做望桐桥 7 号墩", who: "袁工", quotes: ["先看七嘛"], audience: ALL, rank: 1, means: "7 号墩" },
  { from: CHAT, topic: "交付物", subject: "样例页做什么", statement: "照许嘉禾的小表做一页，做望桐桥 7 号墩", who: "贺旭", quotes: ["他填了个7号，你们照这个做一页就行"], audience: ["贺旭"], rank: 2, means: "7 号墩" },
  { from: CHAT, topic: "交付物", subject: "样例页做什么", statement: "样例页不用加南渡，还是望桐桥 7 号墩那一页", who: "贺旭", quotes: ["样例不用加南渡，还是7号墩那一页"], audience: ["贺旭"], rank: 3, means: "7 号墩" },
  { from: SHEET, topic: "交付物", subject: "样例页用哪些列", statement: "小表有 7 列：桥名、桥墩编号、朝向、拍摄时间、原始文件名、视频时间点、现场备注", who: "贺旭", quotes: ["桥名,桥墩编号,朝向,拍摄时间,原始文件名,视频时间点,现场备注"], audience: ["贺旭"] },
  { from: NOTE, topic: "交付物", subject: "点照片跳到视频", statement: "能不能点照片直接跳到视频那几秒，还不知道，要先问公司里的人", who: "林可", quotes: ["能不能点照片直接跳到视频那几秒？"], follow: "没问清" },

  { from: RECORDING, topic: "时间", subject: "样例页的期限", statement: "先交一页样例：周一（12/21）17:00 前给贺旭，他转给袁工，袁工周二（12/22）带去例会", who: "林可", quotes: ["周一五点前我传给贺工一版，他转您", "最好周一发我，周二我带去例会"], audience: ALL, follow: "答应了要做", rank: 1, means: "周一五点" },
  { from: NOTE, topic: "时间", subject: "样例页的期限", statement: "周一（12/21）17:00 前给贺旭一页，要写明是样例", who: "林可", quotes: ["周一5点前给贺工一页，记得写样例"], audience: ["贺工"], follow: "答应了要做", rank: 2, means: "周一五点" },
  { from: RECORDING, topic: "时间", subject: "机器哪天到场", statement: "机器哪天能到场还没定，进场手续还没拿到", who: "林可", quotes: ["那个进场的我都还没拿到"], audience: ALL },

  { from: RECORDING, topic: "资料", subject: "图纸看哪一版", statement: "图纸看群文件“最终确认版二”的第 17 页", who: "许嘉禾", quotes: ["十七页，页码！", "叫那个，最终确认版二"], audience: ALL, rank: 2, means: "17 页" },
  { from: NOTE, topic: "资料", subject: "图纸看哪一版", statement: "图纸在群里找“最终确认版二”，第 17 页", who: "林可", quotes: ["群里找“最终确认版二”，17页"], rank: 1, means: "17 页" },
  { from: NOTE, topic: "资料", subject: "小表收到没有", statement: "许嘉禾的小表还没收到，要催贺旭", who: "林可", quotes: ["许工那个小表还没收到，催下贺工"], audience: ["贺工"], rank: 1, means: "没收到" },
  { from: CHAT, topic: "资料", subject: "小表收到没有", statement: "小表已经收到，是贺旭发来的", who: "贺旭", quotes: ["📎 望桐桥巡查影像索引.xlsx"], audience: ["贺旭"], rank: 2, means: "收到了", because: DONE },

  { from: RECORDING, topic: "不能做", subject: "检测结论", statement: "不写检测结论，也不写病害等级，检测和评定是另外签的", who: "袁工", quotes: ["测什么评什么是另外签的", "先别跟她讲病害等级"], audience: ALL, rule: true },
  { from: RECORDING, topic: "不能做", subject: "样例的画面", statement: "望桐桥还没拍过，样例用别的场景的现成画面，要写明是样例，不能让人以为已经拍过", who: "林可", quotes: ["我拿现成别的那个场景，打个样例两个字"], audience: ALL, rule: true },
  { from: CHAT, topic: "不能做", subject: "公司名", statement: "样例页先不写公司名", who: "贺旭", quotes: ["公司名先别放，我拿去给袁工看下"], audience: ["贺旭"], rule: true },

  { from: RECORDING, topic: "其他", subject: "另一个客户的网子", statement: "林可要给邱主任回拦污网的事", who: "贺工", quotes: ["邱主任那边等你回呢"], audience: ["贺工"], other: "拦污那个网子" },
];

const PEOPLE = [
  { name: "贺旭", org: "沅砺工程服务有限公司", role: "工程部" }, { name: "贺工", org: null, role: null }, { name: "小贺", org: null, role: null },
  { name: "袁工", org: "澄浦市桥梁养护中心", role: "桥管科" }, { name: "许嘉禾", org: null, role: null }, { name: "老许", org: null, role: null }, { name: "许工", org: null, role: null }, { name: "闫姐", org: null, role: null },
];

const SPEAKERS = [["1号", "贺工", "箱子是贺工他们的"], ["2号", "袁工", "袁工！这个小林"], ["3号", "林可", "我是林可"], ["4号", "许嘉禾", "我是许嘉禾"], ["不明", null, null]];

function read(q: FakeRequest) {
  const lines = [...q.user.split("# 要读的内容")[1]!.matchAll(/^(\d+)｜(.*)$/gm)].map(m => ({ no: Number(m[1]), text: m[2]! }));
  const lineOf = (quote: string) => lines.find(l => l.text.includes(quote.split("\n")[0]!))?.no;
  const title = /^材料：(.*)（[^（）]*）$/m.exec(q.user)?.[1];
  const talk = title === RECORDING ? ["贺工", "袁工", "林可", "许嘉禾"] : title === CHAT ? ["贺旭", "林可"] : title === PRICED ? ["闫姐", "林可"] : [];
  return {
    people: PEOPLE.flatMap(p => (lines.some(l => l.text.includes(p.name)) ? [{ ...p, quote: p.name }] : [])),
    present: talk,
    facts: KNOWN.filter(k => k.from === title && k.quotes.some(lineOf)).map(k => ({
      topic: k.topic, subject: k.subject, statement: k.statement, rule: k.rule ?? false, who: k.who,
      quotes: k.quotes.filter(lineOf).map(text => ({ line: lineOf(text)!, text })),
      audience: k.audience ?? [], secret: k.secret ?? false, other: k.other ?? null, follow: k.follow ?? null, command: false,
    })),
  };
}

function merge(q: FakeRequest) {
  const items = [...q.user.matchAll(/^(\d+)\. \[[^\]]*\] ([^：]*)：(.*)$/gm)].map(m => ({ no: Number(m[1]), subject: m[2]!, known: KNOWN.find(k => k.statement === m[3]) }));
  return {
    groups: [...new Set(items.map(i => i.subject))].map(subject => {
      const same = items.filter(i => i.subject === subject);
      const top = same.reduce((a, b) => ((b.known?.rank ?? 0) > (a.known?.rank ?? 0) ? b : a));
      return {
        subject,
        items: same.map(i => {
          if (i === top) return { no: i.no, as: "现在", reason: null };
          return i.known?.means === top.known?.means ? { no: i.no, as: "同样", reason: null } : { no: i.no, as: "旧说法", reason: top.known?.because ?? "后来有了新的说法" };
        }),
      };
    }),
  };
}

function plan(q: FakeRequest) {
  const label = (subject: string) => new RegExp(`^(R\\d+)\\. ${subject}：`, "m").exec(q.user)?.[1];
  const labels = (subjects: string[]) => subjects.map(label).filter(l => l !== undefined);
  const both = q.user.includes("价要按两座重新算");
  const matter = (what: string, from: string[], todos: object[]) => ({ what, from: labels(from), todos: todos.map(t => ({ facts: labels(from), ...t })) });
  return {
    headline: `周一（12/21）17:00 前，把望桐桥 7 号墩的一页样例发给贺旭。6.8 万不能报，${both ? "两座的价" : "只拍一座的价"}要先问闫姐。`,
    matters: [
      matter("样例页", ["样例页的期限", "样例页做什么", "样例的画面", "样例页用哪些列"], [{
        action: "发送", to: "贺旭", title: "把望桐桥 7 号墩的一页样例发给贺旭，请他转给袁工", due: "2026-12-21T17:00:00+08:00", state: "要做",
        why: "袁工周二（12/22）要带去例会。望桐桥还没拍过，要写明是样例。",
        write: [{ to: "贺旭", kind: "消息", about: "发他望桐桥 7 号墩的一页样例，请他转给袁工" }, { to: "袁工", via: "贺旭", kind: "一页资料", about: "望桐桥 7 号墩的影像索引样例", sheet: "B1" }],
      }]),
      q.user.includes("只拍望桐桥 4.3 万") ? matter("拍桥的价格", ["拍桥的价格", "拍桥的价报给谁"], [{
        action: "报价", to: "贺旭", title: "把只拍望桐桥的价 4.3 万（含差旅）报给贺旭", state: "要做", why: "闫姐算好了，说可以报给他，不要直接发给袁工。",
        write: [{ to: "贺旭", kind: "消息", about: "告诉他只拍望桐桥 4.3 万，差旅含在里面" }],
      }]) : matter("拍桥的价格", ["拍桥的价格", "拍几座桥"], [{
        action: "询问", to: "闫姐", title: both ? "问闫姐：望桐、南渡两座一起怎么报，含差旅" : "问闫姐：只拍望桐桥一座怎么报", state: "要做",
        why: "6.8 万是按两座算的大概数，没算差旅，不能直接报。", write: [{ to: "闫姐", kind: "消息", about: both ? "问她两座一起怎么报" : "问她只拍望桐桥怎么报" }],
      }]),
      matter("机器报价", ["机器按什么配置报", "机器报价给谁"], [
        { action: "等回复", to: "贺旭", title: "等贺旭回要不要加配件", dueText: "他说晚上回", state: "在等", waitingFor: "贺旭", why: "配置还没定。" },
        { action: "报价", to: "贺旭", title: "配置定了，把机器报价单独发给贺旭，抬头写沅砺", state: "在等", waitingFor: "贺旭", why: "不能放进给袁工的那份。" },
      ]),
      matter("点照片跳到视频", ["点照片跳到视频", "照片要对得上位置"], [{
        action: "询问", to: "研发", title: "问研发：能不能点照片直接跳到视频那几秒", state: "要做",
        why: "产品资料里没写这个功能，没确认之前不能答应。", write: [{ to: "研发", kind: "消息", about: "问点照片能不能直接跳到视频那几秒" }],
      }]),
    ],
  };
}

const NOTICE = "样例：画面来自别的场景，不是望桐桥实拍";

function write(q: FakeRequest) {
  const facts = [...q.user.matchAll(/^(R\d+)\. /gm)].map(m => m[1]!).slice(0, 4);
  const to = /^收件人：([^（，\n]*)/m.exec(q.user)?.[1];
  const columns = q.user.split("# 表格的列，照抄\n")[1]?.split("\n")[0]!.split("、");
  if (to === "袁工" && columns) {
    return {
      title: "望桐桥 7 号墩影像索引（样例）", body: "每张照片都能对上是哪座桥、哪个墩、哪一面、什么时候拍的、在视频第几分几秒。",
      sheet: { notice: NOTICE, columns, rows: [columns.map((_, i) => ["望桐桥", "P07"][i] ?? "")] }, facts,
    };
  }
  if (/^这次要办的事：报价/m.test(q.user)) return { title: "拍桥的价", body: "贺工，只拍望桐桥一座是 4.3 万，差旅含在里面。", sheet: null, facts };
  if (to === "闫姐" && q.user.includes("按两座重新算")) return { title: "问价", body: "闫姐，处里批了，望桐、南渡两座一起拍，路费住宿都算进去，怎么报？上回电话里那个数不算了。", sheet: null, facts };
  if (to === "闫姐") return { title: "问价", body: "闫姐，现在先只拍望桐桥一座，怎么报？原来的 6.8 万是按两座算的，不能直接用。", sheet: null, facts };
  if (to === "研发") return { title: "问一个功能", body: "想问一下：点照片，能不能直接跳到视频里对应的那几秒？", sheet: null, facts };
  return { title: "发样例页", body: "贺工，望桐桥 7 号墩的一页样例做好了，照小表的列做的，麻烦您转给袁工，他周二（12/22）带去例会。画面用的是别的场景，页上写明了是样例。", sheet: null, facts };
}

export const replies: NonNullable<FakeOptions["replies"]> = {
  认人: { speakers: SPEAKERS.map(([label, name, quote]) => ({ label, name, quote })) },
  归项目: q => ({ items: [...q.user.matchAll(/^(\d+)\. 原话里的叫法：(.*)；内容/gm)].map(m => ({ no: Number(m[1]), projectId: m[2]!.includes("望桐桥") ? "bridge" : null })) }),
  读材料: q => {
    const answer = read(q);
    return answer.facts.length ? answer : undefined;
  },
  合并: merge,
  列待办: plan,
  写稿: write,
};
