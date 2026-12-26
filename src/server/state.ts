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

  const { now, pretendPrimaryDown } = store.settings(visitor);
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

/** 后一条在等前一条的结果，前一条却被去掉了：写明缺什么。现算不存，所以恢复前一条，提示就自己消失 */
export function connect(todos: Todo[]): Todo[] {
  const gone = new Map(todos.filter(todo => todo.removed && todo.state !== "已解决").map(todo => [todo.key, todo.title]));
  return todos.map(todo => {
    const before = todo.state === "在等" ? todo.after?.find(key => gone.has(key)) : undefined;
    return before ? { ...todo, missing: `缺“${gone.get(before)}”的结果，那一条去掉了。` } : todo;
  });
}
