// 另开的那个进程，给 process.test.ts 用。参数：数据库、记录文件、一块做多少毫秒、队伍的设置
import { openStore } from "./db";
import { openQueue } from "./queue";
import { fakeWork } from "./testing";

const [db, log, pieceMs, options] = process.argv.slice(2) as [string, string, string, string];
const finish = openQueue(db, JSON.parse(options)).start(fakeWork(openStore(db), log, Number(pieceMs)));

process.on("message", async order => {
  if (order === "正常关掉") {
    await finish();
    process.exit(0);
  }
  // 整个进程 3.5 秒一动不动，像电脑睡着了
  if (order === "卡住") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3_500);
});
process.send!("开工了");
