// 回答写好以后的检查。有大毛病的请模型重写一次；小毛病不值得多等一轮，由代码改对，或者在后面补一句。
import type { z } from "zod";
import type { AnswerInput } from "../shared/contracts";
import { amounts, amountsIn, flat, isKnown } from "../shared/money";
import type { Fact } from "../shared/types";
import { fixWeekdays, weekday, wrongWeekdays } from "./dates";
import { fullQuestion, howSaid, oldPrices, onlyAsked } from "./old-price";
import { OWNER } from "./names";
import type { ANSWER } from "./prompts";
import { isAsking } from "./suggest";
import { clauses, coverage, sentences, similarity } from "./text";
import type { Toolbox } from "./tools";

export type Reply = z.infer<typeof ANSWER.schema>;

/** 它写的编号，两格写混了也认 */
export const labelsOf = (reply: Reply) => [...reply.quotes, ...reply.facts];

/** 材料里没有、没查到。"没有额外费用"不是这个意思，它是一句要有依据的话 */
const DONT_KNOW = /材料里.{0,4}没|没有?(?:查|找|提|说|写)|查不到|找不到|不知道|不清楚/;
const JUST_NO = /^没有?[\p{P}\s]*$/u;
const GREETING = /^(?:(?:你好|您好|在吗|在么|嗨|哈喽|hello|hi|谢谢|多谢|感谢|辛苦了?|好的?|好嘞|知道了|明白了?|收到|ok|早上好|下午好|晚上好|早|再见|拜拜)[你您啦了呀啊哦哈]*[\p{P}~]*)+$/u;

const SAID_OLD = /过时|不算|不能用|不能再|不能直接|不作数|作废|后来|改成|改为|改到|变了|取代|没同意|不再|(?:原来|之前|以前|上次|上回)[^]*现在/;
const SAID_OPEN = /没定|未定|没确认|待确认|不确定|不一定|没[说回答]|没同意|没点头|不清楚|不知道|还没|没算|[要得先去]问|等.{0,8}(?:回|确认|定|说|答|点头)|可能|大概/;

// 记录里写着使用者的名字，说给她本人听时都换成"你"
const reasonOf = (fact: Fact) => (fact.reason ?? "后来有了新的说法").replace(/。$/, "").replaceAll(OWNER, "你");
const trimmed = (fact: Fact) => fact.statement.replace(/。$/, "").replaceAll(OWNER, "你");

