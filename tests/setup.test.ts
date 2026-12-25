import { DatabaseSync } from "node:sqlite";
import { expect, test } from "vitest";

test("Node 版本够用，自带的 SQLite 能用，也支持中文搜索", () => {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE VIRTUAL TABLE t USING fts5(x, tokenize='trigram'); INSERT INTO t VALUES ('先只拍望桐桥')");
  expect(db.prepare("SELECT x FROM t WHERE t MATCH ?").get('"望桐桥"')).toEqual({ x: "先只拍望桐桥" });
});
