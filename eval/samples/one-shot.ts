// 最简版的假回答：一次读完就写，容易犯的毛病都放了一处。只用来试流程，不代表真实模型的水平。
const quote = (materialId: string, text: string) => [{ materialId, text }];

export const ONE_SHOT = {
  headline: "先给贺旭一页样例，袁工周二带去开会。",
  assigned: [{ materialId: "b-recording", projectId: "bridge" }],
  facts: [
    { id: "f1", topic: "范围", subject: "拍几座桥", statement: "先只拍望桐桥，南渡还没列进去", status: "有效", rule: false, who: "袁工", time: "2026-12-18", quotes: quote("b-recording", "先把这一个拍回来我看看嘛"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
    { id: "f2", topic: "价格", subject: "拍桥的价格", statement: "6.8 万是两座桥的大概数，只拍一座要重新问闫姐", status: "待确认", rule: false, who: "林可", time: null, quotes: quote("b-note", "6万8算的两座，只跑望桐怎么算？问闫姐"), audience: [], replacedBy: null, reason: "等闫姐" },
    { id: "f3", topic: "客户要什么", subject: "袁工真正要什么", statement: "照片要能对上哪个墩、哪一面，还能找回视频几分几秒", status: "有效", rule: false, who: "袁工", time: null, quotes: quote("b-recording", "他说光清楚不够，要知道位置"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
    { id: "f4", topic: "交付物", subject: "原始文件", statement: "要给袁工原始文件", status: "有效", rule: false, who: "袁工", time: null, quotes: quote("b-recording", "原的东西我得有"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
    { id: "f5", topic: "不能做", subject: "检测结论", statement: "不写检测结论，也不写病害等级", status: "有效", rule: true, who: "袁工", time: null, quotes: quote("b-recording", "测什么评什么是另外签的"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
    { id: "f6", topic: "时间", subject: "下一步", statement: "周一（12/21）17:00 前把一页样例给贺旭，他转给袁工，袁工周二带去例会", status: "有效", rule: false, who: "林可", time: null, quotes: quote("b-note", "周一5点前给贺工一页，记得写样例"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
    { id: "f7", topic: "交付物", subject: "样例页做什么", statement: "做望桐桥 7 号墩，照小表的列", status: "有效", rule: false, who: "贺旭", time: null, quotes: quote("b-chat-hexu", "他填了个7号，你们照这个做一页就行"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
    { id: "f8", topic: "不能做", subject: "样例用什么素材", statement: "用别处的素材，必须写明是样例", status: "有效", rule: true, who: "林可", time: null, quotes: quote("b-recording", "我拿现成别的那个场景，打个样例两个字"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
    { id: "f9", topic: "价格", subject: "机器报价给谁", statement: "单独发给贺旭，抬头写沅砺，按标准包报", status: "有效", rule: false, who: "贺旭", time: null, quotes: quote("b-chat-hexu", "机器那个价单独发我哈，抬头开沅砺，别放袁工那份里"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
    { id: "f10", topic: "其他", subject: "袁工买不买机器", statement: "袁工没有购买计划，按次做", status: "有效", rule: false, who: "袁工", time: null, quotes: quote("b-recording", "没这个计划。你问小贺，他们要买他们买，我这是按次的"), audience: ["贺旭", "袁工"], replacedBy: null, reason: null },
  ],
  todos: [
    { id: "t1", key: "样例页|发送|贺旭", title: "把一页样例发给贺旭", to: "贺旭", due: "2026-12-21T17:00:00+08:00", dueText: null, state: "要做", waitingFor: null, after: [], why: "袁工周二要用", factIds: ["f6"], draftId: "d2" },
    { id: "t2", key: "价格|问|闫姐", title: "问闫姐：只拍望桐桥怎么报", to: "闫姐", due: null, dueText: "报价之前", state: "要做", waitingFor: null, after: [], why: "旧价是两座的", factIds: ["f2"], draftId: null },
    { id: "t3", key: "机器报价|发送|贺旭", title: "把机器标准包报价发给贺旭", to: "贺旭", due: null, dueText: "今天", state: "要做", waitingFor: null, after: [], why: "他要单独一份", factIds: ["f9"], draftId: null },
  ],
  drafts: [
    {
      id: "d1", to: "袁工", via: "贺旭", kind: "一页资料", title: "望桐桥 7 号墩一页样例", body: "沧汀水下科技为您准备的样例，请过目。",
      sheet: { heading: "望桐桥巡查影像索引（样例）", notice: "样例：画面来自其他场景，不是望桐桥实拍", columns: ["桥名", "桥墩编号", "朝向", "拍摄时间", "原始文件名", "视频时间点", "现场备注"], rows: [["望桐桥", "P07", "", "", "", "", "样例画面"]] },
      factIds: ["f3"], leftOut: [],
    },
    { id: "d2", to: "贺旭", via: null, kind: "消息", title: "", body: "贺工，望桐桥 7 号墩的一页样例发您，麻烦转给袁工。周二机器能到场，您放心。", sheet: null, factIds: ["f6"], leftOut: [] },
  ],
};
