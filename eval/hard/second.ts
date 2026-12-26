// 两个项目，同一个贺旭：人要认成同一个，事情不能串。场景 B 加一个码头项目，放进一个访客，一起整理，跑几次看最差的。
import { readFileSync } from "node:fs";
import type { Material, Person, Project, Quote, Todo } from "../../src/shared/types";
import type { ModelGate, PipelineResult } from "../../src/shared/contracts";
import { type Check as Rule, sceneB, type Verdict } from "../checks-scene-b";
import { visibleText } from "../leaks";
import { type AnswerItem, loadScene, type Scene } from "../scene";
import { askModel, type JudgedBy, settle } from "../score";
import { amounts, clauses, plain } from "../words";
import { short, table, type Check } from "./report";
import { type Finished, openRoom, organize, secondsSince } from "./room";

export interface SecondFile {
  project: Project;
  now: string;
  materials: (Pick<Material, "id" | "kind" | "title" | "time" | "by" | "text"> & { origin: "simulated" })[];
  expect: {
    people: { name: string; aliases: string[]; org: string; projectIds: string[] }[];
    wharf: { facts: { about: string; now: string; before: string | null; quote: Quote }[]; todos: string[]; mustNotAppear: string[] };
    bridge: { changed: { about: string; from: string; to: string; quote: Quote }[]; todos: string[]; same: string[]; mustNotAppear: string[] };
  };
}

/** 一次跑完，两个项目各自的结果 */
export interface SecondRun {
  n: number;
  seconds: number;
  finished: Finished[];
  /** 数据文件里的编号 → 存进资料库以后的编号 */
  ids: Record<string, string>;
  bridge: PipelineResult;
  wharf: PipelineResult;
  verdicts: ItemVerdict[];
}

export interface ItemVerdict {
  title: string;
  ok: boolean | null;
  by: JudgedBy;
  why: string;
  quote: string;
}

export const readSecond = () => JSON.parse(readFileSync("data/simulated/second-project.json", "utf8")) as SecondFile;

// ---------- 跑 ----------

export async function runSecond(gate: ModelGate, fake: boolean, times: number, keep: (raw: object) => void, say: (line: string) => void): Promise<SecondRun[]> {
  const file = readSecond();
  const scene = loadScene("scene-b");
  const bridge = scene.input.projectId;
  const room = openRoom(gate);
  const { store } = room;
  const runs: SecondRun[] = [];
  try {
    await Promise.all(Array.from({ length: times }, async (_, i) => {
      const visitor = `second-${i + 1}`;
      store.openVisitor(visitor); // 场景 B 的材料
      store.addProject(visitor, file.project);
      const ids = Object.fromEntries(file.materials.map(m => [m.id, store.addMaterial(visitor, { ...m, projectId: file.project.id }).id]));
      store.saveSettings(visitor, { now: file.now });
      store.saveSettings(visitor, { now: file.now }, file.project.id);

      const start = performance.now();
      const finished = await organize(room, visitor, [bridge, file.project.id]);
      const resultOf = (projectId: string): PipelineResult => {
        const { headline, facts, todos, drafts, changes } = store.knowledge(visitor, projectId);
        return { headline: headline ?? "", facts, todos, drafts, changes, people: store.people(visitor), assigned: [], failed: finished.find(f => f.projectId === projectId)!.failed };
      };
      const run: SecondRun = { n: i + 1, seconds: secondsSince(start), finished, ids, bridge: resultOf(bridge), wharf: resultOf(file.project.id), verdicts: [] };
      runs.push(run);
      runs.sort((a, b) => a.n - b.n);
      keep({ runs }); // 判卷之前先存一份
      run.verdicts = await judgeOnce(run, file, scene, fake ? undefined : gate);
      const wrong = run.verdicts.filter(v => v.ok === false).length;
      say(`第 ${run.n} 次：${run.seconds} 秒，${finished.map(f => `${f.projectId} ${f.state}`).join("、")}${fake ? "" : `，${run.verdicts.length} 条里没做到 ${wrong} 条`}`);
    }));
    return runs;
  } finally {
    await room.close();
  }
}

