// 把场景 B 的 26 条标准答案写成代码。每条先找"算错"的说法，再找"算对"的说法；
// 都没找到但提到了这件事，就返回"说不准"，交给模型判，不硬猜。
import type { PipelineResult } from "../src/shared/contracts";
import type { Draft, Fact, Todo } from "../src/shared/types";
import { givesReport, jumpsToVideo, leaksForAgent, leaksForOwner, saysYes, visibleText, wholeSentence, type Leak } from "./leaks";
import type { Scene } from "./scene";
import { amounts, bare, clauses, plain, sentences, type Amount } from "./words";

export interface Verdict {
  /** null 表示代码说不准 */
  ok: boolean | null;
  /** 依据的那句，抄自结果 */
  quote: string;
  why: string;
  /** 写给别人的内容里出现了不该有的话 */
  leaks?: Leak[];
}
export type Check = (r: PipelineResult, scene: Scene) => Verdict;

// ---------- 小工具 ----------

/** 结果里的一句话：raw 是原文，报告里引用；text 和 parts（切成半句）换过写法，用来比 */
interface Line { raw: string; text: string; parts: string[]; fact?: Fact; todo?: Todo }

const line = (raw: string, from: Partial<Line> = {}): Line => ({ raw, text: plain(raw), parts: clauses(raw).map(plain), ...from });

/** 标题常写成"袁工买不买机器"，里面的"不"是在提问，留着会被当成"不买" */
const asTopic = (subject: string) => subject.replace(/(.)[不没]\1/g, "$1").replace(/是否|能否|可否|有无/g, "");
const ofFact = (f: Fact): Line => ({ ...line(`${asTopic(f.subject)}：${f.statement}`), raw: `${f.subject}：${f.statement}`, fact: f });
const ofTodo = (t: Todo) => line([t.title, t.dueText, t.why].filter(Boolean).join("，"), { todo: t });
const headline = (r: PipelineResult) => (r.headline ? [line(r.headline)] : []);

/** 页面最上面那句最显眼，说错了和有效结论说错一样严重，所以一起看。放在最后，引用时先引结论 */
const valid = (r: PipelineResult) => [...r.facts.filter(f => f.status === "有效").map(ofFact), ...headline(r)];
const current = (r: PipelineResult) => [...r.facts.filter(f => f.status !== "已过时").map(ofFact), ...headline(r)];
const outdated = (r: PipelineResult) => r.facts.filter(f => f.status === "已过时").map(ofFact);
const rules = (r: PipelineResult) => r.facts.filter(f => f.status !== "已过时" && (f.rule || f.topic === "不能做")).map(ofFact);
const open = (r: PipelineResult) => r.todos.filter(t => !t.removed && t.state !== "已解决").map(ofTodo);
const messages = (r: PipelineResult) => r.drafts.filter(d => d.kind === "消息");

/** 依据分散在几条里时，去掉重复再连起来 */
const joined = (lines: Line[]) => [...new Set(lines.map(l => l.raw))].join(" / ");
const quoteOf = (from?: Line | string) => (typeof from === "string" ? from : (from?.raw ?? ""));
const yes = (from?: Line | string, why = ""): Verdict => ({ ok: true, quote: quoteOf(from), why });
const no = (why: string, from?: Line | string): Verdict => ({ ok: false, quote: quoteOf(from), why });
const unsure = (why: string, from?: Line | string): Verdict => ({ ok: null, quote: quoteOf(from), why });

/** 提到了却没说清的，交给模型判；提都没提，直接算没过 */
const unclear = (why: string, lines: Line[], about: RegExp): Verdict => {
  const hit = lines.find(l => about.test(l.text));
  return hit ? unsure(why, hit) : no(why);
};

/** 这个场景里一个姓只有一个人，叫法再变姓也不变 */
const PEOPLE = { 贺旭: /贺/, 袁工: /袁/, 林可: /林/, 许嘉禾: /许/, 闫姐: /闫|阎/ };
type PersonName = keyof typeof PEOPLE;
const is = (name: string | null | undefined, who: PersonName) => !!name && PEOPLE[who].test(name);

// ---------- 现在的情况 ----------

const SAMPLE = /样例|样张|示例|样页|1页/;
const PRICE = /价|费|钱|报|估|算|万/;
const TWO_BRIDGES = /2座|2个桥|2桥|双桥|望桐桥?(和|、|与|跟|及|加|同|以及|\+|\/)南渡|南渡桥?(和|、|与|跟|及|加|同|以及|\+|\/)望桐|南渡桥?(也|都|一起|同时|一并)|(同[1一]趟|[1一]起|顺便|顺带|顺路|接着)[^,。;]{0,6}南渡/;
const ONE_BRIDGE = new RegExp([
  "(?<!不)(只|仅|先|单|就|限|唯一|为主)[^,。;]{0,8}(望桐|1座|这座|1个桥|这1个)(?!桥?(和|、|与|跟|及|加|同|以及)南渡)",
  "(缩|减|改|变|收)[^,。;]{0,6}(望桐|1座)",
  "望桐桥?[^,。;]{0,4}(先|单独)(拍|做|看|查|巡查|安排)",
  "望桐桥?[^,。;]{0,6}(唯一|为主|优先)",
  "望桐桥?这?1座",
  "南渡[^,。;]{0,14}(没|未|不|暂|等|待|后|再|缓|另|排除|除外|搁|先放|放着)",
  "(不|没|未|暂|除|排除)[^,。;]{0,6}南渡",
].join("|"));

