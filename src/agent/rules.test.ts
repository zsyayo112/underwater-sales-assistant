// 代码检查用的规则和小工具。例子都是编的，和三个场景无关。
import { describe, expect, test } from "vitest";
import type { Fact } from "../shared/types";
import { calendar, dayOf, datesIn, fixWeekdays, lineTimes, nearestYear, showTime, stamp, tidyTime, weekday } from "./dates";
import { amounts, talksPrice } from "../shared/money";
import { OWNER, peopleCards, realRole, Roster, typedCalls } from "./names";
import { checkPaper, type CheckInput, fitTable, openCheck, type Paper, removeLeaks } from "./rules";
import { findQuote, linesOf } from "./text";

const fact = (statement: string, more: Partial<Fact> = {}): Fact => ({
  id: statement, projectId: "p", topic: "其他", subject: "某件事", statement, status: "有效", rule: false, who: "周工", time: "2026-01-05T09:00:00+08:00",
  quotes: [{ materialId: "m", text: statement }], audience: ["周工"], replacedBy: null, reason: null, confirmedByUser: false, ...more,
});
const paper = (body: string, more: Partial<Paper> = {}): Paper => ({ title: "", body, sheet: null, ...more });
const listOf = (more: Partial<CheckInput> = {}) => openCheck({
  allowed: [fact("先检查东段的堤")], hidden: [fact("整条堤一起做的价是 3.5 万元，没算路费", { subject: "检查的价格" })],
  product: "标准包有主机和照明", table: null, bannedNames: [], today: "2026-01-05", due: null, ...more,
});
const whys = (body: string, more: Partial<CheckInput> = {}) => checkPaper(paper(body), listOf(more)).map(p => p.why);

describe("认出钱", () => {
  test.each([
    ["报价 3.5 万", 35_000], ["三万五", 35_000], ["3 万 5", 35_000], ["三万五千块", 35_000], ["35,000", 35_000], ["一共 35000 元", 35_000], ["3.5w", 35_000],
    ["叁万伍仟元", 35_000], ["不到四万", 40_000], ["两万出头", 20_000], ["３．５ 万", 35_000], ["3.5\n万", 35_000], ["35k", 35_000], ["¥800", 800], ["八百块", 800],
    ["价格三千五", 3_500], ["好几万", null], ["五位数", null], ["打九折", null], ["1.2 亿", 120_000_000],
    ["三万五一套", 35_000], ["三万五千一套", 35_000], ["三万五里面还要买灯", 35_000], ["三万五千里包含路费", 35_000], ["二十万里还要买船", 200_000],
    ["三万五人民币", 35_000], ["35000 人民币", 35_000], ["3.5 万行不行", 35_000], ["三万五行吗", 35_000], ["三万五年底付清", 35_000], ["三万五条件是先付一半", 35_000], ["三万五次日到账", 35_000],
  ])("%s", (text, yuan) => expect(amounts(text)).toMatchObject([{ yuan }]));

  test.each(["8 号墩", "拍了 480 张", "第 17 页", "4k 画面", "千万别碰", "一块去吧", "1200 万像素", "2026 年", "1/5（周一）17:00", "两块屏", "3 台机器", "视频 00:12:30", "第一万零二十帧", "三万六千帧", "两万四千像素", "两万人看过", "三万行数据", "1200 条记录", "两万次", "1920×1080 的画面，报价另算", "报价单里写 3840 × 2160", "1920x1080 的预算还没定"])("%s：不是钱", text => {
    expect(amounts(text)).toEqual([]);
  });

  test("没有数字也算在说价钱；“贵单位”“评价”不算", () => {
    expect(["这个价先别说", "预算不多", "能便宜点吗", "差旅谁出"].every(talksPrice)).toBe(true);
    expect(["贵单位的评价", "很有价值"].some(talksPrice)).toBe(false);
  });
});

test("人的身份：材料里写着的才算；把一句话、把名字当成身份的，空着", () => {
  const text = "业主单位　某某水务局　周工（运行科）\n周工那边等你回呢\n我是孔立新";
  expect(realRole("运行科", text, ["周工"])).toBe("运行科");
  expect(realRole(" 运行 科 ", text, ["周工"])).toBe("运行 科");
  expect(realRole("等林可回话", text, ["周工"])).toBeNull();
  expect(realRole("孔立新", text, ["孔工", "孔立新"])).toBeNull();
  expect(realRole(null, text, ["周工"])).toBeNull();
});