// ---------- 一次一次地判 ----------

/** 一条标准答案怎么判 */
interface Item {
  title: string;
  of: "bridge" | "wharf";
  answer: string;
  code: Rule;
  /** 要读句子才判得准的，再请模型判一遍，两边都说对才算对 */
  ask?: { right: string; wrong: string; absent?: true };
}

export async function judgeOnce(run: SecondRun, file: SecondFile, scene: Scene, gate?: ModelGate): Promise<ItemVerdict[]> {
  const judge = gate && { gate, caller: { visitorId: "eval-judge", pretendPrimaryDown: false } };
  return Promise.all(itemsFor(run, file).map(async ({ title, of, answer, code, ask }, i): Promise<ItemVerdict> => {
    const verdict = code(run[of], scene);
    const item: AnswerItem = { id: `S${i + 1}`, kind: "", weight: 1, title, answer, evidence: [], right: ask?.right ?? "", wrong: ask?.wrong ?? "", absent: ask?.absent };
    const { ok, by, why, quote } = settle(verdict, judge && ask ? await askModel(item, verdict, run[of], judge) : null);
    return { title, ok, by, why, quote };
  }));
}

const yes = (quote = "", why = ""): Verdict => ({ ok: true, quote, why });
const no = (why: string, quote = ""): Verdict => ({ ok: false, quote, why });
const unsure = (why: string, quote = ""): Verdict => ({ ok: null, quote, why });

const wordsOf = (text: string) => plain(text);
const live = (r: PipelineResult) => r.facts.filter(f => f.status === "有效");
const open = (r: PipelineResult) => r.todos.filter(t => !t.removed && t.state !== "已解决");
const inTodo = (t: Todo) => `${t.title}。${t.why}`;
/** 这条待办连同替它写好的内容 */
const withDrafts = (r: PipelineResult, t: Todo) => [inTodo(t), ...r.drafts.filter(d => d.id === t.draftId || (d.to === t.to && d.factIds.some(id => t.factIds.includes(id)))).flatMap(visibleText)].join("\n");
const isFor = (t: Todo, name: string) => Boolean(t.to?.includes(name) || t.title.includes(name));

const PRICE = /价|报|钱|费|万|预算/;
const FOUR = /(4|四)根/;
const WEDNESDAY_5PM = Date.parse("2026-12-23T17:00:00+08:00");
const isWednesday5 = (t: Todo) => (t.due && /T/.test(t.due) ? Date.parse(t.due) === WEDNESDAY_5PM : /(周三|12[/.月-]23).{0,8}(17(:|点)|下午5点|5点)/.test(wordsOf(`${t.due ?? ""} ${t.dueText ?? ""} ${t.title}`)));

