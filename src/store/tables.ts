// 打开数据库、建表。资料库和排队各开一个连接，用同一个文件。
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

const TABLES = `
create table if not exists visitor(
  id text primary key,
  seen integer not null              -- 上次来的时间，太久没来就删
);

-- 材料、记录、待办、消息、人、习惯、对话都放这一张：存法都一样，内容的格式看 src/shared/types.ts
-- 长的放最后：只看前面几列时，不用把长文字也读出来
create table if not exists item(
  n integer primary key,             -- 存进来的先后，搜索也靠它对上
  visitor text not null,
  kind text not null,
  id text not null,
  project text,                      -- 不分项目的是 null
  readers text,                      -- 记录除了林可还能给谁看，一行一个；null 就是谁也不给
  indexed integer not null default 0, -- 1 就是也放进了词表
  stamp text,                        -- 变了就要重新整理的那部分；null 就是不影响
  edited integer,                    -- 她的第几次改动，用来分清是在整理开始之前还是之后改的
  patch text,                        -- 林可改过哪几项、改成什么，JSON；没改过是 null
  body text not null,                -- 整条内容，JSON
  words text,                        -- 用来搜的文字，写法见 search.ts；null 就是搜不到
  unique(visitor, kind, id)
);
create index if not exists item_words on item(visitor, kind, project, n, readers, words);
create index if not exists item_stamp on item(visitor, kind, id, stamp) where stamp is not null;
create index if not exists item_edited on item(visitor, edited) where edited is not null;

-- 词表：记录特别多的项目用它搜。写进去见 items.ts 的 replace；以后改一条、删一条，靠触发器跟着变
create virtual table if not exists word_index using fts5(words, readers, tokenize = 'trigram', content = '', contentless_delete = 1);
create trigger if not exists item_changed after update of words, readers on item when new.indexed begin
  delete from word_index where rowid = old.n;
  insert into word_index(rowid, words, readers) values(new.n, new.words, new.readers);
end;
create trigger if not exists item_gone after delete on item when old.indexed begin
  delete from word_index where rowid = old.n;
end;

-- 一次整理是一个任务
create table if not exists job(
  id text primary key,
  visitor text not null,             -- 访客清空数据后改成空字符串，表示这次不算数了
  project text not null,
  seq integer not null,              -- 排队的先后
  input text not null,               -- 会影响结果的一切的指纹，用来认出连点
  materials text,                    -- 开始时有哪些材料，用来看出结果旧没旧
  edits integer,                     -- 开始时她改到第几次了
  state text not null,
  owner text,                        -- 哪个进程在做；没人做是 null
  started integer,
  finished integer,
  step text,
  done integer not null default 0,
  total integer not null default 0,
  error text,
  failed text not null default '[]'
);
create index if not exists job_lane on job(visitor, project, seq);
create index if not exists job_state on job(state, seq);
create table if not exists job_log(n integer primary key, job text not null, body text not null);
create index if not exists job_log_job on job_log(job, n);

-- 每一小块的结果，按内容认。result 是 null 表示 owner 正在做
create table if not exists piece(
  visitor text not null,
  key text not null,
  owner text,
  result text,
  primary key(visitor, key)
);

-- 还活着的进程，定时报到。太久没报到的会被删掉，它手上的任务就归别人
create table if not exists alive(worker text primary key, beat integer not null);

create table if not exists quota(who text not null, what text not null, slot text not null, used integer not null, primary key(who, what, slot));
`;

export function openDb(path: string): DatabaseSync {
  if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path, { timeout: 5_000 }); // 别的进程正在写，就等一会儿
  // WAL：读写互不挡。缓存 32 MB：默认只有 2 MB，两万条记录要反复读文件，搜索会慢一倍多
  db.exec("pragma journal_mode = wal; pragma synchronous = normal; pragma cache_size = -32000;");
  db.exec(TABLES);
  return db;
}

/** 要么全部存好，要么一点都不动。一开始就拿写锁，免得两个进程都读完了才发现撞上 */
export function atomic<T>(db: DatabaseSync, work: () => T): T {
  db.exec("begin immediate");
  try {
    const result = work();
    db.exec("commit");
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec("rollback");
    throw error;
  }
}
