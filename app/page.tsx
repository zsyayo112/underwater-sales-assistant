import { Workbench } from "@/components/workbench";

type Query = Record<string, string | string[] | undefined>;
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value) ?? null;

/** ?demo=1 用假数据，&state= 直接看某一种状态，?project= 打开哪个项目 */
export default async function Page({ searchParams }: { searchParams: Promise<Query> }) {
  const query = await searchParams;
  return <Workbench demo={one(query.demo) === "1"} scenario={one(query.state)} project={one(query.project)} />;
}
