// 后端共用的几样东西：资料库、排队、模型闸口。一个进程只开一份。
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fakeGate } from "../agent/fake";
import { openGate } from "../agent/model";
import type { ModelGate, Queue, Store } from "../shared/contracts";
import { openStore } from "../store/db";
import { openQueue } from "../store/queue";
import { type Copies, keepCopies, restore } from "./backup";

export interface Assistant {
  store: Store;
  queue: Queue;
  gate: ModelGate;
  /** 公司和产品说明 */
  product: string;
  /** 往网络盘拷数据库。没有网络盘就没有它 */
  copies?: Copies;
}

// 每个接口是分开打包的，各有一份模块里的变量，所以放在 globalThis 上才是同一份
const shared = globalThis as typeof globalThis & { assistant?: Assistant };

export function assistant(): Assistant {
  return (shared.assistant ??= open(join(process.env.DATA_DIR || ".data", "assistant.db")));
}

function open(file: string): Assistant {
  const networkDisk = process.env.BACKUP_DIR;
  const pretend = process.env.FAKE_MODEL === "1"; // 本地试页面用：按很粗的规则回答，不连网、不花钱
  if (networkDisk && restore(file, networkDisk)) console.log("数据库从网络盘拷回来了");
  const store = openStore(file);
  return {
    store, queue: openQueue(file), gate: pretend ? fakeGate({ latency: 400 }) : openGate({ spend: store.spend }), product: readFileSync("data/product.txt", "utf8"),
    copies: networkDisk ? keepCopies(file, networkDisk) : undefined,
  };
}

/** 测试时换成自己准备的 */
export function useAssistant(mine: Assistant): void {
  shared.assistant = mine;
}
