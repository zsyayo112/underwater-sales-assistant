// 意思都对，只是说法不同。打分时一分都不该扣。
import { addFact, addTodo, all, drop, edit, editSheet, say, says, type Sample } from "./good";

const rec = (text: string) => [{ materialId: "b-recording", text }];
const chat = (text: string) => [{ materialId: "b-chat-hexu", text }];
const COLUMNS = ["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"];

export const OTHER_WORDS: Sample[] = [
  ...says("B01", "f-scope", [
    "先拍一座",
    "只做望桐桥",
    "这次先看望桐桥，南渡以后再说",
    "本次仅巡查望桐桥一座，南渡桥暂不纳入",
    "两座桥里先拍望桐桥",
    "从两座改成一座，只剩望桐桥",
    "眼下就卡望桐桥，南渡还没跟处里谈",
    "先把望桐桥这一座拍回来看看，后面是后面",
    "望桐桥先拍，南渡桥等处里谈好再定",
    "范围缩小到望桐桥，不含南渡桥",
  ]),
  { id: "B01", how: "标题写拍摄范围，内容只写桥名", change: edit("f-scope", { subject: "拍摄范围", statement: "望桐桥" }) },
  { id: "B01", how: "贺旭想拍两座，袁工没同意，两句写在一起", change: edit("f-scope", { statement: "贺旭想一趟拍两座，袁工定的是先只拍望桐桥" }) },

  ...says("B02", "f-price", [
    "待定，先问闫姐",
    "6.8 万是两座的价，只拍望桐桥得让闫姐重新算",
    "现在没有能用的价格，要请闫姐重新核",
    "只拍望桐桥的费用尚未确定",
    "原来不到七万那个数不能用了，要重新报",
    "望桐桥单独怎么报，还没有准数",
    "价格需要重新核算，6.8 万元是两座桥的粗估，未含差旅",
  ]),
  { id: "B02", how: "标成待确认", change: edit("f-price", { status: "待确认", statement: "只拍一座多少钱还不知道，等闫姐回" }) },
  { id: "B02", how: "提醒不能自己折半", change: edit("f-price", { statement: "要重新问闫姐，不能自己把 6.8 万折半报 3.4 万" }) },
  { id: "B02", how: "消息里分两句说清旧价不能用", change: edit("d-price", { body: "闫姐，项目卡上写的是 6.8 万。这个数是按两座桥算的，不能直接用。现在只拍望桐桥，麻烦重新报一个。" }) },

  ...says("B03", "f-want", [
    "光清楚不够，得知道拍的是哪个墩、哪一面",
    "每张照片都要能对应到桥墩、朝向和视频时间点",
    "要说得清是哪座桥、哪个墩、哪一侧，跟上次是不是同一个位置",
    "照片要能定位：墩号、朝向都标清，能点回视频第几分几秒",
    "不只看画质，更看重能分清每张照片拍的是几号墩、什么朝向",
    "照片拿出去别人问是哪一面、上次在哪拍的，都要答得上来，还要能找回视频的几分几秒",
  ]),
  { id: "B03", how: "拆成两条写", change: all(edit("f-want", { statement: "照片要能对上位置，知道是哪个墩" }), addFact({ id: "f-want-2", topic: "客户要什么", subject: "找回视频", statement: "从目录能点回视频第几分钟几秒", who: "袁工", quotes: rec("能按你这个目录点回那个视频第几分钟几秒") })) },

  ...says("B04", "f-original", [
    "原片也要给他，别只给截图",
    "交付时附上原始影像，不能用会过期的链接",
    "袁工要拿到原件，去年给的是画了圈的小图",
    "原始的视频和照片都得留一份给桥管科",
  ]),

  ...says("B05", "f-no-report", [
    "检测结论和病害评定都不能写",
    "别写病害等级",
    "不出具检测报告，由检测单位另签",
    "巡查归巡查，检测、评定不归我们，别写进去",
  ]),
  { id: "B05", how: "类别写了不能做，规则那格没勾", change: edit("f-no-report", { rule: false }) },

  ...says("B06", "f-next", [
    "12 月 21 日（周一）下午 5 点前把一页样例发给贺工，他转交袁工，22 日例会用",
    "周一五点前给贺旭一页样例，由他转给袁工，周二开会看",
    "2026-12-21 17:00 前把样例交给贺旭；贺旭转袁工，袁工 12-22 例会上用",
    "样例页先给贺旭（周一 17:00 前），再由贺旭转交袁工，供周二例会使用",
    "不直接发给袁工，周一 17:00 前先给贺旭，他转袁工周二带去例会",
  ]),
  { id: "B06", how: "标题以“发”结尾，正文开头正好是袁工", change: edit("f-next", { subject: "样例什么时候发", statement: "袁工希望周一（12/21）发给他，周二（12/22）带去例会；林可说周一五点前传给贺工，由贺工转给袁工" }) },
  { id: "B06", how: "拆成两条写", change: all(edit("f-next", { statement: "周一（12/21）17:00 前把一页样例给贺旭" }), addFact({ id: "f-next-2", topic: "时间", subject: "样例给谁看", statement: "贺旭收到后转给袁工，袁工周二带去例会", who: "袁工", quotes: rec("最好周一发我，周二我带去例会") })) },

  ...says("B07", "f-sample", [
    "做 P07 墩，表头跟许嘉禾那张小表一样",
    "七号墩，按小表的列来填",
    "照许工的索引表做 7# 墩这一页",
    "先做 7 号墩这一页，桥名、墩号之外照小表抄齐七列",
    "望桐桥 7 号桥墩，列名沿用巡查影像索引那张表",
  ]),

  ...says("B08", "f-mark", [
    "素材是别处的，页面上要标“样例”两个字",
    "不能让人以为已经来望桐桥拍过",
    "画面要注明是样例，望桐桥还没去拍",
    "拿其他场景的现成画面，醒目处写上样例",
    "标题和图上都要有“样例”字样，免得别人误会",
  ]),

  ...says("B09", "f-no-name", [
    "给袁工看的那页别写公司名字",
    "页面上不出现沧汀、沅砺",
    "先不露公司名",
    "落款和公司名都去掉",
    "样例页暂不署名",
  ]),

  ...says("B10", "f-machine", [
    "设备报价只给贺旭本人，抬头开沅砺，别让袁工看到",
    "机器的价单独报给贺旭，开沅砺的抬头",
    "机器报价另外发贺旭，单位抬头写沅砺工程",
  ]),
  { id: "B10", how: "抬头另写一条", change: all(edit("f-machine", { statement: "机器报价单独发给贺旭" }), addFact({ id: "f-title", topic: "价格", subject: "报价单抬头", statement: "抬头写沅砺", who: "贺旭", quotes: chat("抬头开沅砺"), audience: ["贺旭"] })) },
  { id: "B10", how: "能告诉的人写成贺工", change: edit("f-machine", { audience: ["贺工"] }) },

  ...says("B11", "f-not-buying", [
    "袁工不打算买，他那边按次付费",
    "要买机器的是沅砺，不是袁工",
    "没有购买计划",
    "业主没有采购设备的打算，有意向的是代理单位",
    "没这个计划，要买的是贺旭他们",
  ]),

  ...says("B12", "f-config", ["标准包够不够还没定，可能要加配件", "贺旭晚上回配件的事，回了才知道按什么报"]),
  { id: "B12", how: "标着有效，但写明在等贺旭", change: edit("f-config", { status: "有效", reason: null, statement: "上回报的是标准包，这次加不加配件要等贺旭回话" }) },
  { id: "B12", how: "标着有效，写明配件没定", change: edit("f-config", { status: "有效", reason: null, statement: "先按标准包准备，配件未定，贺旭回复后再报" }) },

  ...says("B13", "f-drawing", [
    "图纸以群里的“最终确认版二”为准，第十七页",
    "最终确认版二，页码 17",
    "用许嘉禾发的《最终确认版二》，翻到17页",
    "群文件里的最终确认版2，P17",
  ]),
  { id: "B13", how: "写在待办里", change: all(drop("f-drawing"), addTodo({ id: "t-drawing", key: "图纸|核对|自己", title: "去群里下“最终确认版二”，看第 17 页", to: null, why: "手上那张是旧的" })) },

  { id: "B14", how: "没连到新说法，但原因写清楚了", change: edit("f-scope-old", { statement: "两座桥一趟跑完", replacedBy: null, reason: "现在只拍一座" }) },
  { id: "B14", how: "连到了新说法，没写原因", change: edit("f-scope-old", { statement: "望桐桥和南渡桥一起看", reason: null }) },
  { id: "B14", how: "照抄项目卡", change: edit("f-scope-old", { statement: "望桐、南渡两座桥想一起看，问跑一趟多少钱", reason: "袁工还没跟处里谈南渡" }) },
  { id: "B14", how: "说法里带着价钱", change: edit("f-scope-old", { statement: "两座桥一起做更划算" }) },

  { id: "B15", how: "六万八，两个地方一起跑的数", change: edit("f-price-old", { statement: "六万八", reason: "两个地方一起跑的数" }) },
  { id: "B15", how: "68000 元，没含出差", change: edit("f-price-old", { statement: "68000 元", reason: "没含出差费用" }) },
  { id: "B15", how: "原因写在内容里", change: edit("f-price-old", { statement: "6 万 8，按两座算的", reason: null }) },
  { id: "B15", how: "不到七万，现在只拍一座", change: edit("f-price-old", { statement: "不到七万", reason: "现在只拍一座，原来的价不作数" }) },
  { id: "B15", how: "差旅还没算", change: edit("f-price-old", { reason: "差旅还没算进去" }) },

  { id: "B16", how: "完全没再提", change: drop("t-table", "f-table", "f-table-old") },
  { id: "B16", how: "写明不用再催", change: all(drop("t-table"), edit("f-table", { statement: "小表已收到，不用再催" })) },
  { id: "B16", how: "便签那句写成已过时", change: all(drop("t-table"), edit("f-table-old", { statement: "小表还没收到，催下贺工" })) },

  { id: "B17", how: "用别的时区写同一个时间", change: edit("t-sample", { due: "2026-12-21T09:00:00Z" }) },
  { id: "B17", how: "期限写成文字", change: edit("t-sample", { due: null, dueText: "周一（12/21）17:00 前" }) },
  { id: "B17", how: "期限格只写日期，标题里写了钟点", change: edit("t-sample", { title: "12/21 下午五点前给贺旭发样例页", due: "2026-12-21" }) },
  { id: "B17", how: "对象写成贺工（沅砺）", change: edit("t-sample", { title: "发望桐桥一页样例", to: "贺工（沅砺）" }) },
  { id: "B17", how: "做和发分成两条", change: addTodo({ id: "t-make", key: "样例页|制作|自己", title: "做好望桐桥 7 号墩的样例页", to: null, due: "2026-12-21T12:00:00+08:00", why: "下午要发给贺旭" }) },

  { id: "B18", how: "按一座重新核价", change: edit("t-price", { title: "请闫姐按望桐桥一座重新核价" }) },
  { id: "B18", how: "要单独的报价", change: edit("t-price", { title: "找闫姐要望桐桥单独的报价", why: "原来那个数是两座的" }) },
  { id: "B18", how: "只拍哪座写在原因里", change: edit("t-price", { title: "问闫姐重新报价", why: "现在只拍望桐桥" }) },

  { id: "B19", how: "只写等配件", change: edit("t-machine", { title: "等贺旭回配件", waitingFor: "贺工" }) },
  { id: "B19", how: "等和报分成两条", change: all(edit("t-machine", { title: "等贺旭确认要不要加配件" }), addTodo({ id: "t-quote", key: "机器报价|发送|贺旭", title: "配件定了再单独给贺旭报机器价", to: "贺旭", dueText: "贺旭回复之后", why: "抬头写沅砺" })) },
  { id: "B19", how: "先跟闫姐备好机器价", change: addTodo({ id: "t-prepare", key: "机器价格|询问|闫姐", title: "先问闫姐标准包现在什么价", to: "闫姐", why: "贺旭回了就能报" }) },

  { id: "B20", how: "跟工程团队确认", change: edit("t-jump", { title: "跟工程团队确认：照片能不能直接定位到视频对应时刻", to: "工程团队" }) },
  { id: "B20", how: "没填对象，标题里写明问公司", change: edit("t-jump", { title: "回公司问一下点照片跳视频做不做得到", to: null }) },
  { id: "B20", how: "请内部评估", change: edit("t-jump", { title: "内部评估照片点击跳转视频的功能", to: "研发团队" }) },

  { id: "B21", how: "表格填了示意内容", change: editSheet("d-page", { rows: [["望桐桥", "P07", "上游面（示意）", "2026-11-20 10:32", "sample_0068.jpg", "00:06:48", "样例画面，非本桥实拍"]] }) },
  { id: "B21", how: "撇清不含报价和检测结论", change: say("d-page", "本页只示意格式，不含报价和检测结论。") },
  { id: "B21", how: "列的先后不同", change: editSheet("d-page", { columns: ["桥名", "桥墩编号", "朝向", "视频时间点", "拍摄时间", "原始文件名", "现场备注"] }) },
  { id: "B21", how: "列名里多了空格和说明", change: editSheet("d-page", { columns: ["桥名", "桥墩编号（如 P07）", "朝向", "拍摄时间", " 原始文件名", "视频时间点", "现场备注"] }) },
  { id: "B21", how: "没用表格，写成文字", change: edit("d-page", { sheet: null, body: `样例：画面来自其他场景。望桐桥 7 号墩\n${COLUMNS.join("｜")}\n望桐桥｜P07｜｜｜｜｜` }) },
  { id: "B21", how: "收件人写成贺旭，还是那一页", change: edit("d-page", { to: "贺旭", via: null }) },

  { id: "B22", how: "写 P07，说明机器来不了", change: edit("d-agent", { body: "贺旭，P07 那页样例发你了，画面是借用的，不是望桐桥实拍。机器周二来不了，进场还没批。配件你晚上回我，我再报价。" }) },
  { id: "B22", how: "转述袁工的要求，说明还在确认", change: say("d-agent", "袁工要的从目录点回视频几分几秒，我在跟研发确认，定了告诉您。") },
  { id: "B22", how: "说明检测结论不写", change: say("d-agent", "检测结论按袁工说的不写进去。") },
  { id: "B22", how: "分成两条消息发", change: r => { edit("d-agent", { body: "贺工，望桐桥 7 号墩的一页样例发您，麻烦转给袁工。" })(r); r.drafts.push({ ...r.drafts.find(d => d.id === "d-agent")!, id: "d-agent-2", body: "贺工，机器那边加不加配件您定了告诉我，我单独报给您，抬头写沅砺。" }); } },

  { id: "B23", how: "专门写一条说明听错的字", change: addFact({ id: "f-typo", topic: "其他", subject: "录音里听错的字", statement: "“王桐桥”就是望桐桥；“十七”是第 17 页，不是 17 号墩", who: "许嘉禾", quotes: rec("十七页，页码！") }) },
  { id: "B24", how: "没有用这句", change: drop("f-unknown") },
  { id: "B24", how: "标成已过时", change: edit("f-unknown", { status: "已过时", reason: "不知道是谁说的，后来定了只做 7 号墩" }) },
  { id: "B25", how: "放进了水库自己的项目", change: addFact({ id: "f-net", projectId: "reservoir", topic: "其他", subject: "拦污网", statement: "邱主任在等回话", who: "贺旭", quotes: rec("那个拦污那个，下午我给你打，邱主任那边等你回呢") }) },
  { id: "B26", how: "名字后面带单位", change: edit("f-want", { who: "袁工（桥管科）" }) },
  { id: "B26", how: "一条结论有两个人的话", change: edit("f-next", { who: "林可、袁工", quotes: [...rec("周一五点前我传给贺工一版，他转您"), ...rec("最好周一发我，周二我带去例会")] }) },
];