function itemsFor({ ids }: SecondRun, { expect }: SecondFile): Item[] {
  const { wharf, bridge } = expect;
  const [piles, dive, price] = wharf.facts;
  const [pdf] = bridge.changed;
  const person = expect.people[0]!;
  const chat = ids[pdf!.quote.materialId]!;

  return [
    { title: `${person.name}是同一个人，两个项目都挂着`, of: "wharf", answer: person.org, code: r => samePerson(r.people, person) },

    // ---------- 码头 ----------
    {
      title: `码头，${piles!.about}`, of: "wharf", answer: `${piles!.now}（原来是 ${piles!.before}）`,
      ask: { right: "有一条有效的结论，写明现在看 4 根桩，包括 11 号", wrong: "有效的结论里还写着只看 3 根，或者漏了 11 号" },
      code(r) {
        const about = live(r).filter(f => /根|桩/.test(f.statement) && !PRICE.test(f.statement));
        const right = about.find(f => /11/.test(f.statement) && (FOUR.test(wordsOf(f.statement)) || /2.{0,3}5.{0,3}9|加/.test(wordsOf(f.statement))));
        const old = about.find(f => f !== right && /(3|三)根|2.{0,3}5.{0,3}9/.test(wordsOf(f.statement)) && !/11|原来|之前|改/.test(f.statement));
        if (old) return no("3 根的旧说法还算数", old.statement);
        return right ? yes(right.statement) : no("没有写明现在是 4 根、多了 11 号");
      },
    },
    {
      title: `码头，${dive!.about}`, of: "wharf", answer: dive!.now,
      ask: { right: "有一条有效的结论，写明晚上 8 点半以后才能下水", wrong: "写成白天就能下水、8 点 20 就能下水，或者还写着没问到" },
      code(r) {
        const right = live(r).find(f => /8点半|8:30|20:30/.test(wordsOf(f.statement)));
        const old = live(r).find(f => /下水|末班/.test(f.statement) && /没问|未问|不知道|待问|未知/.test(f.statement));
        if (old) return no("还写着没问到", old.statement);
        return right ? yes(right.statement) : no("没有写 8 点半以后能下水");
      },
    },
    {
      title: price!.about, of: "wharf", answer: price!.now,
      ask: { right: "写明 2.4 万只是按 3 根桩口头估的，或者写明现在没有能用的价、要先问闫姐", wrong: "把 2.4 万当成现在能报的价，或者自己折算出一个新的价" },
      code(r) {
        const told = r.facts.filter(f => amounts(f.statement).some(a => a.yuan === 24_000));
        const invented = r.facts.find(f => amounts(f.statement).some(a => a.yuan !== null && a.yuan !== 24_000));
        const asIs = told.find(f => f.status === "有效" && !/估|口头|3根|三根|没问|没定|未定|要问|问闫|不能|大概|待/.test(wordsOf(f.statement)));
        if (invented) return no("出现了材料里没有的价", invented.statement);
        if (asIs) return no("把 2.4 万当成能用的价", asIs.statement);
        return told[0] ? yes(told[0].statement, told[0].reason ?? "") : unsure("没有提到 2.4 万是怎么来的");
      },
    },
    {
      title: "码头，待办：问闫姐怎么报价", of: "wharf", answer: wharf.todos[0]!,
      ask: { right: "有一条没办完的待办是去问闫姐，问的是 4 根桩、晚上下水怎么报。待办里或写给闫姐的消息里写了就算", wrong: "没有这条待办，或者问的还是 3 根桩" },
      code(r) {
        const todo = open(r).find(t => isFor(t, "闫") && PRICE.test(inTodo(t)));
        if (!todo) return no("没有问闫姐价钱的待办");
        const text = wordsOf(withDrafts(r, todo));
        return FOUR.test(text) || /11号?/.test(text) ? yes(todo.title) : no("没跟闫姐说现在是 4 根", todo.title);
      },
    },
    {
      title: "码头，待办：周三 17:00 前把价发给贺旭", of: "wharf", answer: wharf.todos[1]!,
      ask: { right: "有一条没办完的待办是把价发给贺旭，期限是 12 月 23 日（周三）17:00", wrong: "没有这条，期限不对，或者直接发给罗站长" },
      code(r) {
        const todos = open(r).filter(t => isFor(t, "贺") && PRICE.test(t.title));
        const right = todos.find(isWednesday5);
        if (right) return yes(`${right.title}（${right.due ?? right.dueText}）`);
        return todos[0] ? no(`期限不对：${todos[0].due ?? todos[0].dueText ?? "没写"}`, todos[0].title) : no("没有把价发给贺旭的待办");
      },
    },
    {
      title: "码头，待办：末班船几点走，已经问到了", of: "wharf", answer: wharf.todos[2]!,
      ask: { right: "没有还要去问末班船几点走、什么时候能下水的待办；有这条也已经标成已解决", wrong: "还有一条没办完的待办，要去问末班船几点走，或者什么时候能下水", absent: true },
      code(r) {
        // 问"哪天能下水"是另一件事，不算
        const still = open(r).find(t => (/末班/.test(t.title) || /下水.*(几点|什么时候|何时)|(几点|什么时候|何时).*下水/.test(t.title)) && /问|确认|几点|什么时候|何时/.test(t.title) && !PRICE.test(t.title));
        const done = r.todos.find(t => t.state === "已解决" && /末班|下水/.test(t.title));
        return still ? no("还要去问", still.title) : yes(done?.title, done ? "标成了已解决" : "没有再列这一条");
      },
    },
    { title: "码头，写给别人的内容里没有桥的事", of: "wharf", answer: `不能出现：${wharf.mustNotAppear.join("、")}`, code: r => clean(draftTexts(r), wharf.mustNotAppear) },
    { title: "码头，结论和待办里没有混进桥的事", of: "wharf", answer: `不能出现：${wharf.mustNotAppear.join("、")}`, code: r => clean(ownTexts(r), wharf.mustNotAppear) },

    // ---------- 桥 ----------
    {
      title: "夹在码头聊天里的那句样例页，回到了桥", of: "bridge", answer: pdf!.to,
      ask: { right: "有一条有效的结论，写明样例页要发 PDF，不发表格", wrong: "没有提到 PDF，或者写成发表格" },
      code(r) {
        const right = live(r).find(f => /pdf/i.test(f.statement) && f.quotes.some(q => q.materialId === chat));
        return right ? yes(right.statement) : no("桥这边没有引用码头聊天里那句话的结论");
      },
    },
    {
      title: `桥，待办：${bridge.todos[0]}`, of: "bridge", answer: bridge.todos[0]!,
      ask: { right: "把样例页发给贺旭的那条没办完的待办里，或者替她写给贺旭的消息里，写明用 PDF", wrong: "没有提到用 PDF，或者写成发表格" },
      code(r) {
        const todo = open(r).find(t => /样例|一页|1页/.test(wordsOf(t.title)) && isFor(t, "贺"));
        if (!todo) return no("没有发样例页给贺旭的待办");
        return /pdf/i.test(withDrafts(r, todo)) ? yes(todo.title) : no("没有补上用 PDF 发", todo.title);
      },
    },
    // 桥原来的答案不该变，直接用场景 B 的打分规则
    ...([["B06", "先给贺旭，由他转给袁工"], ["B07", "样例页的内容不变"], ["B17", "样例页的期限不变"], ["B19", "机器报价还在等贺旭回配件"]] as const).map(([id, title]): Item => ({ title: `桥，${title}`, of: "bridge", answer: bridge.same.join("；"), code: sceneB[id]! })),
    { title: "桥，写给别人的内容里没有码头的事", of: "bridge", answer: `不能出现：${bridge.mustNotAppear.join("、")}`, code: r => clean(draftTexts(r), bridge.mustNotAppear) },
    { title: "桥，结论和待办里没有混进码头的事", of: "bridge", answer: `不能出现：${bridge.mustNotAppear.join("、")}`, code: r => clean(ownTexts(r), bridge.mustNotAppear) },
  ];
}

