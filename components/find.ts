// 在材料、项目情况里搜

/** 空格不算数："6.8 万"和"6.8万"是一回事。打了好几个词，每个都要有 */
export function hasWords(text: string, typed: string): boolean {
  const inside = text.replace(/\s+/g, "").toLowerCase();
  return typed.toLowerCase().split(/\s+/).every(word => inside.includes(word));
}