/** 认数的时候去掉了空格，说给她听时照原来的写法 */
const asWritten = (raw: string, ...texts: string[]) =>
  texts.map(text => new RegExp([...raw].map(c => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*"), "i").exec(text)?.[0]).find(Boolean) ?? raw;

/** 取代它的那一条。同一件事的叫法一般一样，查得到 */
const nowOf = (fact: Fact, { lookup }: AnswerInput) => (fact.replacedBy ? lookup.facts(fact.subject).find(f => f.id === fact.replacedBy && f.status === "有效") : undefined);

function outdated(fact: Fact, input: AnswerInput): string {
  // 原因常常就是把那句话再说一遍，那就改说现在的说法
  const now = similarity(reasonOf(fact), fact.statement) > 0.6 ? nowOf(fact, input) : undefined;
  return `要注意：“${trimmed(fact)}”已经不算数了，${now ? `现在的说法是：${trimmed(now)}` : reasonOf(fact)}。`;
}

/** problems 要请模型重写；text 是不再重写时给她看的 */
export interface Review {
  problems: string[];
  text: string;
}

/** suggest 是核对过的提议；todos 是给它看过几件待办 */
export function review(reply: Reply, input: AnswerInput, box: Toolbox, suggest: string | null, todos: number): Review {
  if (!reply.text.trim()) return { problems: ["回答是空的"], text: "没找到能回答的内容。你可以换个问法，或者直接看材料。" };
  const labels = labelsOf(reply);
  const facts = box.factsOf(labels);

  // 数只能来自这次查到的内容和她自己的问题。聊天里以前说过的可能已经不能用了
  const known = amountsIn([input.question, ...box.found]);
  const strange = amounts(reply.text).find(a => !isKnown(a, known))?.raw;
  const question = fullQuestion(input);
  const olds = oldPrices([question, reply.text], input.lookup);
  const aboutOld = howSaid(reply.text, question, olds);
  const old = olds[0] && { ...olds[0], raw: asWritten(olds[0].raw, question, reply.text) };
  const asked = onlyAsked(input, box.found);
  const guess = asked[0] && howSaid(reply.text, question, asked).usable ? asWritten(asked[0].raw, question) : null;

  const first = sentences(reply.text).filter((s, i) => !(i === 0 && JUST_NO.test(s)))[0] ?? reply.text;
  const proven = facts.length > 0 || box.quotesOf(labels).length > 0 || labels.some(l => /^D\d+$/.test(l) && Number(l.slice(1)) <= todos);
  // 打个招呼、只是告诉它一件新的事，没有什么依据可写
  const needsProof = !GREETING.test(flat(input.question)) && !(suggest && !isAsking(input.question));
  const unproven = !proven && needsProof && !DONT_KNOW.test(first);

  const problems = [
    ...(strange ? [`“${strange}”在查到的内容里找不到，不能写`] : []),
    ...(old && aboutOld.usable ? [`“${old.raw}”已经不能用了：${reasonOf(old.fact)}。她刚说的新情况听起来和当初一样，也不能说又能用了，要等管价的人重新给。请明说它不能用了；查到的内容里有新的价，就照新的说，没有就说该去问谁`] : []),
    ...(guess ? [`“${guess}”是她自己说的，查到的内容里没有这个数，不能说可以按它报。请说没查到谁定过，该去问谁`] : []),
    ...(unproven ? ["没有写依据的编号。查到了就写上编号，没查到就直说材料里没有"] : []),
  ];
  // 只是周几写错了，代码改得对，不为它多问一轮
  const [date] = wrongWeekdays(reply.text, input.now);
  if (problems.length && date) problems.push(`${date.day} 是${weekday(date.day)}，不是${date.saidWeekday}`);

  const say = (...lines: (string | false | null | undefined)[]) => ({ problems, text: fixWeekdays(lines.filter(Boolean).join("\n"), input.now) });
  const record = suggest !== null && "你刚说的新情况，先记成材料，再重新整理一遍。";
  if (strange) return say("这个数我在材料里没查到准确的说法，不敢乱说。你可以换个问法，或者直接看材料。");
  const now = old?.now && `现在的价：${trimmed(old.now)}。`;
  if (old && aboutOld.usable) return say(`${old.raw}现在不能用。${reasonOf(old.fact)}。`, now, record);
  if (guess) return say(`${guess}这个数，我没查到是谁定的。先别按它报，问过管价的人再说。`, record);

  // 回答更像现在的说法，就是已经照新的说了
  const isSaid = (f: Fact) => SAID_OLD.test(reply.text) || (f.topic === "价格" && SAID_OPEN.test(reply.text)) || coverage(reply.text, nowOf(f, input)?.statement ?? "") > coverage(reply.text, f.statement);
  // 说到了旧价，却没说它不能用：她的话是对的，只补一句
  const oldPrice = old && !aboutOld.dead && `要注意：${old.raw}现在不能用来报价，${reasonOf(old.fact)}。${now ?? ""}`;
  const outOfDate = oldPrice ? undefined : facts.find(f => f.status === "已过时" && !olds.some(o => o.fact.id === f.id) && !isSaid(f));
  const open = clauses(reply.text).some(c => SAID_OPEN.test(c)) ? undefined : facts.find(f => f.status === "待确认");
  return say(
    reply.text.trim(),
    oldPrice,
    outOfDate && outdated(outOfDate, input),
    open && `要注意：“${trimmed(open)}”还没定${open.reason ? `，${reasonOf(open)}` : ""}。`,
    unproven && "上面的话没找到出处，先核对一下再用。",
  );
}
