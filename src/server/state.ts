// 一个页面要用的全部数据
import type { PageState } from "../shared/api";
import { type Material, PRODUCT_ID, type Todo } from "../shared/types";
import { beijing } from "../store/time";
import { askingIn } from "./asking";
import { assistant } from "./assistant";
import { Refusal } from "./errors";

const LAST_TURNS = 100;

export function pageState(visitor: string, wanted: string | null): PageState {
  const { store, queue, product } = assistant();
  const projects = store.projects(visitor);
  const projectId = (projects.find(project => project.id === wanted) ?? projects[0])?.id;
  if (!projectId) throw new Refusal("not_found", "还没有项目，先新建一个。");

  const { now, pretendPrimaryDown } = store.settings(visitor, projectId);
  const { todos, facts, ...knowledge } = store.knowledge(visitor, projectId);
  const quoted = new Set(facts.flatMap(fact => fact.quotes.map(quote => quote.materialId)));
  const isUseful = (material: Material) => material.projectId === projectId || material.projectId === null || quoted.has(material.id);
  const materials = store.materials(visitor, { includeRemoved: true }).filter(isUseful);
  const shown = new Set([PRODUCT_ID, ...materials.map(material => material.id)]);

  return {
    ...knowledge, facts, projectId, materials, product, pretendPrimaryDown,
    projects: store.everyProject(visitor).map(({ project }) => project),
    todos: connect(todos),
    now: now ?? beijing(),
    nowIsSet: now !== null,
    // 一个人可能在好几个项目里。别的项目的原话这里打不开，就不带
    people: store.people(visitor).map(person => ({ ...person, quotes: person.quotes.filter(quote => shown.has(quote.materialId)) })),
    habits: store.habits(visitor),
    chat: store.chat(visitor, projectId).turns.slice(-LAST_TURNS),
    asking: askingIn(visitor, projectId),
    run: queue.latest(visitor, projectId),
  };
}

/**
 * 后一条在等前一条的结果。前一条被去掉了，写明缺什么；等的都等到了，就轮到它。
 * 现算不存，所以恢复前一条、取消勾选，都自己变回去。
 */
export function connect(todos: Todo[]): Todo[] {
  const gone = new Map(todos.filter(todo => todo.removed && todo.state !== "已解决").map(todo => [todo.key, todo.title]));
  // 只认"等某某回"这种：勾掉就是回了。"问某某"勾掉只是消息发出去了，回话还没来，后一条得接着等
  const arrived = new Set(todos.filter(todo => todo.state === "已解决" && todo.waitingFor).map(todo => todo.key));
  // 轮到了，就不用再写"某某回复后"。waitingFor 留着：勾掉再恢复时，靠它知道原来在等
  const ready = (todo: Todo): Todo => ({ ...todo, state: "要做", dueText: todo.dueText?.endsWith("后") ? null : todo.dueText });
  return todos.map(todo => {
    const { after = [], state } = todo;
    if (state === "要做" && after.length && todo.waitingFor) return ready(todo); // 她自己补上了
    if (state !== "在等" || !after.length) return todo;
    const before = after.find(key => gone.has(key));
    if (before) return { ...todo, missing: `缺“${gone.get(before)}”的结果，那一条去掉了。` };
    return after.every(key => arrived.has(key)) ? ready(todo) : todo;
  });
}
