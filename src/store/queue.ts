// 任务排队。谁在排队、谁在跑、谁在做，都以数据库里的 job 表为准，所以换个进程也能接上。
// 内存里只记这个进程手上正在跑的几个。
import { randomUUID } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import { StoppedError, type Job, type PipelineHooks, type Queue } from "../shared/contracts";
import type { RunState, RunStep, RunView } from "../shared/types";
import { NotFoundError, openItems } from "./items";
import { isStopped, nextInLine, openPieces, type Limits, type Run } from "./pieces";
import { atomic, openDb } from "./tables";
import { beijing } from "./time";

/** total 和 perVisitor 管两件事：同时跑几个任务，同时做几小块 */
export interface QueueOptions extends Limits {
  /** 排队的有这么多了，就先不收 */
  maxWaiting: number;
  /** 多久报到一次，顺便看看有没有新任务 */
  heartbeatMs: number;
  /** 多久没报到就算没人管，别的进程可以接手 */
  staleMs: number;
  /** 示例材料预先跑好的小块，由 scripts/prerun.ts 生成 */
  preparedFile: string;
}

const usual = (): QueueOptions => ({
  total: Number(process.env.MODEL_MAX) || 100,
  perVisitor: Number(process.env.MODEL_MAX_PER_VISITOR) || 20,
  maxWaiting: 200,
  heartbeatMs: 1_000,
  staleMs: 15_000,
  preparedFile: "data/prerun/scene-b.pieces.json",
});

interface JobRow {
  id: string;
  visitor: string;
  project: string;
  seq: number;
  state: RunState;
  started: number | null;
  finished: number | null;
  step: RunStep | null;
  done: number;
  total: number;
  error: string | null;
  failed: string;
}

/** 手上正在跑的一次整理。ended 在它完全结束、在途的都存好以后才兑现 */
interface Running extends Run {
  ended: Promise<void>;
}

type Work = (job: Job) => Promise<void>;

/** 同一个项目一次只跑一个任务，所以按"访客 + 项目"认 */
const laneOf = ({ visitor, project }: { visitor: string; project: string }) => JSON.stringify([visitor, project]);

