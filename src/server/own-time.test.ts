// 自己建的项目有自己的"现在"。提问和整理都在后台做，要的是那个项目的时间，不是示例的。
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { POST as addMaterial } from "@/app/api/materials/route";
import { POST as addProject } from "@/app/api/projects/route";
import { POST as startRun } from "@/app/api/runs/route";
import { POST as editSettings } from "@/app/api/settings/route";
import { answer } from "../agent/answer";
import { runPipeline } from "../agent/graph";
import { PROJECT_HEADER } from "../shared/api";
import { result } from "../store/testing";
import { browser, emptyBackend, page, post, say, settle, type Waiting, waitingAnswers } from "./testing";
import { startWork } from "./work";

vi.mock("../agent/answer", () => ({ answer: vi.fn(), summarize: vi.fn() }));
vi.mock("../agent/graph", () => ({ runPipeline: vi.fn() }));

const SAMPLE = "2026-12-18T14:10:00+08:00";
const MINE = "2027-01-05T09:00:00+08:00";
let backend: ReturnType<typeof emptyBackend>;
let waiting: Waiting[];
beforeEach(() => {
  backend = emptyBackend(() => {});
  vi.mocked(answer).mockImplementation(waitingAnswers((waiting = [])));
  vi.mocked(runPipeline).mockResolvedValue(result());
});
afterEach(() => backend.close());

test("提问和整理：示例用示例的时间，自己建的用它自己的，没拨过就是真实时间", async () => {
  startWork();
  const lin = browser();
  const { id } = (await lin(addProject, post({ name: "码头", code: null }))).data;
  await lin(addMaterial, post({ projectId: id, kind: "note", title: "便签", time: null, by: null, text: "先看三座桩" }));
  const isReal = (time: string) => Math.abs(Date.parse(time) - Date.now()) < 5_000;

  /** 问一句、整理一次，看两边各拿到几点 */
  async function times(project: string): Promise<string[]> {
    await say(lin, "现在几点", { project });
    waiting.at(-1)!.reply("好");
    await settle();
    const { id: runId } = (await lin(startRun, post({ projectId: project }, { headers: { [PROJECT_HEADER]: project } }))).data.run;
    await vi.waitFor(async () => expect((await page(lin, project)).run).toMatchObject({ id: runId, state: "完成" }), 5_000);
    return [waiting.at(-1)!.input.now, vi.mocked(runPipeline).mock.lastCall![0].now];
  }

  expect(await times("bridge")).toEqual([SAMPLE, SAMPLE]);
  expect((await times(id)).every(isReal)).toBe(true);
  await lin(editSettings, post({ now: MINE }, { headers: { [PROJECT_HEADER]: id } }));
  expect(await times(id)).toEqual([MINE, MINE]);
  expect(await times("bridge")).toEqual([SAMPLE, SAMPLE]);
});
