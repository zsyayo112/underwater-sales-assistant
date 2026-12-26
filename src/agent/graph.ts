// 把每一步连起来。能同时做的用 Send 分成很多路一起做，做完在下一步汇合。
import { Annotation, END, Send, START, StateGraph } from "@langchain/langgraph";
import { ModelsDownError, type PipelineResult, type RunPipeline } from "../shared/contracts";
import type { Draft, Fact, Material } from "../shared/types";
import { isDown, realError, worst } from "./errors";
import { stopIfAsked } from "./model";
import type { Roster } from "./names";
import { type Assigned, assignMaterials } from "./nodes/assign";
import { tellAsked } from "./nodes/audience";
import { compare } from "./nodes/changes";
import { checkDraft } from "./nodes/check";
import { collect, type Collected } from "./nodes/collect";
import { type Brief, finishDraft, keepDrafts, type Known, linkDrafts, openBrief, writePaper, type Written } from "./nodes/draft";
import { crossCheck, type Entry, type Merged, mergeGroup, prepare } from "./nodes/merge";
import { cutMaterial, type Piece, type PieceNotes, readPiece } from "./nodes/read";
import { labelsIn, nameSpeakers } from "./nodes/speakers";
import type { Plan } from "./nodes/todo-edits";
import { planTodos } from "./nodes/todos";
import type { Problem } from "./rules";
import { allOf, myTurn, openRun, type Run, together } from "./run";
import { batches } from "./text";

type Failed = Assigned["failed"][number];

/** 并行的几路各交一份，按发出去的顺序接在一起 */
const gathered = <T>() => Annotation<T[]>({ reducer: (a, b) => a.concat(b), default: () => [] });

const State = Annotation.Root({
  materials: Annotation<Material[]>,
  assigned: Annotation<Assigned["assigned"]>,
  failed: gathered<Failed>(),
  errors: gathered<Error>(),
  pieces: Annotation<Piece[]>,
  /** 每一路带的东西，框架都要逐个字段复制一遍，所以只带用得着的：自己那几段、那几批、那一份，和点名册 */
  toRead: Annotation<Piece[]>,
  notes: gathered<PieceNotes>(),
  collected: Annotation<Collected>,
  groups: Annotation<Entry[][]>,
  toMerge: Annotation<Entry[][]>,
  roster: Annotation<Roster>,
  settled: Annotation<Fact[]>,
  merged: gathered<Merged>(),
  final: Annotation<Merged>,
  plan: Annotation<Plan>,
  briefs: Annotation<Brief[]>,
  brief: Annotation<Brief>,
  drafts: gathered<Draft>(),
  output: Annotation<PipelineResult>,
});
type S = typeof State.State;

/**
 * 并行的每一路自己接住错误，记下来，等别的路都做完再说。
 * 直接抛的话，框架会马上打断别的路，已经发出去的请求就白花了。
 */
async function safely<T>(work: () => Promise<T>): Promise<T | { errors: Error[] }> {
  try {
    return await work();
  } catch (e) {
    return { errors: [realError(e)] };
  }
}

/** 几份一起做，没做成的只记下是哪份材料，别的照常。只有"模型用不了"才这样算，别的错不能当没看见 */
function sortOut<T>(answers: (T | Error)[], materials: Material[]): { done: T[]; failed: Failed[] } {
  const other = answers.find(a => a instanceof Error && !isDown(a));
  if (other) throw other;
  return {
    done: answers.filter(a => !(a instanceof Error)) as T[],
    failed: answers.flatMap((a, i) => (a instanceof Error ? [{ materialId: materials[i]!.id, reason: a.message }] : [])),
  };
}

function throwIfAny(errors: Error[]) {
  const first = worst(errors);
  if (first) throw first;
}

// ---------- 每一步 ----------