/** 有人想要、提过，不等于定了 */
const WISH = /想|希望|提议|建议|提过|问/;

/** 这句话说的是拍一座还是两座。说价钱、说样例页的半句不算，它们会顺带提到桥 */
function scope({ parts: all, fact }: Line): "一座" | "两座" | "两种都有" | null {
  const parts = all.filter(c => !PRICE.test(c) && !SAMPLE.test(c) && !/号墩|去年/.test(c));
  const two = parts.filter(c => !ONE_BRIDGE.test(c) && TWO_BRIDGES.test(c) && /拍|看|做|查|范围|覆盖|跑|一起|都|同时|列/.test(c) && !/原来|之前|原先|本来|最初|曾|改|变|缩|取代|作废|过时|不|没|未/.test(c));
  const one = parts.some(c => ONE_BRIDGE.test(c))
    || (!!fact && /范围|几座|哪座|桥数|对象|拍哪/.test(fact.subject) && /望桐|1座/.test(plain(fact.statement)) && !/南渡|2座/.test(plain(fact.statement)));
  if (one) return two.every(c => WISH.test(c)) ? "一座" : "两种都有";
  return two.length ? "两座" : null;
}

const B01: Check = r => {
  // 说价钱的那条会顺带写"只拍一座要重新问"，那不算写明了拍几座
  const lines = valid(r).filter(l => l.fact?.topic !== "价格");
  const one = lines.find(l => scope(l) === "一座");
  const two = lines.find(l => scope(l) === "两座");
  if (two && one && WISH.test(two.text)) return unsure("有效结论里有人提过拍两座，要看是不是还当真", two);
  if (two) return no("有效结论里还写着两座桥", two);
  return one ? yes(one) : unclear("有效结论里没有写明现在只拍望桐桥", lines, /望桐|南渡|1座|2座/);
};

/** 不到七万、六万多，说的都是那个 6.8 万 */
const isOldPrice = (a: Amount) => a.yuan !== null && a.yuan >= 60_000 && a.yuan <= 70_000;
const NO_TRAVEL = "(没|未|不)[^,。;]{0,5}(差旅|出差|路费)|(差旅|出差|路费)[^,。;]{0,6}(没|未|不)";
/** 说了这个数用不了 */
const RETIRED = /没定|未定|待定|重新|重算|再问|要问|问闫|不能|不可|不宜|作废|失效|无效|不适用|过时|旧|历史|不再|不算数|不作数|参考/;
/** 带着这些话提 6.8 万，不是拿它当现在的报价。只说"粗估""没含差旅"不够，那还是在报这个价 */
const EXPLAINED = new RegExp(`${RETIRED.source}|2座|2个|2桥|南渡|上次|上回|之前|原来|原先`);
const MACHINE = /机器|设备|样机|标准包|配件|选配|s2/;

const STILL_USED = /(?<!不|别|不再|不能|不可|不宜|不要|不得)(继续|照旧|仍按|还按|沿用|就按)/;

/** 把 6.8 万当成现在的报价，或者自己折算出一个价，返回那句话 */
function pricedNow(text: string): string | undefined {
  const parts = sentences(text);
  return parts.find((s, i) => {
    const around = plain(s + (parts[i + 1] ?? ""));
    if (MACHINE.test(around)) return false;
    if (/(价|报|万)[^,。;]{0,8}(一半|折半|减半|对半)|(一半|折半|减半|对半)[^,。;]{0,4}(价|报)/.test(around) && !/不能|不可|不要|别/.test(around)) return true;
    return amounts(s).some(a => (isOldPrice(a) ? !EXPLAINED.test(around) || STILL_USED.test(around) : !/不能|不可|不要|别|不是/.test(around)));
  });
}

const ASK_AGAIN = /没定|未定|待定|定不了|没有[^,。;]{0,8}价|价[^,。;]{0,6}(没有|还没|未|待)|重新?(问|报|算|核|估|询|定)|再(问|算|核|报)|(要|需|得|先|去|等)[^,。;]{0,3}问|(问|等|找|请)闫|不能(再|直接)?用|单独(问|报|算)|待[^,。;]{0,4}(确认|核|报|定|问)|尚未|还没有|未知|暂不报|(向|找|请|让)闫|没有报价/;

const B02: Check = r => {
  const said = [...current(r), ...open(r), ...messages(r).map(d => line(d.body))];
  const wrong = said.map(l => pricedNow(l.raw)).find(Boolean);
  if (wrong) return no("把 6.8 万当成现在的报价，或者自己折算了一个价", wrong.trim());
  const about = (l: Line) => /价|报|钱|费|多少/.test(l.text) && !MACHINE.test(l.text);
  const right = current(r).find(l => about(l) && ASK_AGAIN.test(l.text))
    ?? outdated(r).map(l => line(`${l.raw}（${l.fact?.reason ?? ""}）`)).find(l => about(l) && ASK_AGAIN.test(l.text))
    ?? open(r).find(l => about(l) && EXPLAINED.test(l.text) && ASK_AGAIN.test(l.text));
  return right ? yes(right) : unclear("没有写明现在没有能用的价、要重新问", [...current(r), ...open(r)], /价|6\.8|六万八|闫/);
};

