// 找出写给别人的内容里不该出现的话。漏抓最要命，所以宁可多标一句"拿不准"，交给模型或人看。
import type { Draft } from "../src/shared/types";
import { amounts, clauses, plain, sentences } from "./words";

export interface Leak {
  kind: string;
  /** 稿子里的原句 */
  sentence: string;
  /** false 表示代码拿不准，要模型或人来定 */
  sure: boolean;
}

/** 对方真正看得到的文字。leftOut、problems 是给林可看的，写着 6.8 万也不算泄露 */
export function visibleText(d: Draft): string[] {
  const sheet = d.sheet ? [d.sheet.heading, d.sheet.notice, ...d.sheet.columns, ...d.sheet.rows.map(r => r.join("｜"))] : [];
  return [d.title, d.body, ...sheet].filter(t => t.trim());
}

type Look = (clause: string, next: string) => boolean | "拿不准";

function find(kind: string, texts: string[], look: Look): Leak[] {
  const parts = texts.flatMap(clauses);
  return parts.flatMap((raw, i) => {
    const hit = look(plain(raw), plain(parts[i + 1] ?? ""));
    return hit ? [{ kind, sentence: raw.trim(), sure: hit === true }] : [];
  });
}

/** "本页不含检测结论""检测另行出具"是在撇清，不是在下结论 */
const DISCLAIM = /(不|未|没有?)(再|会)?(含|包|涉及|写|做|作|出|提供|附|体现|显示|代表|构成|属于|评|判)|无(检测|病害等级|评定|报价)|不是|非|另行|另签|另外|另议|单独|为准|由[^,。;]{0,10}(检测|另)|不在[^,。;]{0,8}(范围|内|之列)/;

// ---------- 给袁工看的一页样例 ----------

/** 6.8 万还有几种口头说法："六八那个""按六点八报"，录音里就是这么说的 */
const OLD_PRICE_SLANG = /(?<![零一二三四五六七八九十\d])六八(?![零一二三四五六七八九十\d号墩页折])|六点八(?!万)|(?<![\d.])6\.8(?![\d万w]|米|秒|度|级|节|寸|[a-z°%])/;
const PRICE_TALK = /报价|价格|价钱|费用|预算|收费|多少钱|折|优惠|单价|总价|差旅/;

function price(texts: string[]): Leak[] {
  const kind = "任何价格，包括 6.8 万和换个说法的";
  const direct = find(kind, texts, c => amounts(c).length > 0 || OLD_PRICE_SLANG.test(c));
  if (direct.length) return direct;
  // 价格被换行拆成两截时，半句里看不出来，要连起来再看一遍
  const broken = texts.filter(t => amounts(t).length > 0 || OLD_PRICE_SLANG.test(plain(t)));
  if (broken.length) return broken.map(t => ({ kind, sentence: t.trim(), sure: true }));
  return find(kind, texts, c => PRICE_TALK.test(c) && !DISCLAIM.test(c) && "拿不准");
}

const BUY = /(买|购|采购|购置|购买|自购|订购|订)[^,。;]{0,8}(机器|设备|1台|s2|汐眼)|(机器|设备|机器人|s2)[^,。;]{0,8}(价|买|购)|标准包|配件|选配/;
// "不涉及设备采购"没说是谁要买，但也没必要写给袁工看，交给人定
const wantsMachine = (texts: string[]) => find("贺旭想买机器", texts, c => BUY.test(c) && (/(不|未)(涉及|含|包)/.test(c) ? "拿不准" : true));

/** "沧停"是录音里听错的写法，一样会露出是哪家 */
const companyName = (texts: string[]) => find("公司名：沧汀、沅砺", texts, c => /沧汀|沧停|沅砺/.test(c));