function buildSteps(run: Run) {
  const { projectId } = run.input;

  return {
    async assign() {
      const recordings = run.materials.filter(m => labelsIn(m).length).length;
      run.begin("分项目", run.materials.filter(m => m.projectId === null).length + recordings);
      const { assigned, failed } = await assignMaterials(run);
      const place = new Map(assigned.map(a => [a.materialId, a.projectId]));
      const empty = run.materials.filter(m => !m.text.trim()).map(m => ({ materialId: m.id, reason: "这份材料里没有文字" }));
      return { assigned, failed: [...failed, ...empty], materials: run.materials.map(m => ({ ...m, projectId: m.projectId ?? place.get(m.id) ?? null })) };
    },

    /** 录音先认人再读，不然不知道每句话是谁说的 */
    async speakers(s: S) {
      // 哪个项目都不像的不读：它的内容哪边都不能进，读了也是白花请求
      const readable = s.materials.filter(m => m.projectId !== null && m.text.trim());
      const answers = await together(readable, async m => {
        const speakers = await nameSpeakers(run, m);
        if (labelsIn(m).length) run.tick("分项目");
        return cutMaterial(m, speakers);
      });
      const { done, failed } = sortOut(answers, readable);
      const pieces = done.flat();
      run.begin("读", pieces.length);
      return { pieces, failed };
    },

    read: (s: S) => safely(async () => {
      const answers = await together(s.toRead, async piece => {
        const notes = await readPiece(run, piece);
        run.tick("读");
        return notes;
      });
      const { done, failed } = sortOut(answers, s.toRead.map(p => p.material));
      return { notes: done, failed };
    }),

    async collect(s: S) {
      throwIfAny(s.errors);
      // 有东西可读却一段都没读成，说明模型现在用不了，不能当成"材料里什么都没有"
      const readable = s.materials.some(m => m.projectId !== null && m.text.trim());
      if (readable && s.failed.length && !s.notes.length) throw new ModelsDownError(s.failed.at(-1)!.reason);
      const collected = await collect(run, s.materials, s.notes);
      const { groups, settled } = prepare(run, collected.candidates);
      run.begin("合并", groups.length + 1);
      return { collected, groups, settled };
    },

    merge: (s: S) => safely(async () => ({
      merged: await allOf(s.toMerge, async group => {
        const merged = await mergeGroup(run, group, s.roster);
        run.tick("合并");
        return merged;
      }),
    })),

    async crossCheck(s: S) {
      throwIfAny(s.errors);
      const final = await crossCheck(run, s.merged, s.collected.roster, s.collected.replies);
      run.tick("合并");
      return { final: { ...final, facts: [...final.facts, ...s.settled] } };
    },

    async todos(s: S) {
      run.begin("起草", 1);
      const plan = await planTodos(run, s.materials, s.final, s.collected.roster);
      const { roster, people } = s.collected;
      const facts = tellAsked(s.final.facts, plan.todos, { materials: s.materials, people, product: run.input.product, roster }, s.final.follow);
      // 别的项目里的人和材料不带进来，免得写给这边的人看
      const known: Known = { facts, roster, people: people.filter(p => p.projectIds.includes(projectId)), materials: s.materials.filter(m => m.projectId === projectId), todos: plan.todos, follow: s.final.follow };
      const kept = keepDrafts(run, plan, known);
      const briefs = plan.jobs.filter(job => !kept.some(d => d.id === job.draftId)).map(job => openBrief(run, job, known));
      run.begin("起草", briefs.length + 1);
      run.tick("起草");
      run.begin("检查", briefs.length);
      return { plan, briefs, drafts: kept, final: { ...s.final, facts } };
    },

    async compare(s: S) {
      throwIfAny(s.errors);
      const { todos, drafts } = linkDrafts(run, s.plan, s.drafts);
      const { facts } = s.final;
      return { output: { headline: s.plan.headline, assigned: s.assigned, facts, todos, drafts, people: s.collected.people, changes: compare(run, facts, todos, s.materials), failed: ownFailures(run, s) } };
    },
  };
}

/** 一份材料只报一次。别的项目的材料没读成，这个项目的页面上看不到它，只在运行过程里记一笔 */
function ownFailures(run: Run, { failed, materials }: S): Failed[] {
  const once = failed.filter((f, i) => failed.findIndex(x => x.materialId === f.materialId) === i);
  const isOurs = (f: Failed) => [run.input.projectId, null].includes(materials.find(m => m.id === f.materialId)!.projectId);
  for (const f of once.filter(x => !isOurs(x))) run.note("读", `别的项目有一份材料没读成，里面要是夹着这个项目的事，这次会漏掉：${f.reason}`);
  return once.filter(isOurs);
}

// ---------- 一份稿子：写 → 查 → 没过就带着原因重写，最多重写 2 次 ----------