export function openQueue(path: string, options: Partial<QueueOptions> = {}): Queue & { close(): void } {
  const opts = { ...usual(), ...options };
  const db = openDb(path);
  const sql = prepare(db);
  const items = openItems(db);
  const me = randomUUID(); // 不用进程号：在容器里每次都可能是 1
  const running = new Map<string, Running>();
  const pieces = openPieces(db, me, opts, opts.heartbeatMs, opts.preparedFile, stillOn);
  /** 没开始干活，或者正在收尾时是 null */
  let work: Work | null = null;
  let lastTick = 0;

  // ---------- 干活 ----------

  /** 还归我做、她也没点停止，才往下走。每次都看一眼数据库，这样别的进程点的停止也马上管用 */
  function stillOn(run: Run): boolean {
    if (!run.stop.signal.aborted && !sql.mine.get(run.id, me)) halt(run);
    return !run.stop.signal.aborted;
  }

  /** 不再开始新的一块；在途的不打断 */
  function halt(run: Run): void {
    run.stop.abort(new StoppedError("整理停了"));
    pieces.cancel(run);
  }

  /** 还有名额，就从队伍里往外叫 */
  function pump(): void {
    while (work && running.size < opts.total) {
      const queued = (sql.ready.all() as unknown as JobRow[]).filter(job => !running.has(laneOf(job)));
      const next = nextInLine(queued, [...running.values()], opts);
      if (!next) return;
      launch(next, work);
    }
  }

  function launch({ id, visitor, project }: JobRow, doWork: Work): void {
    // 都按现在的重新记：排队期间加的材料，这次会一起读
    const mine = sql.claim.run({ id, me, now: Date.now(), input: items.inputs(visitor), ...items.basis(visitor) }).changes;
    if (!mine) return; // 别的进程先拿走了
    const run: Running = { id, visitor, project, stop: new AbortController(), ended: Promise.resolve() };
    running.set(laneOf(run), run);
    run.ended = carryOut(run, doWork).catch(error => console.error("整理的状态没存进去", error));
  }

  async function carryOut(run: Run, doWork: Work): Promise<void> {
    const job: Job = { runId: run.id, visitorId: run.visitor, projectId: run.project, hooks: hooksFor(run) };
    const failure = await Promise.resolve(job).then(doWork).then(() => null, error => ({ error }));
    halt(run); // 流程已经结束，没开始的块不再开始
    await pieces.settled(run); // 在途的存好才算完，免得接着跑时又做一遍
    try {
      if (!failure) sql.complete.run({ id: run.id, me, now: Date.now() });
      else if (!work) sql.handBack.run({ id: run.id, me }); // 程序要关了，不是任务出错
      else if (isStopped(failure.error)) sql.stopped.run({ id: run.id, me });
      else sql.broken.run({ id: run.id, me, now: Date.now(), error: String((failure.error as Error)?.message ?? failure.error) });
    } finally {
      running.delete(laneOf(run));
      pump();
    }
  }

  function hooksFor(run: Run): PipelineHooks {
    return {
      signal: run.stop.signal,
      once(key, make) {
        const result = pieces.once(run, key, make);
        result.catch(() => {}); // 流程先失败退出时，剩下的块没人等，也不能让整个进程崩掉
        return result;
      },
      progress: ({ step, done, total }) => void sql.progress.run(step, done, total, run.id, me),
      log: entry => void sql.log.run(run.id, JSON.stringify(entry)),
    };
  }

  /** 报到；没人管的任务放回队伍；手上被停掉的、被接走的，停下来 */
  function tick(): void {
    const now = Date.now();
    sql.beat.run(me, now);
    // 我刚开工，或者自己也卡了好一会儿（例如电脑睡着又醒了），这时说别人没报到不可靠。先等他们一轮
    if (now - lastTick < opts.staleMs / 2) sql.bury.run(now - opts.staleMs);
    lastTick = now;
    sql.takeBack.run({ me, inHand: JSON.stringify([...running.values()].map(run => run.id)) });
    for (const run of running.values()) stillOn(run);
    pump();
  }

  // ---------- 给页面看 ----------

  function find(visitor: string, id: string): RunView | null {
    const job = sql.one.get(id, visitor) as unknown as JobRow | undefined;
    if (!job) return null;
    const { project, seq, state, step, done, total, started, finished, error } = job;
    return {
      id, projectId: project, state, step, done, total, error,
      ahead: state === "排队" ? Number(sql.ahead.get({ visitor, project, seq })?.count) : 0,
      startedAt: started === null ? null : beijing(started),
      finishedAt: finished === null ? null : beijing(finished),
      failed: JSON.parse(job.failed) as RunView["failed"],
      log: sql.logs.all(id).map(row => JSON.parse(row.body as string)),
    };
  }

  function mustFind(visitor: string, id: string): RunView {
    const view = find(visitor, id);
    if (!view) throw new NotFoundError();
    return view;
  }

  return {
    enqueue(visitor, project) {
      type Answer = { id: string; reused: boolean } | { full: true; waiting: number };
      const answer = atomic(db, (): Answer => {
        const input = items.inputs(visitor);
        const same = sql.same.get({ visitor, project, input });
        if (same) return { id: same.id as string, reused: true };
        const waiting = Number(sql.waiting.get()?.count);
        if (waiting >= opts.maxWaiting) return { full: true, waiting };
        const id = randomUUID();
        sql.add.run({ id, visitor, project, input });
        return { id, reused: false };
      });
      if ("full" in answer) return answer;
      pump();
      return { run: mustFind(visitor, answer.id), reused: answer.reused };
    },
    stop(visitor, runId) {
      sql.stop.run({ visitor, id: runId });
      for (const run of running.values()) if (run.visitor === visitor) stillOn(run);
      pump();
      return mustFind(visitor, runId);
    },
    resume(visitor, runId) {
      sql.requeue.run(runId, visitor);
      pump();
      return mustFind(visitor, runId);
    },
    get: find,
    latest(visitor, project) {
      const last = sql.latest.get(visitor, project);
      return last ? find(visitor, last.id as string) : null;
    },
    start(doWork) {
      if (work) throw new Error("已经在干活了");
      work = doWork;
      tick();
      const timer = setInterval(() => {
        try {
          tick();
        } catch (error) {
          console.error("这次报到没成功，下次再试", error);
        }
      }, opts.heartbeatMs).unref();
      return async () => {
        work = null; // 不接新任务
        const mine = [...running.values()];
        mine.forEach(halt);
        await Promise.all(mine.map(run => run.ended)); // 在途的存好，任务放回队伍，别的进程马上能接
        clearInterval(timer);
        sql.leave.run(me);
      };
    },
    close: () => db.close(),
  };
}