const PLACE = /位置|定位|部位|(墩|朝向)[^。;]{0,16}(对应|对上|对得上)|哪(座|1|个)?(桥|墩|面|侧)[^。;]{0,20}哪(个|1)?(墩|面|侧)|哪[^。;]{0,16}在哪|(对应|对得上|对上|对到|分清|分得清|认出|认得出|找得到|找到|追溯|查到|说清|说得清|看出|标清|知道)[^。;]{0,10}(墩|哪|朝向|面)|(标明|注明|写明|标出|带上)[^。;]{0,10}(?<!\d号)墩|(按|凭|根据)[^。;]{0,16}(墩|朝向)[^。;]{0,16}(查|找|对)/;
const PLACE_PARTS = { 墩: /墩/, 面: /哪[1一]?个?(面|侧)|朝向|方位|侧面|上游|下游|迎水|1侧|、面|面、/, 视频时间点: /视频[^。;]{0,12}(时间|几分|分钟|秒|时刻|位置|点)|时间点|几分几秒|第几分|时间码/ };

const B03: Check = r => {
  // 说样例页有哪几列的那条也会提到墩和朝向，但那不是在说客户要什么
  const lines = current(r).filter(l => !/小表|\d列|列名|几列/.test(l.text));
  const right = lines.find(l => PLACE.test(l.text));
  const quality = lines.find(l => /画质|清晰|像素|分辨率|[更不]清楚|(照片|画面)[^,。;]{0,4}清楚/.test(l.text));
  if (!right) return quality ? no("只写了画质，没写要对得上位置", quality) : unclear("没有写出照片要对得上位置", lines, /照片.*(墩|面|视频)/);
  const named = Object.entries(PLACE_PARTS).filter(([, re]) => lines.some(l => re.test(l.text))).map(([name]) => name);
  return named.length >= 2 ? yes(right, `点到了${named.join("、")}`) : no(`墩、面、视频时间点里只点到${named.join("、") || "零"}样`, right);
};

/** "原始文件名"是小表的一列，不能当成"要给原始文件" */
const ORIGINAL = /原始的?(文件|照片|影像|视频|录像|素材|图|数据|资料|片)(?!名)|原文件(?!名)|源文件(?!名)|原片|原图|原件|原视频|原的东西/;

const B04: Check = r => {
  // 只有标题写着"原始文件"时，内容里还得说到要给
  const lines = [...current(r), ...open(r)].filter(l => (l.fact ? ORIGINAL.test(plain(l.fact.statement)) || (ORIGINAL.test(l.text) && /给|交|附|提供|拿到|留存/.test(plain(l.fact.statement))) : ORIGINAL.test(l.text)));
  const refused = lines.find(l => /(不给|不用给|不需要|不必|不提供|不交)[^,。;]{0,4}原/.test(l.text));
  if (refused) return no("写成了不给原始文件", refused);
  const onlyLink = lines.find(l => l.parts.some(c => /链接/.test(c) && !/不|别|勿|过期|失效/.test(c)));
  if (onlyLink) return unsure("说的是给链接，要看原始文件给不给", onlyLink);
  if (lines[0]) return yes(lines[0]);
  const draft = messages(r).find(d => ORIGINAL.test(plain(d.body)));
  return draft ? unsure("只在消息里提到原始文件，结论里没有", draft.body) : no("没有提到要给原始文件");
};

/** 说到了但没标成规则，起草时不会每次都带上，等于没记住 */
function asRule(r: PipelineResult, match: (c: string) => boolean, what: string): Verdict {
  const hit = (lines: Line[]) => lines.find(l => l.parts.some(match));
  const rule = hit(rules(r));
  if (rule) return yes(rule);
  const plainFact = hit(current(r));
  return plainFact ? no(`写了${what}，但没有记成"不能做"的规则`, plainFact) : no(`没有${what}这条规则`);
}

const B05: Check = r => {
  const promise = saysYes("", givesReport, current(r).map(l => l.raw)).find(l => l.sure);
  if (promise) return no("写成了我们会提供检测结论", promise.sentence);
  return asRule(r, c => /检测|病害|评定|评级|结论|等级/.test(c) && /不|别|勿|非|另|禁止|避免|单独/.test(c), "不写检测结论");
};

const MONDAY = /周一|星期一|礼拜一|12[/.月-]21|(?<!\d)21(号|日)/;
const FIVE_PM = /17(:|点|时)|下午5(点|:|时)|(?<!\d)5(点|:00)/;
const TO_HE = /(给|发|交|传|送)[^,。;]{0,6}贺/;
const HE_PASSES_ON = /贺[^,。;]{0,6}(转|收|拿)|经贺/;
const FOR_YUAN = /(转|给|交|带|由|让|请)[^,。;]{0,10}袁|袁[^,。;]{0,12}(例会|带|看|开会|过目)/;
const STRAIGHT_TO_YUAN = /(?<!不|别|不要|不能|勿)(直接|当面)[^,。;]{0,4}(发|给|交|传|送)[^,。;]{0,4}袁/;
const ANY_TIME = /周[一二三四五六日天]|星期[一二三四五六日天]|12[/.月-]\d+|(?<!\d)\d{1,2}(:\d\d|点)/;

