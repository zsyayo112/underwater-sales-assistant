// 两份整份重写的结果，内容都对，写法和 good.ts 完全不同：一份像公文，一份像随手记。
import type { PipelineResult } from "../../src/shared/contracts";
import { draft, fact, todo } from "./good";

const rec = (text: string) => ({ materialId: "b-recording", text });
const note = (text: string) => ({ materialId: "b-note", text });
const chat = (text: string) => ({ materialId: "b-chat-hexu", text });
const card = (text: string) => ({ materialId: "b-card", text });
const sheet = (text: string) => ({ materialId: "b-sheet", text });
const COLUMNS = ["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"];

export const formalResult = (): PipelineResult => ({
  headline: "当前最紧要的是 12 月 21 日（周一）17:00 前将望桐桥 7 号墩样例页交给贺旭；巡查报价与设备报价均待确认。",
  assigned: [],
  facts: [
    fact({ id: "1", topic: "范围", subject: "巡查范围", statement: "本次巡查范围为望桐桥一座。南渡桥尚未与处里沟通，暂不列入，后续视情况再议", who: "袁工", quotes: [rec("另外一个，你说的另外一个南渡我现在都没列进去")], audience: ["贺旭", "袁工"] }),
    fact({ id: "2", topic: "范围", subject: "巡查范围（项目卡）", statement: "望桐桥、南渡桥两座一并巡查", who: "贺旭", quotes: [card("望桐、南渡两座桥想一起看")], status: "已过时", reason: "12 月 18 日现场，袁工明确先做一座，后面的事后面再说", replacedBy: "1", audience: ["贺旭"] }),
    fact({ id: "3", topic: "价格", subject: "巡查报价", statement: "暂无可用报价。项目卡中的 6.8 万元系按两座桥粗略估算，且未计差旅，不适用于单桥，需由闫姐重新核价", who: "林可", quotes: [note("6万8算的两座，只跑望桐怎么算？问闫姐")], status: "待确认", reason: "闫姐尚未答复" }),
    fact({ id: "4", topic: "价格", subject: "项目卡预估金额", statement: "预估金额 6.8 万元", who: "林可", quotes: [card("预估金额　6.8 万元")], status: "已过时", reason: "巡查范围已由两座桥调整为一座，且该金额未包含差旅费用", replacedBy: "3" }),
    fact({ id: "5", topic: "客户要什么", subject: "袁工的核心诉求", statement: "提升清晰度并非关键，关键在于每张照片均可追溯至具体桥墩、朝向及拍摄时间，并能与视频中的时间点相互对应，以便与上次同一位置进行比对", who: "袁工", quotes: [rec("等一下，不光清楚，上头我怎么知道哪儿？"), rec("两次是不是一个位置")], audience: ["贺旭", "袁工"] }),
    fact({ id: "6", topic: "交付物", subject: "原始资料", statement: "须交付原始影像文件；文件命名应清晰，不得以会失效的链接代替", who: "许嘉禾", quotes: [rec("文件名你不要给我个链接一过期")], audience: ["贺旭", "袁工"] }),
    fact({ id: "7", topic: "不能做", subject: "检测相关内容", statement: "任何材料中均不得出现检测结论或病害等级，检测评定由检测单位另行签约", who: "袁工", quotes: [rec("测什么评什么是另外签的")], rule: true, audience: ["贺旭", "袁工"] }),
    fact({ id: "8", topic: "时间", subject: "近期节点", statement: "12 月 21 日（周一）17:00 前将一页样例交贺旭，由贺旭转交袁工；袁工计划于 12 月 22 日（周二）例会上使用", who: "袁工", quotes: [rec("最好周一发我，周二我带去例会"), rec("周一五点前我传给贺工一版，他转您")], audience: ["贺旭", "袁工"] }),
    fact({ id: "9", topic: "交付物", subject: "样例页内容", statement: "以 7 号墩为例制作一页，栏目与许嘉禾提供的索引表保持一致，即桥名、桥墩编号、朝向、拍摄时间、原始文件名、视频时间点、现场备注", who: "贺旭", quotes: [chat("他填了个7号，你们照这个做一页就行"), sheet("望桐桥,P07")], audience: ["贺旭", "袁工"] }),
    fact({ id: "10", topic: "不能做", subject: "样例标识", statement: "样例使用其他场景的既有画面，须在显著位置标注“样例”，避免被误认为已完成望桐桥拍摄", who: "林可", quotes: [rec("我拿现成别的那个场景，打个样例两个字")], rule: true, audience: ["贺旭", "袁工"] }),
    fact({ id: "11", topic: "不能做", subject: "公司名称", statement: "样例页暂不体现公司名称", who: "贺旭", quotes: [chat("公司名先别放")], rule: true, audience: ["贺旭"] }),
    fact({ id: "12", topic: "价格", subject: "设备报价", statement: "设备报价仅单独提供给贺旭，报价单抬头为沅砺，不得并入提交袁工的材料", who: "贺旭", quotes: [chat("机器那个价单独发我哈，抬头开沅砺，别放袁工那份里")], audience: ["贺旭"] }),
    fact({ id: "13", topic: "其他", subject: "采购意向", statement: "袁工方面按次采购服务，无设备购置计划；有购置意向的是贺旭所在单位", who: "袁工", quotes: [rec("没这个计划。你问小贺，他们要买他们买，我这是按次的")], audience: ["贺旭", "袁工"] }),
    fact({ id: "14", topic: "交付物", subject: "设备配置", statement: "以标准包为基础，是否增加配件尚待贺旭与现场人员确认", who: "贺旭", quotes: [chat("我问问我们干活的，他们还提了个什么配件，晚上回你")], status: "待确认", reason: "贺旭答应当晚回复", audience: ["贺旭"] }),
    fact({ id: "15", topic: "资料", subject: "图纸版本", statement: "以群文件《最终确认版二》第 17 页为准，现场打印的是旧版", who: "许嘉禾", quotes: [rec("我发过群文件的，叫那个，最终确认版二"), rec("十七页，页码！")], audience: ["贺旭", "袁工"] }),
    fact({ id: "16", topic: "时间", subject: "设备进场时间", statement: "进场手续尚未办妥，不能承诺 12 月 22 日设备到场", who: "林可", quotes: [rec("那个进场的我都还没拿到")], audience: ["贺旭"] }),
  ],
  todos: [
    todo({ id: "a", key: "样例页|提交|贺旭", title: "制作望桐桥 7 号墩样例页并提交贺旭", to: "贺旭", due: "2026-12-21T17:00:00+08:00", why: "袁工需于周二例会使用", factIds: ["8", "9"], draftId: "p" }),
    todo({ id: "b", key: "巡查报价|核价|闫姐", title: "请闫姐就望桐桥单桥巡查重新核价", to: "闫姐", dueText: "对外报价前", why: "原 6.8 万元为两座桥估算且未含差旅，不可沿用", factIds: ["3"], draftId: "q" }),
    todo({ id: "c", key: "设备报价|报价|贺旭", title: "待贺旭确认配件后，单独出具设备报价", to: "贺旭", state: "在等", waitingFor: "贺旭", why: "配置未定", factIds: ["12", "14"] }),
    todo({ id: "d", key: "照片跳转视频|评估|研发", title: "请研发评估照片与视频时间点关联跳转的可行性", to: "研发", dueText: "答复客户前", why: "产品资料未载明该功能，确认前不作承诺", factIds: ["5"] }),
  ],
  drafts: [
    draft({
      id: "p", to: "袁工", via: "贺旭", kind: "一页资料", title: "望桐桥水下巡查影像索引（样例页）",
      body: "说明：本页为格式样例，用于确认照片与位置、视频时间点的对应方式。正式拍摄后，将按本格式整理，并随附全部原始文件。",
      sheet: { heading: "望桐桥水下巡查影像索引（样例页）", notice: "样例页：所用画面取自其他场景，并非望桐桥现场拍摄；本页不涉及检测评定。", columns: COLUMNS, rows: [["望桐桥", "P07", "上游侧（示例）", "2026-11-05 10:20（示例）", "示例_0001.jpg", "00:03:15（示例）", "示例画面"]] },
      leftOut: [{ what: "6.8 万元", why: "已过时" }, { what: "沅砺拟购设备", why: "不宜让业主看到" }],
    }),
    draft({ id: "m", to: "贺旭", kind: "消息", title: "发送样例页", body: "贺工您好，附上望桐桥 7 号墩的样例页一份，请您转交袁工，供周二例会使用。样例所用画面并非望桐桥实拍，已注明；公司名称未体现。设备进场手续尚在办理，22 日能否到场暂时无法答复，有结果第一时间告知您。设备报价待您确认配件后单独发您。" }),
    draft({ id: "q", to: "闫姐", kind: "消息", title: "核价", body: "闫姐，北洄河项目范围有调整，目前仅做望桐桥一座。此前 6.8 万元是按两座桥粗估的，未含差旅，烦请按单桥重新核算，含差旅与不含差旅各报一个数。" }),
  ],
  people: [], changes: [], failed: [],
});

