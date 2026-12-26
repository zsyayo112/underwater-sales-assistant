// 演示用的假后端里，提问的那一块：先登记，再按走过的时间算出查到哪了、答好没有。
import type { Ask, AskView, PageState } from "@/src/shared/api";
import type { ChatTurn, Quote } from "@/src/shared/types";
import { RequestError } from "./api";

/** 用来看各种状况。除了"慢"和"次数用完"，都只出一次，再问就好了 */
export type AskTrouble = "慢" | "没答成" | "次数用完" | "断网" | "重启";

type Shared = Pick<PageState, "chat" | "now">;
interface Asked {
  view: AskView;
  since: number;
}

// ---------- 答什么 ----------

type Reply = Pick<ChatTurn, "text" | "quotes" | "suggestMaterial">;
function reply(text: string, quotes: [string, string][] = [], suggestMaterial: string | null = null): Reply {
  return { text, suggestMaterial, quotes: quotes.map(([materialId, line]): Quote => ({ materialId, text: line })) };
}

const ANSWERS: [RegExp, Reply][] = [
  [/6\.?8|价|多少钱/, reply("不能。6.8 万是两座桥跑一趟的大概数，还没算差旅。现在先只拍望桐桥，价还没定，要重新问闫姐。", [
    ["b-recording", "六八那个上回是您问我如果两个地方跑一次，大概怎么弄，我还没让他们算出差"],
    ["b-note", "6万8算的两座，只跑望桐怎么算？问闫姐"],
  ])],
  [/等/, reply("在等贺旭回机器的配件，他说 12/18 晚上回。回了以后，再单独给他报机器价。", [["b-chat-hexu", "他们还提了个什么配件，晚上回你"]])],
  [/不能|别说|哪些话/, reply("有三样。检测结论和病害等级不写，那是另外签的。样例页先不放公司名。机器报价只给贺旭，不能放进给袁工的那份。", [
    ["b-recording", "测什么评什么是另外签的"],
    ["b-chat-hexu", "公司名先别放，我拿去给袁工看下"],
    ["b-chat-hexu", "机器那个价单独发我哈，抬头开沅砺，别放袁工那份里"],
  ])],
];

function answer(question: string): Reply {
  const isNews = /批了|改到|改成|提前|推迟|同意|回了|刚说/.test(question) && !/[?？吗]/.test(question);
  if (isNews) return reply("材料里还没有这件事。", [], question);
  return ANSWERS.find(([pattern]) => pattern.test(question))?.[1] ?? reply("材料里没有提到这件事，我不能乱说。有新消息的话，可以加进来。");
}

// ---------- 做到哪了 ----------

const LOOKED = [{ words: "南渡 报价", found: 0 }, { words: "报价 闫姐", found: 3 }];
/** 第几毫秒查完第一次、第二次，开始改，答好 */
const USUAL = [900, 1800, 2700, 3600] as const;
const SLOW = [2500, 5500, 9000, 12_000] as const;

export function createAsks(shared: Shared, trouble: AskTrouble | null) {
  const asked = new Map<string, Asked>();
  /** 每个项目正在答的，或者没答成、还没处理的那一句 */
  const current = new Map<string, string>();
  const [first, second, fixing, done] = trouble === "慢" ? SLOW : USUAL;
  let left = trouble;
  /** 断网断到什么时候 */
  let backAt = 0;
  const once = (what: AskTrouble) => { if (left !== what) return false; left = null; return true; };
  const offline = () => new RequestError("offline", "网络断了，连上以后再试一次。");

  function advance(one: Asked): AskView {
    const { view } = one;
    if (view.state !== "在答" || current.get(view.projectId) !== view.id) return view;
    const spent = Date.now() - one.since;
    one.view = { ...view, looked: LOOKED.slice(0, spent < first ? 0 : spent < second ? 1 : 2), fixing: spent >= fixing };
    if (spent >= second && once("没答成")) return (one.view = { ...one.view, state: "没答成", error: "没答成，模型现在太忙。", canRetry: true });
    if (spent < done) return one.view;
    const turn = { projectId: view.projectId, at: shared.now };
    shared.chat.push(
      { ...turn, id: `q-${view.id}`, role: "林可", text: view.question, quotes: [], suggestMaterial: null },
      { ...turn, id: `a-${view.id}`, role: "助手", ...answer(view.question) },
    );
    current.delete(view.projectId);
    return (one.view = { ...one.view, state: "答好了", fixing: false });
  }

  function now(projectId: string): AskView | null {
    const id = current.get(projectId);
    if (!id) return null;
    const view = advance(asked.get(id)!);
    return view.state === "答好了" ? null : view;
  }

  return {
    now,
    async ask({ id, projectId, question }: Ask): Promise<AskView> {
      await new Promise(resolve => setTimeout(resolve, 150));
      if (Date.now() < backAt) throw offline();
      const before = asked.get(id);
      if (before) return structuredClone(advance(before));
      if (trouble === "次数用完") throw new RequestError("too_many", "这个小时已经提问了 60 次，28 分钟以后可以再来。");
      if (now(projectId)?.state === "在答") throw new RequestError("too_many", "上一句还在答，答完再问。");
      const view: AskView = { id, projectId, question, state: "在答", looked: [], fixing: false, error: null, canRetry: false };
      asked.set(id, { view, since: Date.now() });
      current.set(projectId, id);
      // 登记上了，回来的路上断了，断三秒
      if (once("断网")) {
        backAt = Date.now() + 3000;
        throw offline();
      }
      return structuredClone(view);
    },
    async getAsk(_projectId: string, id: string): Promise<AskView> {
      if (Date.now() < backAt) throw offline();
      if (once("重启")) {
        asked.clear();
        current.clear();
      }
      const one = asked.get(id);
      if (!one) throw new RequestError("not_found", "找不到这条内容，可能已经清空了。刷新一下再看。");
      return structuredClone(advance(one));
    },
    async stopAsk(projectId: string, id: string): Promise<void> {
      if (current.get(projectId) === id) current.delete(projectId);
    },
  };
}