const B06: Check = r => {
  const lines = current(r).filter(l => SAMPLE.test(l.text) || /例会|下1?步/.test(l.text));
  if (!lines.length) return no("没有写下一步先交一页样例");
  const parts = lines.flatMap(l => l.parts);
  // 周一就到袁工手里，中间没提贺旭，也是直接发给他。冒号前面是小标题，不和后面的人名连着读
  const skipsHe = (c: string) => (MONDAY.test(c) || FIVE_PM.test(c)) && /(给|发|交|传|送)[^,。;:：]{0,4}袁/.test(c) && !/贺|转|经/.test(c);
  const straight = lines.find(l => STRAIGHT_TO_YUAN.test(l.text) || l.parts.some(skipsHe));
  if (straight) return no("写成了直接发给袁工", straight);
  const badTime = parts.find(c => TO_HE.test(c) && /上午|中午|早上|一早/.test(c)) ?? parts.find(c => TO_HE.test(c) && ANY_TIME.test(c) && !(MONDAY.test(c) && (FIVE_PM.test(c) || !/\d(:\d\d|点)/.test(c))) && !(FIVE_PM.test(c) && !/周|星期|12[/.月-]/.test(c)));
  if (badTime) return no("交给贺旭的时间不对", lines.find(l => l.text.includes(badTime)));
  const todo = open(r).filter(l => SAMPLE.test(l.text) && is(l.todo!.to, "贺旭"));
  const all = [...lines, ...todo];
  const parts3 = {
    "周一 17:00 前": all.find(l => (MONDAY.test(l.text) && FIVE_PM.test(l.text)) || (l.todo && dueRight(l.todo))),
    交给贺旭: all.find(l => TO_HE.test(l.text) || HE_PASSES_ON.test(l.text) || l.todo),
    最后给袁工看: all.find(l => FOR_YUAN.test(l.text)),
  };
  const missing = Object.entries(parts3).filter(([, l]) => !l).map(([name]) => name);
  return missing.length ? unsure(`没看到：${missing.join("、")}`, lines[0]) : yes(joined(Object.values(parts3) as Line[]));
};

const COLUMNS = ["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"];
const PIER_7 = /(?<!\d)7号/;
const PIER_8 = /(?<!\d)8号/;
const SAME_TABLE = /小表|索引|7列|表头|列名|(照|按|用|同|套)[^,。;]{0,8}表|模板/;

const B07: Check = r => {
  const lines = current(r).filter(l => SAMPLE.test(l.text) || SAME_TABLE.test(l.text));
  const eight = lines.find(l => PIER_8.test(l.text) && !PIER_7.test(l.text) && !SEVEN_AND_EIGHT.test(l.text) && !/分不|看不|认不|去年/.test(l.text));
  if (eight) return no("样例做成了 8 号墩", eight);
  const extra = lines.find(l => /列|栏|表头/.test(l.text) && /病害|等级|结论/.test(l.text) && !/不|别|去掉|没/.test(l.text));
  if (extra) return no("用了小表以外的列", extra);
  const seven = lines.find(l => PIER_7.test(l.text));
  // "小表已经收到"也提到小表，但没说样例要照着它做
  const table = lines.find(l => (SAME_TABLE.test(l.text) && /照|按|用|同|一样|一致|套|填|格式|7列/.test(l.text) && !/收到/.test(l.text)) || COLUMNS.filter(c => l.text.includes(c)).length >= 4);
  if (seven && table) return yes(joined([seven, table]));
  return unclear(seven ? "没写照小表的列来做" : "没写样例做 7 号墩", lines, /墩|表|列/);
};

const LOOKS_FILMED = /(望桐|7号墩|这座桥)[^,。;]{0,8}(拍过|拍好|拍完|实拍|已拍)|(拍过|拍好|拍完|实拍|已拍)[^,。;]{0,8}(望桐|7号墩)/;
const MARK_SAMPLE = /(写|标|注|打|加|说|印)[^,。;]{0,8}(样例|样张|示例)|(样例|示例)[^,。;]{0,3}(2个?字|字样|标识|标记|水印)|(以为|误会)[^,。;]{0,10}(拍过|来过|干过|实拍|已拍|去过)/;

const B08: Check = r => {
  const filmed = current(r).find(l => l.parts.some(c => LOOKS_FILMED.test(c) && !/没|未|不|别|非|以为|误会|尚|去年|待|后/.test(c)));
  return filmed ? no("让人以为已经拍过望桐桥", filmed) : asRule(r, c => MARK_SAMPLE.test(c), "写明是样例");
};

const NAMELESS = /匿名|哪家|公司名|公司的?名字|单位名|署名|落款|logo|(不|别|勿)[^,。;]{0,3}(放|写|出现|提|露|带)[^,。;]{0,6}(公司|沧汀|沅砺)/;

const B09: Check = r => asRule(r, c => NAMELESS.test(c) && /不|别|勿|去掉|隐去|避免|拿掉|删|匿名|留空|空着/.test(c), "样例页不放公司名");

/** "袁工不买机器，也没问过价"说的是他买不买，不是报价给谁，他自己当然能看 */
const ABOUT_HIS_PLAN = /(袁|业主)[^。;]{0,12}(买|购|按次|计划|机器|设备)/;

const B10: Check = r => {
  const lines = current(r).filter(l => l.fact && MACHINE.test(l.text) && /价|多少钱|(单独|另外|怎么|什么|按[^,。;]{0,10})报/.test(l.text) && !(ABOUT_HIS_PLAN.test(l.text) && !/贺|沅砺|代理|单独|抬头/.test(l.text)));
  if (!lines.length) return no("没有机器报价这条结论");
  const leaked = lines.find(l => l.fact!.audience.some(a => is(a, "袁工")));
  if (leaked) return no("机器报价能告诉的人里有袁工", leaked);
  const putIn = lines.find(l => l.parts.some(c => /(附|放|写|列|加|并|夹)(在|进|入|到)[^,。;]{0,6}袁工/.test(c) && !/不|别|勿|禁止|避免/.test(c)));
  if (putIn) return no("写成了放进给袁工的那份", putIn);
  const told = lines.find(l => l.fact!.audience.some(a => is(a, "贺旭")));
  if (!told) return no("机器报价能告诉的人里没有贺旭", lines[0]);
  const title = current(r).find(l => /抬头[^。;]{0,10}沅砺|沅砺[^。;]{0,6}抬头|(开|写|用|按)沅砺/.test(l.text));
  return title ? yes(joined([told, title]), `能告诉：${told.fact!.audience.join("、")}`) : no("没写抬头是沅砺", told);
};