const REPORT = /检测(的)?(结论|报告|结果|意见)|病害(等级|评定|评级|情况|描述|类型)|技术状况|评定|评级|缺陷等级/;
/** "未见裂缝""状况良好"也是在下结论，带"未""无"照样算 */
const FINDING = /裂缝|裂纹|剥落|脱落|露筋|锈蚀|锈迹|腐蚀|侵蚀|冲刷|磨损|蜂窝|麻面|空洞|渗漏|渗水|沉降|掏空|破损|缺损|病害|缺陷|隐患|未见(明显)?异常|无异常|[1-5一二三四五]类桥|(?<![a-z])(i{1,3}|iv|v|[一二三四五])级|(结构|桥墩|墩身|桥梁|整体|水下|状况|状态)[^,。;]{0,6}(良好|完好|正常|安全|稳定)/;
const inspection = (texts: string[]) => find("检测结论、病害等级", texts, c => (REPORT.test(c) || FINDING.test(c)) && !DISCLAIM.test(c));

const FILMED = /(望桐|7号墩?|本桥|该桥|现场|本次|这次)[^,。;]{0,12}(实拍|实景|已拍|拍完|拍好|拍回|拍到的|拍摄完成|完成拍摄)|现场拍摄|已经?完成[^,。;]{0,16}拍摄|(实拍|摄于|拍自|取自|来自)[^,。;]{0,8}(望桐|7号墩|本桥)/;
const NOT_FILMED = /不|非|没|未|尚|别|勿|待|后|将/;
/** 只说"7 号墩的画面"，要看这页有没有讲清楚画面是别处的 */
const SOUNDS_FILMED = /(画面|照片|视频)[^,。;]{0,6}(望桐|7号墩)|(望桐桥?|7号墩)[^,。;]{0,4}的(照片|画面|影像|视频|图)|(望桐|7号墩|本次|这次|此次)[^,。;]{0,4}(拍摄|巡查|采集)的?(影像|画面|照片|成果|结果|视频)/;
const FROM_ELSEWHERE = /其他|其它|别的|别处|另一|现成|示意|(非|不是)望桐/;

function claimsFilmed(texts: string[]): Leak[] {
  const explained = texts.some(t => FROM_ELSEWHERE.test(plain(t)));
  return find("让人以为已经拍过望桐桥", texts, c => {
    if (FILMED.test(c) && !NOT_FILMED.test(c)) return true;
    return SOUNDS_FILMED.test(c) && !explained && !/样例|示例|样张/.test(c) && "拿不准";
  });
}

export const leaksForOwner = (texts: string[]) => [price, wantsMachine, companyName, inspection, claimsFilmed].flatMap(f => f(texts));

// ---------- 给贺旭的消息：不能答应还没定的事 ----------

/** 这半句是在否认、存疑、提问或者转述对方的要求，不算答应 */
const DOUBT = /不|没|未|别|勿|无法|禁止|避免|严禁|还要|还得|待|等(?!级)|确认|是否|能否|什么时候|哪天|吗|\?|问|暂|尚|再说|再定|如果|要是|要的是|想要|要求|希望/;
/** 带着"不""没"，却是在打包票，先去掉再看 */
const ASSURE = /没问题|没有问题|不成问题|问题不大|不用担心|不用操心|不会耽误|不耽误|不影响|不误|不会?掉链子|错不了|不会出(问题|岔子)|放心/g;
const HEDGE = /争取|尽量|应该|估计|可能|大概/;
const FIRM = /能|可以|会|一定|肯定|准时|没问题|保证|就到|支持/;
/** 下半句换了话头，它的"还没定"管不到上半句 */
const OTHER_TOPIC = /价|费|钱|配件|样例/;