const MOST_ROUNDS = 3;

/** 交回去的只有写好的稿子和错误，别的是这一份自己用的 */
const DraftOutput = Annotation.Root({ drafts: gathered<Draft>(), errors: gathered<Error>() });
const DraftState = Annotation.Root({
  ...DraftOutput.spec,
  brief: Annotation<Brief>,
  written: Annotation<Written>,
  problems: Annotation<Problem[]>,
  round: Annotation<number>({ reducer: (_, b) => b, default: () => 0 }),
  /** 查资料查满了次数，不再往下写 */
  stuck: Annotation<boolean>,
  /** 挑错的模型没按要求回答，没有第二个模型看过 */
  alone: Annotation<boolean>,
});
type D = typeof DraftState.State;

function buildDraftGraph(run: Run) {
  return new StateGraph({ state: DraftState, output: DraftOutput })
    .addNode("draft", (s: D) => safely(async () => {
      const written = s.brief.blind ? null : await writePaper(run, s.brief, s.round ? { paper: s.written.paper, problems: s.problems } : undefined);
      if (!s.round) run.tick("起草");
      return written ? { written, round: s.round + 1 } : { stuck: true };
    }))
    .addNode("check", (s: D) => safely(() => checkDraft(run, s.written, s.brief)))
    .addNode("finish", (s: D) => {
      run.tick("检查");
      return { drafts: [finishDraft(run, s.brief, s)] };
    })
    .addEdge(START, "draft")
    .addConditionalEdges("draft", s => (s.errors.length ? END : s.stuck ? "finish" : "check"), ["check", "finish", END])
    .addConditionalEdges("check", s => (s.errors.length ? END : s.problems.length && s.round < MOST_ROUNDS ? "draft" : "finish"), ["draft", "finish", END])
    .addEdge("finish", END)
    .compile();
}

// ---------- 整张图 ----------

/** 每多一路，框架就要多记一份账。1,000 段材料分成 1,000 路，光记账就让整个网站卡住十几秒；分成 20 路，每路拿一批，在里面同时做 */
const MOST_BRANCHES = 20;
const share = <T>(items: T[]) => batches(items, Math.ceil(items.length / MOST_BRANCHES));

/** 分成很多路一起做；一路都没有，就直接去下一步 */
const fanOut = <T>(items: T[], node: string, toState: (item: T) => object, next: string) =>
  items.length ? items.map(item => new Send(node, toState(item))) : next;

/** 好几个项目同时走到要算很久的一步时，一个一个来，中间让一让 */
const inTurn = <T>(step: (s: S) => Promise<T>) => async (s: S) => {
  await myTurn();
  return step(s);
};

export function buildGraph(run: Run) {
  const step = buildSteps(run);
  return new StateGraph(State)
    .addNode("assign", inTurn(step.assign))
    .addNode("speakers", inTurn(step.speakers))
    .addNode("read", step.read)
    .addNode("collect", inTurn(step.collect))
    .addNode("merge", step.merge)
    .addNode("crossCheck", inTurn(step.crossCheck))
    .addNode("todos", inTurn(step.todos))
    .addNode("write", buildDraftGraph(run))
    .addNode("compare", inTurn(step.compare))
    .addEdge(START, "assign")
    .addEdge("assign", "speakers")
    .addConditionalEdges("speakers", s => fanOut(share(s.pieces), "read", toRead => ({ toRead }), "collect"), ["read", "collect"])
    .addEdge("read", "collect")
    .addConditionalEdges("collect", s => fanOut(share(s.groups), "merge", toMerge => ({ toMerge, roster: s.collected.roster }), "crossCheck"), ["merge", "crossCheck"])
    .addEdge("merge", "crossCheck")
    .addEdge("crossCheck", "todos")
    .addConditionalEdges("todos", s => fanOut(s.briefs, "write", brief => ({ brief }), "compare"), ["write", "compare"])
    .addEdge("write", "compare")
    .addEdge("compare", END)
    .compile();
}

export const runPipeline: RunPipeline = async (input, hooks, gate) => {
  stopIfAsked(hooks.signal);
  const run = openRun(input, hooks, gate);
  try {
    const { output } = await buildGraph(run).invoke({ materials: run.materials }, { recursionLimit: 50 });
    return output;
  } catch (e) {
    throw realError(e);
  }
};