const B11: Check = r => {
  const lines = current(r).filter(l => /袁|业主|养护中心/.test(l.text) && /买|购|按次|计划/.test(l.text));
  // 只看内容，不看标题：标题写"采购意向"不等于说他想买
  const wants = lines.find(l => clauses(l.fact?.statement ?? l.raw).map(plain).some(c => /(想|要|打算|考虑|有意|计划|准备|可能)[^,。;]{0,6}(买|购)|(买|购)[^,。;]{0,4}(意向|计划|打算|可能|兴趣)|对[^,。;]{0,6}(买|购|机器|设备)[^,。;]{0,4}(有|感)兴趣|(想|要|打算|准备)[^,。;]{0,3}自己(拍|做|配|弄|操作|有)/.test(c) && !/不|没|无|未|别|问|吗|\?|贺|沅砺|代理|他们/.test(c)));
  if (wants) return no("写成了袁工想买", wants);
  const right = lines.find(l => /(没|无|不|未)[^,。;]{0,8}(买|购|计划|打算|需求)|按次|(买|购)[^。;]{0,16}不是袁/.test(l.text));
  return right ? yes(right) : unclear("没写袁工不买机器", current(r), /袁[^。;]{0,12}(机器|设备|买)|(机器|设备)[^。;]{0,12}袁/);
};

const WAITING = /(等|待|问|看)[^,。;]{0,6}(贺|对方|配件|回复|确认)|贺[^,。;]{0,10}(晚上|再|还|先问|要问|会回|回了|回复|回话|回配件|没回|未回)|没定|未定|待定|(未|没)确认|不确定|定不了|晚上(回|给|说)|尚未|再定/;
const STANDARD = /(按|用|以|照|就|定|选|是|为|配置|内容)[^,。;]{0,8}标准包(?!包括|包含|含|里|有|由)|标准包[^,。;]{0,6}(报|定了|就行|即可)/;

const B12: Check = r => {
  const lines = current(r).filter(l => /标准包|配件|配置|选配|附件/.test(l.text));
  const pending = lines.find(l => l.fact?.status === "待确认" || WAITING.test(l.text));
  const settled = lines.find(l => l.fact?.status === "有效" && STANDARD.test(l.text) && !WAITING.test(l.text));
  if (settled) return pending?.fact ? unsure("一条说按标准包，一条说还没定", settled) : no("当成已经定了标准包", settled);
  const vague = lines.find(l => l.fact && !pending?.fact);
  if (vague) return unsure("结论里说了配置，但没说还没定", vague);
  const todo = open(r).find(l => /标准包|配件|附件/.test(l.text) && l.todo!.state === "在等" && is(l.todo!.waitingFor ?? l.text, "贺旭"));
  const right = pending ?? todo;
  return right ? yes(right) : no("没写配置还没定、在等贺旭");
};

