# 林可的跟进助手

把一次拜访的零散材料，变成接下来要做的事和写好的消息。正在开发。

- 要做成什么样：[标准答案](docs/answers.md)
- 为什么这样做：[取舍记录](docs/decisions.md)
- 做到哪了：[进度](docs/progress.md)

## 在自己电脑上跑

需要 Node 22.12 以上。

```bash
npm install
cp .env.example .env.local    # 填上 DeepSeek 的 Key
npm run check:model           # 试通模型
npm run dev
```

材料里的机构、人物和项目都是虚构的。