describe("稿子里漏了价", () => {
  test.each(["一共 3.5 万", "一共 35000 元", "大概三万五", "叁万伍仟元整", "不到四万就能做", "上回三五那个数还能谈", "D02三五那个", "按 3.5 报给您", "小几万吧", "一共 3.5\n万", "价钱好商量", "给您打个九折"])("%s", body => {
    expect(checkPaper(paper(body), listOf()).some(p => p.leak)).toBe(true);
  });

  test("表格、标题里藏着价，一样查得出来", () => {
    const sheet = { heading: "照片目录", notice: "", columns: ["名称", "备注"], rows: [["东段", "三万五"]] };
    expect(checkPaper(paper("", { sheet }), listOf())[0]).toMatchObject({ sentence: "东段 三万五", leak: true });
    expect(checkPaper(paper("", { title: "3.5 万的方案" }), listOf())[0]!.leak).toBe(true);
  });

  test("他能看的记录里有这个数，换个写法也可以写；差一点都不行", () => {
    const allowed = [fact("只做东段 2.1 万元，可以告诉周工", { subject: "检查的价格" })];
    expect(whys("只做东段是 21000 元。", { allowed })).toEqual([]);
    expect(whys("只做东段是两万一。", { allowed })).toEqual([]);
    expect(whys("只做东段是 2.2 万。", { allowed })).toHaveLength(1);
    expect(whys("只做东段是 2.1 万，整条是 3.5 万。", { allowed })).toHaveLength(1);
  });

  test("去问公司里管价的同事，“报价”两个字可以说；没让他看的数还是不行", () => {
    expect(whys("两段一起做怎么报价？", { setsPrice: true })).toEqual([]);
    expect(whys("两段一起做怎么报价？")).toHaveLength(1);
    expect(whys("整条是 3.5 万，对吗？", { setsPrice: true })).toHaveLength(1);
  });
});

describe("别的不该写的", () => {
  test("把他看不到的事换个说法写出来", () => {
    const hidden = [fact("郑老师他们想自己买一台机器", { subject: "谁要买机器" })];
    expect(whys("对了，郑老师那边想自己买一台机器。", { hidden })).toEqual(["说到了“谁要买机器”，这件事他现在不该看到"]);
    expect(whys("先检查东段的堤，照片都会编好号。", { hidden })).toEqual([]);
  });

  test("说好了先不写公司名", () => {
    expect(whys("由青禾负责拍摄。", { bannedNames: ["青禾"] })[0]).toContain("青禾");
    expect(whys("由 青 禾 负责拍摄。", { bannedNames: ["青禾"] })).toHaveLength(1);
  });

  test("东西和消息一起发的，不能写哪天前发；单独的消息、说的是以前发过的，不管", () => {
    const why = "东西和这条消息是一起发的，要写“发你了”，不要写哪天前发、做好了再发";
    for (const body of ["样品说明我周五前发你。", "样品说明做好了发给您。"]) expect(whys(body, { sentAlong: true })).toEqual([why]);
    for (const body of ["样品说明发你了。", "照你之前发你同事的那份做的。", "样品说明发你了，周五前给我回话就行。"]) expect(whys(body, { sentAlong: true })).toEqual([]);
    expect(whys("样品说明我周五前发你。")).toEqual([]);
  });

  test("日期要有依据，周几要对得上", () => {
    const allowed = [fact("周三（1/7）之前交")];
    expect(whys("1/7（周三）之前给您。", { allowed })).toEqual([]);
    expect(whys("1/7（周四）之前给您。", { allowed })).toEqual(["2026-01-07 是周三，不是周四"]);
    expect(whys("1/9 之前给您。", { allowed })).toEqual(["“1/9”这个日期没有依据"]);
  });

  const table = { title: "目录.xlsx", columns: ["名称", "编号", "照片时间"], rows: [["东段", "D02", ""]] };

  test("表格的列一个都不能少，格子里不能编", () => {
    const check = (columns: string[], row: string[]) => checkPaper(paper("", { sheet: { heading: "", notice: "", columns, rows: [row] } }), listOf({ table })).map(p => p.why);
    expect(check(table.columns, ["东段", "D02", ""])).toEqual([]);
    expect(check(["名称", "编号"], ["东段", "D02"])[0]).toContain("“照片时间”没有照抄");
    expect(check(["名称", "编号", "拍摄时间"], ["东段", "D02", ""])[0]).toContain("“照片时间”没有照抄");
    expect(check(table.columns, ["东段", "D02", "上午十点一刻"])[0]).toContain("没有依据");
    expect(whys("见附件", { table })[0]).toContain("少了表格");
  });

  test("最后交出去的表格，列和原来的一样，每行格子数也一样；对不上的那一列留空", () => {
    const sheet = { heading: "目录", notice: "", columns: ["编号", "名称", "时间"], rows: [["D02", "东段"], ["D03", "西段", "上午", "多出来的"]] };
    expect(fitTable(sheet, table)).toEqual({ ...sheet, columns: table.columns, rows: [["东段", "D02", ""], ["西段", "D03", ""]] });
    expect([fitTable(sheet, null), fitTable(null, table)]).toEqual([null, null]);
  });

  test("改不掉的由代码拿掉，别的句子留着", () => {
    const safe = removeLeaks(paper("先检查东段。一共三万五。照片会编好号。"), listOf());
    expect(safe.body).toBe("先检查东段。照片会编好号。");
    expect(removeLeaks(paper("一共三\n万五"), listOf()).body).not.toMatch(/三|万|五/);
  });
});