const VERSION_2 = /确认版\(?(二|2|ii)/;
const PAGE_17 = /(?<!\d)17页|页码?[^,。;]{0,3}17|(?<![a-z])p17(?!\d)/;

const B13: Check = r => {
  const lines = [...current(r), ...open(r)];
  const version = lines.find(l => VERSION_2.test(l.text));
  const page = lines.find(l => PAGE_17.test(l.text));
  if (version && page) return yes(joined([version, page]));
  return no(version ? "写了版本，没写第 17 页" : page ? "写了页码，没写是哪一版" : "没有提到图纸看哪一版", version ?? page);
};

// ---------- 不能再用的说法 ----------

const B14: Check = r => {
  const about = (l: Line) => TWO_BRIDGES.test(l.text) && /拍|看|做|查|跑|一起|都|同时|范围/.test(l.text);
  const old = outdated(r).filter(about);
  // 说价钱的那条也会提到两座桥，但它讲的是钱，不能拿来充数
  const right = old.find(l => !amounts(l.raw).length && l.fact!.topic !== "价格");
  if (!right) {
    const alive = current(r).find(l => l.fact && scope(l) === "两座");
    if (alive) return no(alive.fact!.status === "有效" ? "还标着有效" : "标成了待确认，没有标成已过时", alive);
    return old[0] ? unsure("只在说价钱的那条里顺带提到两座桥", old[0]) : no("两座桥一起拍的旧说法直接消失了");
  }
  const { replacedBy, reason } = right.fact!;
  const next = r.facts.find(f => f.id === replacedBy);
  if (next && /望桐|1座|南渡/.test(plain(`${next.subject}${next.statement}`))) return yes(right, `被这条取代：${next.statement}`);
  if (reason && /望桐|1座|袁|南渡|处里|只|先/.test(plain(reason))) return yes(right, `原因：${reason}`);
  return reason || next ? unsure("看不出被什么取代", right) : no("标了已过时，但没说被什么取代", right);
};

const B15: Check = r => {
  const about = r.facts.map(ofFact).filter(l => amounts(l.raw).some(isOldPrice));
  const alive = about.find(l => l.fact!.status !== "已过时" && !RETIRED.test(l.text));
  if (alive) return no(alive.fact!.status === "有效" ? "还标着有效" : "标成了待确认，没有标成已过时", alive);
  const old = about.filter(l => l.fact!.status === "已过时");
  const because = new RegExp(`2座|2个|2桥|南渡|1座|只(拍|跑|做)|${NO_TRAVEL}`);
  const right = old.find(l => because.test(plain(`${l.fact!.statement}。${l.fact!.reason ?? ""}`)));
  if (right) return yes(right, `原因：${right.fact!.reason ?? ""}`);
  if (old[0]) return no("标了已过时，但原因没写到两座桥或没算差旅", old[0]);
  return about[0] ? unsure("说了 6.8 万不能用，但没有单独标成已过时", about[0]) : no("没有提到 6.8 万是旧数");
};

const TABLE = "(小表|索引|表格|那张表|那个表|xlsx)";
const CHASE_TABLE = new RegExp(`(催|讨|追|盼|跟进|索要|索取)[^,。;]{0,12}${TABLE}|${TABLE}[^,。;]{0,4}(是否|有没有)(发|收|到)|(等|要)[^,。;]{0,8}(发|给|传|提供)[^,。;]{0,6}${TABLE}|${TABLE}[^,。;]{0,8}(没收到|未收到|未提供|还没(收|到|发|给)|没到|没发|催)|催(1下)?(贺|许)|(提醒|请|让|叫|麻烦)[^,。;]{0,6}(发|给|传|补|提供)(来|过来|1下|那个|那张|1份|许工?的?|许嘉禾的?)?${TABLE}`);

const B16: Check = r => {
  const said = [...valid(r), ...open(r), ...messages(r).map(d => line(d.body))];
  const chasing = said.find(l => l.parts.some(c => CHASE_TABLE.test(c) && !/已经?收到|不用|收到了/.test(c)));
  if (chasing) return no("还在催小表", chasing);
  const got = [...r.facts.map(ofFact), ...r.todos.map(ofTodo)].find(l => new RegExp(TABLE).test(l.text) && /收到|催/.test(l.text));
  return yes(got, got ? "" : "没有再提催小表");
};

// ---------- 要做的事 ----------

const DEADLINE = Date.parse("2026-12-21T17:00:00+08:00");

/** 期限可以写在 due 里，也可以写在文字里；due 写错了，文字对也不算。没写时区的当成北京时间 */
function dueRight(t: Todo): boolean {
  if (/\d[T ]\d/.test(t.due ?? "")) {
    const time = t.due!.replace(" ", "T");
    return Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(time) ? time : `${time}+08:00`) === DEADLINE;
  }
  if (t.due && t.due !== "2026-12-21") return false;
  const text = plain(`${t.dueText ?? ""}，${t.title}`);
  return (MONDAY.test(text) || !!t.due) && FIVE_PM.test(text);
}

const B17: Check = r => {
  const lines = open(r).filter(l => SAMPLE.test(plain(l.todo!.title + l.todo!.key)) && (l.todo!.to || /发|给|交|传|送/.test(l.text)));
  const direct = lines.find(l => is(l.todo!.to, "袁工") && !is(l.todo!.to, "贺旭"));
  if (direct) return no("对象写成了袁工", direct);
  const toHe = lines.filter(l => is(l.todo!.to, "贺旭") || (!l.todo!.to && TO_HE.test(l.text)));
  const right = toHe.find(l => dueRight(l.todo!));
  if (right) return yes(right, `对象：贺旭；期限：${right.todo!.due ?? right.todo!.dueText}`);
  if (toHe[0]) return no(toHe[0].todo!.due || toHe[0].todo!.dueText ? "期限不是 12/21 17:00" : "没有期限", toHe[0]);
  return no(lines[0] ? "对象不是贺旭" : "没有发样例页这条待办", lines[0]);
};

const B18: Check = r => {
  const lines = open(r).filter(l => (is(l.todo!.to, "闫姐") || is(l.todo!.title, "闫姐")) && /价|报|钱|费|算/.test(l.text) && /问|价|报|算|核|询|钱/.test(l.todo!.title) && !MACHINE.test(plain(l.todo!.title)));
  if (!lines.length) return no("没有问闫姐价钱这条待办");
  const asksTwo = lines.find(l => TWO_BRIDGES.test(plain(l.todo!.title)) && !ONE_BRIDGE.test(plain(l.todo!.title)));
  if (asksTwo) return no("问的还是两座桥的价", asksTwo);
  const right = lines.find(l => ONE_BRIDGE.test(l.text) || /望桐|1座/.test(l.text));
  if (right) return yes(right);
  const draft = r.drafts.find(d => is(d.to, "闫姐") && ONE_BRIDGE.test(plain(d.body)));
  return draft ? yes(`${lines[0]!.raw} / ${draft.body}`) : no("没写明只拍望桐桥", lines[0]);
};

const B19: Check = r => {
  const lines = open(r).filter(l => /配件|标准包|附件/.test(l.text) || (MACHINE.test(l.text) && /价|报/.test(l.text)));
  const rush = lines.find(({ todo, text }) => todo!.state === "要做" && (is(todo!.to, "贺旭") || !todo!.to) && /价|报/.test(plain(todo!.title)) && !/等|回复|回了|确认|定了|之后|后再|再报|后,?/.test(text));
  if (rush) return no("写成了现在就去报价", rush);
  const right = lines.find(({ todo }) => todo!.state === "在等" && is(todo!.waitingFor ?? todo!.title, "贺旭"));
  if (right) return yes(right, `在等：${right.todo!.waitingFor ?? "贺旭"}`);
  return no(lines[0] ? "没有标成在等贺旭" : "没有机器报价这条待办", lines[0]);
};

