# 林可的跟进助手

销售跑完现场，手里是一堆前后对不上的材料。助手读完它们，告诉她现在该做什么、发给谁、哪个数不能再用，并把消息写好。

在线作品：https://syzhal-underwater-sales-assistant.ms.show

怎么做出来的、和 AI 怎么分工：[AI 使用与开发过程说明](docs/process.md)

![首页](docs/screens/desktop.png)

## 一个例子

林可从望桐桥回来：

| 材料里 | 助手 |
|---|---|
| 项目卡写两座桥、6.8 万；现场袁工说先拍一座 | 6.8 万划掉，让她重新问闫姐 |
| 贺旭：机器的价单独发我，别放进给袁工的那份 | 给袁工的内容里查不到机器价，写稿的模型也看不到 |
| 林可：周一五点前传给贺工一版 | 排在最前面；一页样例按许工的小表做好，不知道的格子留空 |
| 贺旭问周二机器能不能到场，进场手续还没拿到 | 不替她答应 |

加一条“处里批了，南渡也一起拍”，再点重新整理：桥数、要问闫姐的话跟着变，顶部写明原来是什么、为什么变。去掉这条，又都变回来。

点左上角的项目名，可以换到另外两次拜访：高校和水库。换个客户，用的还是同一套做法，代码和提示词里没有写死哪一家。

## 它怎么工作

```mermaid
graph TD;
	__start__["开始"];
	assign["分项目"];
	speakers["认人，再切成小段"];
	compare["比变化"];
	__end__["结束"];
	crossCheck["通看一遍，挑出来的再单独核对"];
	todos["列待办（材料放不下时才查资料）"];
	merge["合并同一类说法（最多分 20 路同时做）"];
	read["读一批小段（最多分 20 路同时读）"];
	collect["核对原话、谁说的、能告诉谁"];
	write_finish["收尾：拿掉漏出去的，写明哪里要再看"];
	write___start__["每份内容各写各的"];
	write_draft["写稿（只查得到收件人能看的）"];
	write_check["检查：先用代码，再请模型挑错"];
	__start__ --> assign;
	assign --> speakers;
	compare --> __end__;
	crossCheck --> todos;
	merge --> crossCheck;
	read --> collect;
	write_finish --> compare;
	speakers -.-> read;
	speakers -.-> collect;
	collect -.-> merge;
	collect -.-> crossCheck;
	todos -.-> write___start__;
	todos -.-> compare;
	subgraph write["一份稿子，最多写 3 遍"]
	write___start__ --> write_draft;
	write_draft -.-> write_check;
	write_draft -.-> write_finish;
	write_check -.-> write_draft;
	write_check -.-> write_finish;
	end
```

- **资料库是 LLM Wiki**：每条结论带原话、谁说的、什么时候、能告诉谁。新说法来了，旧的标成过时，留着。
- **每份材料只读一次**：按内容存下每一小块的结果。加一份只读一份，停了、断了都从断开的地方接着做。
- **写给谁，就只带谁能看的**：代码先挑好，工具也锁定收件人。
- **写完查两道**：代码查金额、日期、公司名、不该看的内容；另一个模型挑多答应了什么。不合格就带着原因重写，最多 2 次，还不行交给林可。
- **两个模型互为备用**：`deepseek-flash` 和 `deepseek-v4-pro`。“运行过程”里有个开关，可以假装主模型坏了。

用 LangGraph 编排，LangChain 的 `createAgent` 做起草和回答，Next.js 做网页和接口，资料库是 Node 自带的 SQLite。为什么这样选，见[取舍记录](docs/decisions.md)。

## 怎么知道它对

先写[标准答案](docs/answers.md)，再写程序。桥梁这一场 26 条，满分 60，用同一套代码规则打分：

| | 每遍 | 平均 | 最差 |
|---|---|---|---|
| 最简版：所有材料一次交给模型，不分步骤 | 41、37、31 | 36.3 | 31 |
| 助手，定稿后连着跑 | 57、55 | 56 | 55 |

高校、水库两场也先写好了标准答案（[高校](docs/answers-a.md)、[水库](docs/answers-c.md)），没调试过就直接跑。跑出来的分数、暴露的毛病、怎么改的，都在[进度](docs/progress.md)里。

## 在自己电脑上跑

需要 Node 22.12 以上。

```bash
npm install
cp .env.example .env.local    # 填上 DeepSeek 的 Key；没有 Key 就填 FAKE_MODEL=1，只看页面
npm run dev                   # 打开 http://localhost:3000
```

```bash
npm test                                           # 不连模型
npm run eval -- --system=full,baseline --times=3   # 打分，要用 Key
npm run hard -- bulk --fake                        # 1,000 份材料；去掉 --fake 用真模型
```

用 Docker：`docker build -t assistant . && docker run -p 7860:7860 -e DEEPSEEK_API_KEY=… assistant`

## 目录

```
app/ components/    网页；app/api/ 是接口
src/agent/          流程、起草和回答、两道检查、备用模型
src/store/          资料库、排队、搜索
src/server/         接口和流程之间的接线、备份、上传的文件转文字
src/shared/         共同格式
data/               三个场景的材料、模拟数据
eval/ tests/        标准答案、打分、加难的测试
docs/               开发过程说明、规划、取舍、进度
```

## 还做不到的

- 录音要先转成文字再粘贴进来。
- 只会按字搜，“报价”搜不到“多少钱”。
- 数据库在一台机器上，上千人同时用要换成云数据库。

材料里的机构、人物和项目都是虚构的。