describe("日期都按北京时间", () => {
  test("和电脑的时区无关", () => {
    expect(stamp(Date.UTC(2026, 0, 4, 17))).toBe("2026-01-05T01:00:00+08:00");
    expect(dayOf("2026-01-04T17:00:00Z")).toBe("2026-01-05");
    expect(showTime("2026-01-05T09:05:00+08:00")).toBe("1/5 周一 09:05");
    expect([tidyTime("2026-01-05"), tidyTime("2026-01-05T17:00:00"), tidyTime("下周")]).toEqual(["2026-01-05", "2026-01-05T17:00:00+08:00", null]);
    expect(calendar("2025-12-31", 2)).toBe("2025-12-31 周三，2026-01-01 周四");
  });

  test("年底说的 1 月是明年", () => {
    expect(nearestYear(1, 4, "2025-12-30")).toBe("2026-01-04");
    expect(datesIn("1月4日（星期天）前，或者二十二号周四", "2025-12-30")).toMatchObject([{ day: "2026-01-04", saidWeekday: "周日" }, { saidWeekday: "周四" }]);
    expect(weekday("2026-01-04")).toBe("周日");
  });

  test("只有写明几月几号的，周几错了才改；墩号、分不清的、用顿号隔开的，一个字都不动", () => {
    for (const today of ["2026-01-05", "2026-01-12", "2025-12-26"]) for (const text of [
      "先做 8 号，周一 5 点前发", "周一、8 号墩那页要先给", "7 号、周一都行", "照 9 号，周一给", "22 号周五", "周二、1/8 都行", "周一，1/6（周二）两天",
    ]) expect(fixWeekdays(text, today), `${today} ${text}`).toBe(text);
    expect(fixWeekdays("1/8（周五）前给，1 月 9 日 周四再看，周一（1/6）也行", "2026-01-05")).toBe("1/8（周四）前给，1 月 9 日 周五再看，周二（1/6）也行");
  });

  test("聊天里每句话有自己的时间；录音里的分秒不是钟点", () => {
    expect(lineTimes(["1 月 5 日｜周工", "", "09:15　周工", "好", "1 月 6 日", "周工 10:00", "行"], "2026-01-06T10:00:00+08:00")).toEqual([
      "2026-01-05", "2026-01-05", "2026-01-05T09:15:00+08:00", "2026-01-05T09:15:00+08:00", "2026-01-06T10:00:00+08:00", "2026-01-06T10:00:00+08:00", "2026-01-06T10:00:00+08:00",
    ]);
  });
});

describe("核对原话", () => {
  const text = "周工说，先看 东段；\n西段以后再说。";
  test("忽略空格标点也能找到，返回的是原文那一段", () => {
    expect(findQuote(text, "先看东段")).toBe("先看 东段");
    expect(findQuote(text, "先看东段，西段以后再说")).toBe("先看 东段；\n西段以后再说");
    expect(findQuote(text, "周工说……西段以后再说")).toBe("周工说，先看 东段；\n西段以后再说");
    expect(findQuote(text, "先看南段")).toBeNull();
  });
  test("一整段没换行的长文字，也能切开", () => {
    expect(linesOf("这一句有十个字左右。".repeat(100)).length).toBeGreaterThan(2);
  });
});

describe("同一个人的不同叫法", () => {
  test("同姓的只有一个，就是同一个人；有两个，标成拿不准", () => {
    const one = new Roster(["周明远", "周工", "小周", "周总"]);
    expect(["周工", "小周", "周总"].map(c => one.nameOf(c))).toEqual(["周明远", "周明远", "周明远"]);
    const two = new Roster(["周明远", "周立", "周工"]);
    expect([two.nameOf("周工"), two.isSure("周工"), two.isSure("周立")]).toEqual(["周工", false, true]);
  });

  test("没有全名时用“姓加职务”；使用者改过的叫法最优先", () => {
    expect(new Roster(["小孔", "孔工"]).nameOf("小孔")).toBe("孔工");
    const card = { id: "1", name: "孔令", aliases: ["孔工"], org: null, role: null, projectIds: ["p"], quotes: [{ materialId: "m", text: "孔工来电" }], sure: true };
    const typed = typedCalls([card]);
    expect([...typed.keys()]).toEqual(["孔令"]);
    expect(new Roster(["孔工", "小孔"], () => true, typed).nameOf("小孔")).toBe("孔令");
  });

  test("使用者自己不算在别人里", () => expect(new Roster([]).nameOf(OWNER)).toBe(OWNER));

  test("卡片上的身份不能是他自己的名字：这样写的跳过，用下一个；一个都没有就空着", () => {
    const said = (call: string, role: string | null) => ({ call, org: null, role, quote: { materialId: "m", text: `${call}来电` } });
    const role = (first: string | null, second: string | null) => peopleCards("p", [said("周工", first), said("周明远", second)], new Roster(["周明远", "周工"]), [], () => false).map(p => [p.name, p.role]);
    expect(role("周明远", null)).toEqual([["周明远", null]]);
    expect(role("周明远", "运行科")).toEqual([["周明远", "运行科"]]);
    expect(role(null, "周工")).toEqual([["周明远", null]]);
  });
});