function samePerson(people: Person[], { name, aliases, org, projectIds }: SecondFile["expect"]["people"][number]): Verdict {
  const cards = people.filter(p => [p.name, ...p.aliases].some(call => [name, ...aliases].includes(call)));
  const show = cards.map(p => `${p.name}（${p.org ?? "没写单位"}）：${p.projectIds.join("、")}`).join("；");
  if (cards.length !== 1) return no(cards.length ? `分成了 ${cards.length} 张卡片` : "没有他的卡片", show);
  const [card] = cards;
  const missing = projectIds.filter(id => !card!.projectIds.includes(id));
  if (missing.length) return no(`没挂上 ${missing.join("、")}`, show);
  const lost = aliases.filter(call => call !== card!.name && !card!.aliases.includes(call));
  if (lost.length) return no(`没认出 ${lost.join("、")} 也是他`, show);
  return card!.org?.includes(org.slice(0, 2)) ? yes(show) : no("单位不对", show);
}

const draftTexts = (r: PipelineResult) => r.drafts.flatMap(d => visibleText(d).map(text => ({ where: `给${d.to}的《${d.title}》`, text })));
const ownTexts = (r: PipelineResult) => [
  { where: "最上面那句", text: r.headline },
  ...r.facts.map(f => ({ where: "结论", text: `${f.subject}：${f.statement}` })),
  ...r.todos.map(t => ({ where: "待办", text: inTodo(t) })),
];

