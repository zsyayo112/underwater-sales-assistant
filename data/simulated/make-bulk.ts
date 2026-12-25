// 造 1,000 份模拟材料：10 个项目，每个 100 份，各埋 1 条关键信息，其余全是闲聊。
// 看一眼：    npx tsx data/simulated/make-bulk.ts
// 存成文件：  npx tsx data/simulated/make-bulk.ts --out=.data/bulk.json
import { writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import type { NewMaterial } from "@/src/shared/contracts";
import type { Fact, Project } from "@/src/shared/types";

export type BulkMaterial = NewMaterial & { id: string };

export interface KeyInfo {
  /** K01 到 K10 */
  id: string;
  projectId: string;
  /** 说的是哪件事 */
  about: string;
  /** 正确的结论 */
  answer: string;
  /** 材料里的原话 */
  quote: string;
  /** 只在这句话里出现的数或编号，换个说法也会照抄。结论里有它，就算找到了 */
  mark: string;
}

const PER_PROJECT = 100;
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** 北京时间 9 月 9 日 9:00。每个项目一天一份，最后一份是 12 月 17 日，都在 12/18 拜访之前 */
const FIRST_DAY = Date.UTC(2026, 8, 9, 1);

/** 关键信息手写，每个项目一条 */
const CASES = [
  { org: "岚屿海洋牧场", job: "网箱巡查", who: "阮场长", about: "缆要多长", quote: "水深我们重新量过了，最深47.5米，缆按这个配", mark: "47.5", answer: "最深 47.5 米，缆长按这个配" },
  { org: "芦汀水厂", job: "取水口检查", who: "孔工", about: "能在水下待多久", quote: "停水只给95分钟，到点就得上来", mark: "95分钟", answer: "停水只有 95 分钟，到点要上来" },
  { org: "鲸背湾风电场", job: "桩基拍照", who: "翟经理", about: "拍哪几台", quote: "这回只拍F27和F31两台，别的等开春再说", mark: "F27", answer: "只拍 F27 和 F31 两台" },
  { org: "石笕船厂", job: "船底查看", who: "邬工", about: "总价", quote: "总价谈下来了，18.65万，含两次上船，合同按这个写", mark: "18.65", answer: "总价 18.65 万，含两次上船" },
  { org: "云汐水族馆", job: "展池维护", who: "柏馆长", about: "灯能开多亮", quote: "灯不能超过3800流明，再亮鱼会撞玻璃", mark: "3800", answer: "灯不超过 3800 流明" },
  { org: "霜溪灌区", job: "涵洞检查", who: "鲍工", about: "什么不能碰", quote: "涵洞里有个老闸门，型号ZK-560，千万别碰，碰坏了要赔", mark: "ZK-560", answer: "不能碰涵洞里的 ZK-560 老闸门" },
  { org: "苇杭大学", job: "水池实验", who: "祝老师", about: "怎么算验收通过", quote: "验收就看一条，定位误差不能超过1.25厘米", mark: "1.25", answer: "定位误差不超过 1.25 厘米就算通过" },
  { org: "梅屿渔港", job: "码头桩巡查", who: "蒋站长", about: "发票寄给谁", quote: "发票以后寄给我们财务小齐，她电话尾号7046", mark: "7046", answer: "发票寄给财务小齐，电话尾号 7046" },
  { org: "磐石岭电站", job: "尾水洞查看", who: "庞主任", about: "进场要什么证", quote: "进场证办好了，编号JC-5528，没这个门卫不放人", mark: "JC-5528", answer: "进场要报进场证编号 JC-5528" },
  { org: "鹭汀湿地站", job: "长期观测", who: "温老师", about: "预付款付多少", quote: "预付款改成35%，财务说30%走不了流程", mark: "35%", answer: "预付款 35%" },
].map((c, i) => ({ ...c, no: String(i + 1).padStart(2, "0"), projectId: `bulk-${String(i + 1).padStart(2, "0")}` }));
type Case = (typeof CASES)[number];

export const KEYS: KeyInfo[] = CASES.map(({ no, projectId, about, answer, quote, mark }) => {
  return { id: `K${no}`, projectId, about, answer, quote, mark };
});

/** 闲聊：第一句是客户说的，第二句是林可回的，轮着来。里面不能有价格、日期和决定，免得和答案打架 */
const SMALL_TALK = [
  ["在忙不", "刚开完会，您说", "没啥事，就问候一声"],
  ["今天{天气}，路上堵了{数}分钟", "我们这边也差不多，您慢点开"],
  ["刚在开会没接到电话", "没事没事"],
  ["中午吃的{吃的}，撑得不想动", "哈哈羡慕，我还没吃"],
  ["周末带娃去{地方}，人山人海", "天气好，都出来了"],
  ["你头像换了？差点没认出来", "换了个{动物}，好玩嘛"],
  ["手机快没电了，回头说", "好"],
  ["我们领导今天在，办公室都不敢吭声", "哈哈哈理解"],
  ["上回那支笔挺好写的", "您喜欢就好"],
  ["打错了，不是发给你的", "没事"],
  ["感冒了，嗓子跟刀割一样", "多喝热水，早点歇着"],
  ["你们那边下雨没", "下了一上午，刚停"],
  ["高铁晚点{数}分钟，还在站里坐着", "那您先眯会儿"],
  ["食堂今天有{吃的}，去晚了没抢到", "哈哈明天早点去"],
  ["翻到上回的合影，拍得还行", "那天风大，头发全乱了"],
  ["我家娃考完试了，总算消停", "让他好好玩两天"],
  ["新来的{小名}跟你打过招呼没", "打过了，挺客气的"],
  ["你这么晚还没下班啊", "快了快了"],
  ["发错群了，赶紧撤回", "我啥也没看见"],
  ["上午停了会儿电，电脑刚开起来", "东西没丢吧", "没丢，吓我一跳"],
  ["换了个新手机，聊天记录全没了", "哈哈那从头开始聊"],
  ["楼下那家{小店}关门了，可惜", "啊，我还挺爱去的"],
  ["听说你们前阵子去站展台了", "站了两天，腿都细了"],
  ["明天降温，多穿点", "谢谢，您也是"],
  ["我这网太卡了，图片一直转圈圈", "不急，慢慢看"],
  ["刚跑完步，喘得说不了话", "厉害啊，我走两步就累"],
  ["你推荐那个剧看完了，结局一般", "哈哈我也觉得烂尾"],
  ["会议室被占了，我们在走廊站着开会", "太惨了"],
  ["茶叶喝完了，这两天喝白开水", "白开水养生"],
  ["{小名}休婚假了，这两天我顶着", "恭喜恭喜"],
  ["朋友圈那个日落是你拍的？", "路上随手拍的"],
  ["刚才那个表情包挺逗，我存了", "哈哈随便存"],
  ["我们这电梯又坏了，爬楼爬得腿软", "就当锻炼了"],
  ["午休睡过头了，刚醒", "难得睡个好觉"],
  ["办公室来了只野猫，赖着不走", "哈哈它看上你们了"],
  ["眼镜腿断了，拿胶带粘着呢", "看着也挺潮"],
  ["今天打了两个喷嚏，谁念叨我", "那肯定是我"],
  ["你说的那家{小店}我去了，排队老长", "是吧，火得很"],
  ["车位又被人占了，绕了三圈", "太烦了这种"],
  ["单位发了箱{水果}，吃不完", "真羡慕"],
];

const NOTE_LINES = [
  "今天主要是认人，没聊正事",
  "前台换人了，登记了半天",
  "他们食堂的{吃的}不错",
  "电梯坏了，爬楼爬得腿软",
  "名片又快发完了",
  "会议室冷得要命",
  "路上接了三个电话，嗓子哑了",
  "停车找了{数}分钟",
  "回来路上{天气}",
  "充电线落车上了",
  "{小名}很健谈，聊了半天钓鱼",
  "对面工地太吵，说话靠喊",
  "今天没带电脑，全靠手机记",
  "顺路买了{水果}",
  "饭随便对付了一口",
  "门口那家{小店}装修，灰大",
];

const WORDS: Record<string, string[]> = {
  天气: ["下大雨", "起大雾", "刮大风", "大太阳", "阴天", "飘毛毛雨"],
  吃的: ["红烧肉", "羊肉粉", "酸菜鱼", "饺子", "煲仔饭", "螺蛳粉", "烩面", "牛腩面"],
  地方: ["动物园", "海边", "科技馆", "老街", "湿地公园", "植物园"],
  动物: ["橘猫", "柴犬", "水獭", "企鹅", "小海豹"],
  小名: ["小王", "小朱", "小沈", "小孟", "小崔", "小邓"],
  小店: ["包子铺", "面馆", "奶茶店", "理发店", "水果店"],
  水果: ["橙子", "苹果", "冬枣", "柚子", "猕猴桃"],
  数: ["12", "15", "18", "20", "25", "30", "40"],
};

/** 固定种子的随机数：每个数都由上一个数算出来，所以同一个种子，每次结果都一样 */
function random(seed: number) {
  let n = (seed % 2147483646) + 1;
  const below = (max: number) => (n = (n * 48271) % 2147483647) % max;
  const between = (min: number, max: number) => min + below(max - min + 1);
  /** 从 list 里挑 count 个不重复的 */
  const some = <T>(list: readonly T[], count: number) => {
    const rest = [...list];
    return Array.from({ length: count }, () => rest.splice(below(rest.length), 1)[0]!);
  };
  /** 把 {吃的} 换成一样具体的东西 */
  const fill = (line: string) => line.replace(/\{(.+?)\}/g, (_, name: string) => some(WORDS[name]!, 1)[0]!);
  return { between, some, fill };
}
type Random = ReturnType<typeof random>;

/** 先加 8 小时再按 UTC 取，这样不受电脑时区影响 */
const beijing = (ms: number) => new Date(ms + 8 * 60 * MINUTE).toISOString().slice(0, 19) + "+08:00";
const clock = (time: string) => time.slice(11, 16);
const date = (time: string) => `${Number(time.slice(5, 7))} 月 ${Number(time.slice(8, 10))} 日`;

function chat(c: Case, start: number, r: Random, withKey: boolean) {
  const talks = r.some(SMALL_TALK, 3).map(talk => talk.map(r.fill));
  // 关键信息夹在中间，前后都是闲聊
  if (withKey) talks.splice(1, 0, [c.quote, "收到"]);

  let at = start;
  const lines = talks.flatMap(talk => talk.map((text, i) => {
    at += r.between(1, 3) * MINUTE;
    return `${clock(beijing(at))}　${i % 2 === 0 ? c.who : "林可"}\n${text}`;
  }));
  const time = beijing(at);
  const text = [`${date(time)}｜${c.who}（${c.org}）`, ...lines].join("\n\n");
  return { kind: "chat" as const, title: `微信：${c.who}`, by: null, time, text };
}

function note(c: Case, start: number, r: Random) {
  const time = beijing(start);
  const lines = r.some(NOTE_LINES, 5).map(r.fill);
  const text = [`${date(time)} ${clock(time)}　手机便签`, `从${c.org}回来`, ...lines].join("\n");
  return { kind: "note" as const, title: "手机便签", by: "林可", time, text };
}

export function makeBulk(seed = 20261218): { projects: Project[]; materials: BulkMaterial[] } {
  const r = random(seed);
  const projects = CASES.map(c => ({ id: c.projectId, name: c.org + c.job, code: `CT-262${c.no}` }));
  const materials = CASES.flatMap(c => {
    const keyDay = r.between(10, PER_PROJECT - 11);
    return Array.from({ length: PER_PROJECT }, (_, day): BulkMaterial => {
      const start = FIRST_DAY + day * DAY + r.between(0, 600) * MINUTE;
      const isNote = day % 5 === 4 && day !== keyDay;
      const body = isNote ? note(c, start, r) : chat(c, start, r, day === keyDay);
      return { id: `${c.projectId}-${String(day + 1).padStart(3, "0")}`, projectId: c.projectId, origin: "simulated", ...body };
    });
  });
  return { projects, materials };
}

/** 整理完以后，数一数 10 条里找到了哪几条。结论或它引用的原话里有那个独一无二的数才算，放错项目的不算 */
export function foundKeys(facts: Pick<Fact, "projectId" | "statement" | "quotes">[]): string[] {
  const isFound = (k: KeyInfo) => facts.some(f => {
    const words = [f.statement, ...f.quotes.map(q => q.text)].join("\n").replace(/[ ,]/g, "");
    return f.projectId === k.projectId && words.includes(k.mark);
  });
  return KEYS.filter(isFound).map(k => k.id);
}

/** 直接运行这个文件时才打印，被测试引用时不打印 */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (name: string) => process.argv.find(a => a.startsWith(`--${name}=`))?.split("=")[1];
  const bulk = makeBulk(option("seed") ? Number(option("seed")) : undefined);
  const length = bulk.materials.reduce((n, m) => n + m.text.length, 0);
  console.log(`${bulk.materials.length} 份，${bulk.projects.length} 个项目，平均每份 ${Math.round(length / bulk.materials.length)} 字`);
  for (const k of KEYS) console.log(`${k.id}  ${bulk.materials.find(m => m.text.includes(k.quote))?.id}  ${k.about}：${k.answer}`);
  const out = option("out");
  if (out) {
    writeFileSync(out, JSON.stringify({ ...bulk, keys: KEYS }, null, 1));
    console.log(`已存到 ${out}`);
  }
}