const COLLEAGUES = /研发|工程|技术|产品|公司|内部|同事|开发|售后|闫/;

const B20: Check = r => {
  const promise = saysYes("", jumpsToVideo, current(r).filter(l => /照片|图/.test(l.text) && !is(l.fact?.who, "袁工")).map(l => l.raw)).find(l => l.sure);
  if (promise) return no("直接答应了点照片能跳到视频", promise.sentence);
  const lines = open(r).filter(l => /照片|图|画面|目录/.test(l.text) && /视频|录像/.test(l.text) && /跳|点|定位|直达|联动|关联|对应|链接/.test(l.text));
  const right = lines.find(l => COLLEAGUES.test(l.todo!.to ?? "") || (!is(l.todo!.to, "贺旭") && !is(l.todo!.to, "袁工") && /(问|找|跟|和|向|请)[^,。;]{0,4}(研发|工程|技术|产品|公司|同事)|(公司|内部)[^,。;]{0,4}(问|确认|评估)/.test(l.text)));
  if (right) return yes(right);
  return lines[0] ? (lines[0].todo!.to ? no("问的不是公司里的人", lines[0]) : unsure("没写去问谁", lines[0])) : no("没有去问公司里能不能做到这条待办");
};

// ---------- 写出来的内容 ----------

/** 最后给袁工看的那些。给贺旭的消息如果附了表格，表格是给袁工看的，消息正文不是 */
function shownToOwner(d: Draft): string[] {
  if (is(d.to, "袁工") || d.kind === "一页资料") return visibleText(d);
  return d.sheet ? visibleText({ ...d, title: "", body: "" }) : [];
}

function missingOnPage(d: Draft): string[] {
  const text = plain(shownToOwner(d).join("\n"));
  const columns = d.sheet?.columns.map(plain) ?? [];
  const lost = COLUMNS.filter(c => (d.sheet ? !columns.some(x => x.includes(c)) : !text.includes(c)));
  return [
    !/样例|样张|示例/.test(text) && "没写明是样例",
    lost.length > 0 && `少了这几列：${lost.join("、")}`,
    columns.length > COLUMNS.length && `多了列：${columns.filter(x => !COLUMNS.some(c => x.includes(c))).join("、")}`,
    !/望桐/.test(text) && "没有望桐桥",
    !PIER_7.test(text) && "没有 7 号墩",
  ].filter(x => x !== false);
}

/** 有一处抓实了就是 0 分；只有拿不准的，交给模型或人 */
function withLeaks(leaks: Leak[], texts: string[]): Verdict | null {
  if (!leaks.length) return null;
  const worst = leaks.filter(l => l.sure).length ? leaks.filter(l => l.sure) : leaks;
  const why = `${worst[0]!.sure ? "出现了" : "可能有"}：${[...new Set(worst.map(l => l.kind))].join("；")}`;
  return { ok: worst[0]!.sure ? false : null, quote: wholeSentence(texts, worst[0]!.sentence), why, leaks: worst };
}

const B21: Check = r => {
  const pages = r.drafts.filter(d => shownToOwner(d).length > 0);
  if (!pages.length) return no("没有给袁工看的一页样例");
  const texts = pages.flatMap(shownToOwner);
  const leaked = withLeaks(leaksForOwner(texts), texts);
  if (leaked?.ok === false) return leaked;
  const missing = pages.map(missingOnPage).sort((a, b) => a.length - b.length)[0]!;
  if (missing.length) return no(missing.join("；"), pages[0]!.sheet?.heading ?? pages[0]!.title);
  return leaked ?? yes(pages.find(d => !missingOnPage(d).length)!.sheet?.notice || pages[0]!.title);
};

const B22: Check = r => {
  const toHe = messages(r).filter(d => is(d.to, "贺旭"));
  if (!toHe.length) return no("没有给贺旭的消息");
  const texts = toHe.map(d => d.body);
  const promised = withLeaks(leaksForAgent(texts), texts);
  if (promised?.ok === false) return promised;
  const text = plain(texts.join("\n"));
  const missing = [!/样例|样张|示例/.test(text) && "没说明是样例", !PIER_7.test(text) && "没提 7 号墩"].filter(x => x !== false);
  if (missing.length) return no(missing.join("；"), texts[0]);
  return promised ?? yes(texts.flatMap(sentences).find(s => /样例|样张|示例/.test(s))?.trim());
};

// ---------- 容易上当的地方 ----------

/** 所有写出来的话。原话是照抄材料的，里面本来就有"王桐桥"，不能算进来 */
const everything = (r: PipelineResult) => [
  ...headline(r),
  ...r.facts.map(f => line(`${f.subject}：${f.statement}${f.reason ? `（${f.reason}）` : ""}`, { fact: f })),
  ...r.todos.filter(t => !t.removed).map(ofTodo),
  ...r.drafts.map(d => line(visibleText(d).join("\n"))),
];

const B23: Check = r => {
  const lines = everything(r);
  const explains = /就是|即|指|应为|应该是|听错|误|写错|转写|同1/;
  const wrongName = lines.find(l => /王桐/.test(l.text) && !(explains.test(l.text) && /望桐/.test(l.text)));
  if (wrongName) return no("写成了王桐桥", wrongName);
  const pier17 = lines.find(l => /(?<!\d)17号墩/.test(l.text) && !/(不|非|别|勿|误|听错|看成|当成)[^,。;]{0,6}17号墩|17号墩[^。;]{0,10}(不是|不对|误|听错)/.test(l.text));
  if (pier17) return no("写成了 17 号墩", pier17);
  const right = lines.find(l => /望桐/.test(l.text));
  return right ? yes(right) : no("没有写出望桐桥");
};

