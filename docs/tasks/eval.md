# 任务书：打分和测试

**能改**：`eval/`（`eval/answers/` 除外）、`tests/`（`tests/data.test.ts` 和 `tests/setup.test.ts` 除外）。

## 目标

两件事：**证明正式版比最简版好**，以及**独立检查别人写的东西**。你写的测试要照着接口和规则来，不看别人的实现，这样才查得出问题。

先读：`src/shared/`、`docs/answers.md`、`eval/answers/scene-b.json`、`docs/tasks/store.md`、`docs/tasks/flow.md`，以及规划第 11 节（`docs/plan.md`）。

## 要交的东西

| 文件 | 内容 |
|---|---|
| `eval/baseline.ts` | 最简版：全部材料一次交给模型，要它直接给出同样格式的结果（记录、待办、写好的内容）。认真写提示词，不能故意写差 |
| `eval/score.ts` | 按 26 条标准答案给一份结果打分 |
| `eval/run.ts` | `npm run eval -- --system=full,baseline --times=3 --scene=scene-b`，各跑几次，写出平均、最差、每条得失 |
| `eval/score.test.ts` | 证明打分是准的 |
| `tests/store.contract.test.ts` | 只照 `contracts.ts` 和 `docs/tasks/store.md` 的规则，黑盒测 `openStore`、`openQueue` |
| `tests/flow.contract.test.ts` | 只照 `contracts.ts` 和 `docs/tasks/flow.md` 的规则，黑盒测 `runPipeline`、`answer` |

## 打分怎么做

- **能用代码判断的用代码**：金额、日期、收件人、能告诉谁、状态、表格的列、禁止出现的内容。说法不同但意思对，也要算对，例如"先拍一座""只做望桐桥"。
- **代码判断不了的**，交给模型按"算对/算错"两句话来判，必须给出它依据的那句结果原文；找不到原文就算没过。模型判的单独标出来，方便人工复核。
- 每条给出：过没过、依据哪句、为什么扣分。
- 禁止出现的内容是硬伤：样例页里只要出现一样，这条就是 0 分，并在报告最上面单独列出。
- 换个说法的泄露也要抓：六万八、6 万 8、不到七万、68000。
- 报告写成 `eval/results/<时间>-<名字>.json` 和一张能贴进文档的表格。每次运行都保留，不覆盖。

## 怎样算完成

- `eval/score.test.ts`：手写一份全对的结果，得满分；再逐条改错，**每改错一条，只扣那一条的分**。26 条都要有错的样本。
- 换几种正确的说法，仍然算对。
- `eval/run.ts` 能用假模型跑通全流程；没有 Key 时说清楚要做什么，不报一堆错。
- 两份 `contract` 测试写好。实现还没完成时，明确标出来等着，不要改成假的通过。
- 能测的都在一分钟内跑完。
