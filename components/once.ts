// 新加一样东西时，回来的路上断了，就不知道加进去没有。再加之前先看一眼，已经在了就不再加一份。
import type { PageState } from "@/src/shared/api";
import { type Backend, isOffline } from "./api";

export function addingOnce(backend: Backend, projectNow: () => string | null): Backend {
  /** 上一回没等到回音的是哪几样 */
  const unsure = new Set<string>();

  async function once<T>(input: object, add: () => Promise<T>, find: (state: PageState) => T | undefined): Promise<T> {
    const key = JSON.stringify(input);
    const look = async () => find(await backend.load(projectNow()));
    if (unsure.has(key)) {
      const found = await look();
      unsure.delete(key);
      if (found) return found;
    }
    try {
      return await add();
    } catch (error) {
      if (!isOffline(error)) throw error;
      unsure.add(key);
      // 多半只断了一下，马上就看得到加进去没有
      const found = await look().catch(() => undefined);
      if (!found) throw error;
      unsure.delete(key);
      return found;
    }
  }

  return {
    ...backend,
    addMaterial: input => once(input, () => backend.addMaterial(input), state => state.materials.find(material =>
      material.origin === "user" && !material.removed && material.text === input.text.trim() && material.title === input.title.trim() && material.time === input.time)),
    addProject: input => once(input, () => backend.addProject(input), state => state.projects.find(project => project.name === input.name.trim())),
    addHabit: input => once(input, () => backend.addHabit(input), state => state.habits.find(habit => !habit.removed && habit.text === input.text.trim() && habit.to === input.to)),
  };
}