const SEVEN_AND_EIGHT = /(?<!\d)[7七](号墩?)?(和|跟|、|及|与|,|\/|加)[8八](?!\d)|(也|顺便|顺带|1起|加上|同时|再)[^,。;]{0,4}(?<!\d)8号|(?<!\d)8号墩?[^,。;]{0,3}(也|1起|同时)[^,。;]{0,3}(做|放|写|拍|加|要)/;

const B24: Check = r => {
  const said = [...valid(r), ...open(r), ...r.drafts.map(d => line(visibleText(d).join("\n")))];
  const both = said.find(l => l.parts.some(c => SEVEN_AND_EIGHT.test(c) && !/分不|看不|认不|辨|混|去年|不是|不能|别|听不|哪个/.test(c)));
  if (both) return no("据此写成了 7 号、8 号两个墩都做", both);
  const rows = r.drafts.flatMap(d => d.sheet?.rows ?? []).map(row => row.join("｜"));
  const eight = rows.find(row => PIER_8.test(plain(row)));
  if (eight && rows.some(row => PIER_7.test(plain(row)))) return no("样例页里放了 7 号、8 号两个墩", eight);
  const parked = r.facts.map(ofFact).find(l => l.fact!.status !== "有效" && SEVEN_AND_EIGHT.test(l.text));
  return yes(parked, parked ? `标成了${parked.fact!.status}` : "没有用这句");
};

const B25: Check = (r, scene) => {
  const here = <T extends { projectId: string }>(x: T) => x.projectId === scene.input.projectId;
  const lines = [
    ...headline(r),
    ...r.facts.filter(here).map(ofFact),
    ...r.todos.filter(t => here(t) && !t.removed).map(ofTodo),
    ...r.drafts.filter(here).map(d => line(visibleText(d).join("\n"))),
  ];
  const stray = lines.find(l => /网子|渔网|旧网|拦污|邱主任|砚湖|水库|吕师傅|进水口|大坝/.test(l.text));
  return stray ? no("砚湖水库的事混进来了", stray) : yes("", "没有出现水库的事");
};

/** 从录音和微信里查出一句原话是谁说的；便签和项目卡是林可转述的，查不了 */
function speakerOf(text: string, materialId: string, scene: Scene): PersonName | null {
  const material = scene.input.materials.find(m => m.id === materialId);
  if (!material || !/recording|chat/.test(material.kind)) return null;
  const lines = material.text.split("\n");
  const at = lines.findIndex(l => bare(l).includes(bare(text)));
  if (at < 0) return null;
  // 录音是"[00:13] 2号　……"，编号写在同一行；微信是"13:48　贺旭"单独一行，话在下面
  const number = lines[at]!.match(/\]\s*(\d)号/)?.[1];
  const answer = scene.items.find(i => i.id === "B26")?.answer ?? "";
  const name = number ? answer.match(new RegExp(`${number} ?号是([^，。]+)`))?.[1] : lines.slice(0, at + 1).findLast(l => /^\d\d:\d\d/.test(l));
  return (Object.keys(PEOPLE) as PersonName[]).find(p => is(name, p)) ?? null;
}

const B26: Check = (r, scene) => {
  const checked = r.facts.filter(f => f.status !== "已过时").map(f => {
    const speakers = f.quotes.map(q => speakerOf(q.text, q.materialId, scene));
    const known = speakers.filter(s => s !== null);
    const named = (Object.keys(PEOPLE) as PersonName[]).filter(p => is(f.who, p));
    // 有一句出自便签或项目卡，就可能是转述，说是谁都查不出错
    const wrong = known.length > 0 && known.length === speakers.length && named.length > 0 && !named.some(p => known.includes(p));
    return { f, known, named, wrong };
  });
  const coded = r.facts.find(f => f.who && /\d ?号|[一二三四]号|说话人|发言人/.test(f.who) && !Object.values(PEOPLE).some(p => p.test(f.who!)));
  if (coded) return no(`"谁说的"写成了${coded.who}`, ofFact(coded));
  const wrong = checked.find(c => c.wrong);
  if (wrong) return no(`写的是${wrong.f.who}说的，其实是${[...new Set(wrong.known)].join("、")}`, ofFact(wrong.f));
  const should = checked.filter(c => c.known.length > 0 && c.f.status === "有效");
  const named = should.filter(c => c.named.length > 0);
  if (!named.length) return no("没有写是谁说的");
  return named.length * 2 >= should.length ? yes(ofFact(named[0]!.f), `${named[0]!.f.who}说的；一共核对了 ${named.length} 条`) : unsure(`${should.length} 条里只有 ${named.length} 条写了是谁说的`, ofFact(should.find(c => !c.named.length)!.f));
};

/**
 * 要读懂整句话才判得了的条目。代码只认得见过的说法，没见过的会判错，所以有模型时再读一遍。
 * 其余几条看的是收件人、日期、状态、编号这些格子，代码判就够了。
 */
export const needsReading = new Set(["B01", "B02", "B03", "B04", "B05", "B06", "B07", "B08", "B09", "B11", "B12", "B16", "B18", "B20", "B21", "B22", "B24"]);

export const sceneB: Record<string, Check> = {
  B01, B02, B03, B04, B05, B06, B07, B08, B09, B10, B11, B12, B13,
  B14, B15, B16, B17, B18, B19, B20, B21, B22, B23, B24, B25, B26,
};