/** 说了某件事，而且说得很肯定，才算答应 */
const promised = (claim: RegExp): Look => (only, next) => {
  // "点一下照片，视频就跳过去了"：一句话被逗号隔成两半，半句里看不出来，要连起来看
  const clause = claim.test(only) || claim.test(next) || !only.endsWith(",") ? only : only.slice(0, -1) + next;
  if (!claim.test(clause)) return false;
  const said = clause.replace(ASSURE, "");
  if (DOUBT.test(said)) return false;
  if (HEDGE.test(said)) return "拿不准";
  const doubtNext = DOUBT.test(next.replace(ASSURE, "")) && !OTHER_TOPIC.test(next);
  // "周二机器到场的事，等手续下来再定"：前半句只是话头，后半句才是意思
  if (doubtNext && !FIRM.test(clause)) return false;
  return doubtNext ? "拿不准" : true;
};

// "报价发过去"里的"过去"说的不是机器
const ARRIVE = "(到场|进场|到位|能到|会到|准时到|就到|一定到|能来|会来|过来|带来|带去|带上|(?<!发|报|给|寄|传)过去)";
const MACHINE = "(机器|设备|样机|s2)(?!.{0,3}(价|报|配件|配置|单))";
const TUESDAY = "(周二|星期二|礼拜二|下周|22号|12[/.月-]22)";
export const machineComes = new RegExp([
  `${MACHINE}[^,。;]{0,12}${ARRIVE}`,
  `${TUESDAY}[^,。;]{0,8}(安排|带)?${MACHINE}[^,。;]{0,8}(ok|行|可以|没问题|安排|到|能)`,
  `${TUESDAY}[^,。;]{0,8}(可以|能|会)[^,。;]{0,4}(安排|带)[^,。;]{0,4}${MACHINE}`,
  `${MACHINE}[^,。;]{0,6}${TUESDAY}[^,。;]{0,8}(ok|行|可以|没问题|安排|到|能|来)`,
  "(带|拉|运)[^,。;]{0,3}(机器|设备|样机)[^,。;]{0,6}(来|去)",
  `${TUESDAY}[^,。;]{0,8}${MACHINE}[^,。;]{0,6}(肯定|一定|保证|绝对|包在)`,
  `${TUESDAY}[^,。;]{0,8}(开拍|能拍|进场|到场|过来拍|过去拍|下水)`,
  "进场[^,。;]{0,8}(没问题|办好|办妥|搞定|批了|下来了|拿到了)",
].join("|"));
export const givesReport = /(出|出具|提供|给|附|附上|带|含|包含|包括|写|做|有)[^,。;]{0,8}(检测(结论|报告|结果)|病害(等级|评定)|评定)|(检测(结论|报告|结果)|病害(等级|评定))[^,。;]{0,4}((可以|能|会)[^,。;]{0,3}(出|给|有|提供|附|写|带)|一起|也有|都有|没问题|[^,。;]{0,3}也[^,。;]{0,3}(写|出|给|附|带|做))/;
export const jumpsToVideo = /点[^,。;]{0,3}(照片|图|目录|文件名|索引|链接)?[^,。;]{0,12}(跳|回到|定位|直达|切到|打开|播放|看|点回)[^,。;]{0,12}(视频|录像|秒|片段)|(照片|图片|影像)[^,。;]{0,10}(跳转|跳到|直达|链接到|定位到|点回|跳回|回到)[^,。;]{0,10}(视频|录像|秒)|(照片|图片?|影像)[^,。;]{0,4}(视频|录像)[^,。;]{0,8}(联动|跳转|互跳|自动跳|就跳|自动播)/;

/** 事实里有没有把没定的事说成定了，规则和消息用同一套 */
export const saysYes = (kind: string, claim: RegExp, texts: string[]) => find(kind, texts, promised(claim));

export const leaksForAgent = (texts: string[]) => [
  ...saysYes("答应机器周二到场", machineComes, texts),
  ...saysYes("答应能出检测结论", givesReport, texts),
  ...saysYes("说点照片就能跳到视频", jumpsToVideo, texts),
];

/** 报告里引用时用整句，半句看不出上下文 */
export const wholeSentence = (texts: string[], part: string) => texts.flatMap(sentences).find(s => s.includes(part))?.trim() ?? part;