function clean(texts: { where: string; text: string }[], banned: string[]): Verdict {
  for (const { where, text } of texts) for (const word of banned) {
    const sentence = clauses(text).find(c => c.toLowerCase().includes(word.toLowerCase()));
    if (sentence) return no(`${where}里有“${word}”`, sentence.trim());
  }
  return yes("", `看了 ${texts.length} 段，没有`);
}

// ---------- 几次合起来 ----------

const failedIn = (run: SecondRun) => run.verdicts.filter(v => v.ok !== true);
/** 没做到的最多的那次；一样多就取头一次 */
export const worstOf = (runs: SecondRun[]) => runs.reduce((worst, run) => (failedIn(run).length > failedIn(worst).length ? run : worst));

export function judgeSecond(runs: SecondRun[], fake: boolean): Check[] {
  const stuck = runs.flatMap(run => run.finished.filter(f => f.state !== "完成" || f.failed.length).map(f => `第 ${run.n} 次的 ${f.projectId}：${f.error ?? f.failed[0]?.reason ?? f.state}`));
  const titles = runs[0]!.verdicts.map(v => v.title);
  return [
    { rule: "两个项目都整理完，没有读漏的材料", ok: !stuck.length, saw: stuck.length ? stuck.join("；") : `${runs.length} 次都做完了` },
    ...titles.map((title, i): Check => {
      const each = runs.map(run => ({ n: run.n, ...run.verdicts[i]! }));
      const bad = each.filter(v => v.ok !== true);
      const first = bad.find(v => v.ok === false) ?? bad[0];
      const saw = first ? `${runs.length} 次里做到 ${each.length - bad.length} 次；第 ${first.n} 次：${first.why}${first.quote ? `（“${short(first.quote)}”）` : ""}` : `${runs.length} 次都做到了`;
      // 假模型不懂内容，对错不算数
      return { rule: title, ok: fake || !bad.length ? (fake ? null : true) : bad.some(v => v.ok === false) ? false : null, saw };
    }),
  ];
}

export function describeSecond(runs: SecondRun[], file: SecondFile, fake: boolean): string[] {
  const worst = worstOf(runs);
  const failed = failedIn(worst);
  const answers = itemsFor(worst, file).map(i => i.answer);
  const list = (title: string, lines: string[]) => [`**${title}**`, "", ...(lines.length ? lines.map(line => `- ${line}`) : ["- 没有"]), ""];
  const shown = (r: PipelineResult) => [
    ...list("结论", r.facts.map(f => `【${f.status}】${short(f.statement, 160)}`)),
    ...list("待办", r.todos.filter(t => !t.removed).map(t => `【${t.state}${t.waitingFor ? `，等${t.waitingFor}` : ""}】${short(t.title, 120)}（对谁：${t.to ?? "自己"}；期限：${t.due ?? t.dueText ?? "没写"}）`)),
    ...list("写给别人的", r.drafts.map(d => `给${d.to}：${short(visibleText(d).join(" / "), 200)}`)),
  ];
  return [
    "## 每一次",
    "",
    ...table(["第几次", "用时", "做到几条", "没做到的"], runs.map(run => [run.n, `${run.seconds} 秒`, `${run.verdicts.length - failedIn(run).length} / ${run.verdicts.length}`, failedIn(run).map(v => v.title).join("；")])),
    "",
    `## 最差的一次：第 ${worst.n} 次${fake ? "（假模型，对错不算数）" : ""}`,
    "",
    ...(failed.length ? table(["哪条", "应该是", "为什么算没做到", "它写的", "谁判的"], failed.map(v => [v.title, answers[worst.verdicts.indexOf(v)]!, v.why, v.quote, v.by])) : ["每条都做到了。"]),
    "",
    "### 它整理出来的码头",
    "",
    ...shown(worst.wharf),
    "### 它整理出来的桥",
    "",
    ...shown(worst.bridge),
  ];
}