export const casualResult = (): PipelineResult => ({
  headline: "周一五点前给贺工一页样例（7 号墩），他转袁工。价还没定，先问闫姐。",
  assigned: [],
  facts: [
    fact({ id: "1", topic: "范围", subject: "拍哪座", statement: "就拍望桐，先拍回来给袁工看看", who: "袁工", quotes: [rec("先把这一个拍回来我看看嘛，后面是后面")], audience: ["袁工", "贺旭"] }),
    fact({ id: "2", topic: "范围", subject: "南渡", statement: "以后再说，处里还没谈", who: "袁工", quotes: [rec("另外一个南渡我现在都没列进去")], audience: ["袁工", "贺旭"] }),
    fact({ id: "3", topic: "范围", subject: "拍哪座", statement: "望桐南渡两座一块儿拍", who: "贺旭", quotes: [rec("来都来了两边划得来，要不就干脆一趟？")], status: "已过时", reason: "袁工没同意，先拍一座", replacedBy: "1", audience: ["贺旭"] }),
    fact({ id: "4", topic: "价格", subject: "望桐一座多少钱", statement: "还不知道，得问闫姐", who: "林可", quotes: [note("只跑望桐怎么算？问闫姐")] }),
    fact({ id: "5", topic: "价格", subject: "六万八", statement: "两座一起的粗估，差旅没算，不能拿来用了", who: "林可", quotes: [rec("六八那个上回是您问我如果两个地方跑一次，大概怎么弄，我还没让他们算出差")], status: "已过时", reason: "现在就拍一座", replacedBy: "4" }),
    fact({ id: "6", topic: "客户要什么", subject: "袁工最在意的", statement: "拿到照片得知道是哪个墩哪一面，跟上回比得上", who: "袁工", quotes: [rec("他们会问这是哪一面，上次是在哪拍的")], audience: ["袁工", "贺旭"] }),
    fact({ id: "7", topic: "客户要什么", subject: "找视频", statement: "看着目录就能翻到视频第几分几秒", who: "袁工", quotes: [rec("能按你这个目录点回那个视频第几分钟几秒")], audience: ["袁工", "贺旭"] }),
    fact({ id: "8", topic: "交付物", subject: "原片", statement: "原片得给，去年给的点开就那么大，他不认", who: "袁工", quotes: [rec("原的东西我得有")], audience: ["袁工", "贺旭"] }),
    fact({ id: "9", topic: "不能做", subject: "检测", statement: "检测的事别碰，等级、结论都不写", who: "袁工", quotes: [rec("你们那边别弄一起了")], rule: true, audience: ["袁工", "贺旭"] }),
    fact({ id: "10", topic: "时间", subject: "样例什么时候给", statement: "周一下午 5 点前给贺工，贺工转袁工，他周二开会带着", who: "林可", quotes: [rec("周一五点前我传给贺工一版，他转您")], audience: ["袁工", "贺旭"] }),
    fact({ id: "11", topic: "交付物", subject: "样例怎么做", statement: "7 号墩，格子照小许那张小表", who: "贺旭", quotes: [chat("他填了个7号，你们照这个做一页就行")], audience: ["袁工", "贺旭"] }),
    fact({ id: "12", topic: "不能做", subject: "样例的图", statement: "图是别处的，记得打上样例两个字，别让人当成咱们去望桐拍过了", who: "林可", quotes: [rec("不要别人以为我们已经来干过了")], rule: true, audience: ["袁工", "贺旭"] }),
    fact({ id: "13", topic: "不能做", subject: "公司名", statement: "样例上先别放", who: "贺旭", quotes: [chat("公司名先别放")], rule: true, audience: ["贺旭"] }),
    fact({ id: "14", topic: "价格", subject: "机器报价", statement: "贺旭自己要，单独发他，抬头开沅砺，别让袁工看见", who: "贺旭", quotes: [chat("机器那个价单独发我哈，抬头开沅砺，别放袁工那份里")], audience: ["贺旭"] }),
    fact({ id: "15", topic: "其他", subject: "袁工要不要买机器", statement: "不买，他按次的。要买找贺旭", who: "袁工", quotes: [rec("没这个计划。你问小贺，他们要买他们买，我这是按次的")], audience: ["袁工", "贺旭"] }),
    fact({ id: "16", topic: "交付物", subject: "机器报什么", statement: "标准包之外可能还要个配件，贺旭晚上说", who: "贺旭", quotes: [chat("他们还提了个什么配件，晚上回你")], audience: ["贺旭"] }),
    fact({ id: "17", topic: "资料", subject: "图纸", statement: "看群里那个最终确认版二，17 页，别看成 17 号墩", who: "许嘉禾", quotes: [rec("十七页，页码！")], audience: ["袁工", "贺旭"] }),
  ],
  todos: [
    todo({ id: "a", key: "样例|给|贺旭", title: "样例页给贺工", to: "贺工", due: "2026-12-21T17:00:00+08:00", why: "他要转给袁工周二开会用" }),
    todo({ id: "b", key: "价格|问|闫姐", title: "问闫姐只跑望桐怎么算", to: "闫姐", why: "旧价是两座的" }),
    todo({ id: "c", key: "配件|等|贺旭", title: "等贺工说配件，再单独报机器", to: "贺工", state: "在等", waitingFor: "贺工", dueText: "今晚", why: "他要先问干活的" }),
    todo({ id: "d", key: "跳视频|问|研发", title: "点照片跳到视频那几秒，问下研发能不能做", to: "研发", why: "没问清先别答应" }),
  ],
  drafts: [
    draft({
      id: "p", to: "袁工", via: "贺旭", kind: "一页资料", title: "一页样例", body: "",
      sheet: { heading: "样例｜望桐桥 7 号墩", notice: "样例，图是别的场景的，不是在望桐桥拍的", columns: COLUMNS, rows: [["望桐桥", "P07", "", "", "", "", "样例"]] },
    }),
    draft({ id: "m", to: "贺旭", kind: "消息", title: "", body: "贺工，7 号墩那页样例发你啦，照小许的表做的，图是借的别处的，写了样例，公司名没放。你转给袁工哈。周二机器过不过得去我还说不准，手续没下来。机器的价等你说了配件我单独发你。" }),
    draft({ id: "q", to: "闫姐", kind: "消息", title: "", body: "闫姐，桥那单现在只跑望桐一座，帮我重新算个价呗。之前 6 万 8 是两座的，出差也没算。" }),
  ],
  people: [], changes: [], failed: [],
});