function prepare(db: DatabaseSync) {
  return {
    // ---------- 收下、停止、接着跑 ----------
    same: db.prepare(`
      select id from job where visitor = $visitor and project = $project and input = $input and state in ('排队', '在跑')
      order by seq desc limit 1`),
    waiting: db.prepare("select count(*) as count from job where state = '排队'"),
    add: db.prepare(`
      insert into job(id, visitor, project, input, state, seq)
      values($id, $visitor, $project, $input, '排队', (select coalesce(max(seq), 0) + 1 from job))`),
    stop: db.prepare(`
      update job set state = '停了' where visitor = $visitor and state in ('排队', '在跑')
        and project = (select project from job where id = $id and visitor = $visitor)`),
    // 重新排到最后
    requeue: db.prepare(`
      update job set state = '排队', owner = null, error = null, finished = null, seq = (select max(seq) + 1 from job)
      where id = ? and visitor = ? and state in ('停了', '出错')`),

    // ---------- 开始和结束 ----------
    // 同一个项目有任务在跑，后面的先不叫
    ready: db.prepare(`
      select * from job where state = '排队' and not exists (
        select 1 from job as other where other.visitor = job.visitor and other.project = job.project and other.state = '在跑')
      order by seq`),
    claim: db.prepare(`
      update job set state = '在跑', owner = $me, started = $now, input = $input, materials = $materials, edits = $edits
      where id = $id and state = '排队' and not exists (
        select 1 from job as other where other.visitor = job.visitor and other.project = job.project and other.state = '在跑')`),
    mine: db.prepare("select 1 from job where id = ? and owner = ? and state = '在跑'"),
    // 点了停止以后还是做完了，也算完成
    complete: db.prepare("update job set state = '完成', finished = $now, error = null, owner = null where id = $id and owner = $me"),
    stopped: db.prepare("update job set state = '停了', owner = null where id = $id and owner = $me"),
    // 下面两种，她要是已经点了停止，就还是"停了"
    broken: db.prepare(`
      update job set owner = null, state = iif(state = '停了', '停了', '出错'),
        error = iif(state = '停了', null, $error), finished = iif(state = '停了', null, $now)
      where id = $id and owner = $me`),
    handBack: db.prepare("update job set owner = null, state = iif(state = '停了', '停了', '排队') where id = $id and owner = $me"),

    // ---------- 谁还活着 ----------
    beat: db.prepare("insert into alive(worker, beat) values(?, ?) on conflict do update set beat = excluded.beat"),
    bury: db.prepare("delete from alive where beat < ?"),
    // 做的进程已经不在了；或者记着归我、手上却没有：做完那一刻状态没存进去，例如磁盘满了
    takeBack: db.prepare(`
      update job set state = '排队', owner = null where state = '在跑' and (
        owner not in (select worker from alive) or (owner = $me and id not in (select value from json_each($inHand))))`),
    leave: db.prepare("delete from alive where worker = ?"),

    // ---------- 进度 ----------
    progress: db.prepare("update job set step = ?, done = ?, total = ? where id = ? and owner = ?"),
    log: db.prepare("insert into job_log(job, body) values(?, ?)"),
    logs: db.prepare("select body from (select n, body from job_log where job = ? order by n desc limit 200) order by n"),
    one: db.prepare("select * from job where id = ? and visitor = ?"),
    latest: db.prepare("select id from job where visitor = ? and project = ? order by seq desc limit 1"),
    // 队伍里排在前面的，加上同一个项目正在跑的那个
    ahead: db.prepare(`
      select count(*) as count from job
      where (state = '排队' and seq < $seq) or (state = '在跑' and visitor = $visitor and project = $project)`),
  };
}
