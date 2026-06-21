var Database = require("better-sqlite3");
var path = require("path");

var DB_PATH = path.join(__dirname, "..", "trustpoint.db");

var db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

function _columnExists(tableName, columnName) {
  const cols = db.prepare(`PRAGMA table_info(${tableName})`).all();
  return cols.some((c) => c.name === columnName);
}

function initDatabase() {
  db.exec(
    "\
    CREATE TABLE IF NOT EXISTS workers (\
      id INTEGER PRIMARY KEY AUTOINCREMENT,\
      name TEXT NOT NULL,\
      phone TEXT UNIQUE,\
      skills TEXT DEFAULT '',\
      hire_date TEXT,\
      credit_score INTEGER DEFAULT 60,\
      credit_tier TEXT DEFAULT '普通',\
      order_count INTEGER DEFAULT 0,\
      created_at TEXT DEFAULT (datetime('now','localtime'))\
    );\
    CREATE TABLE IF NOT EXISTS residents (\
      id INTEGER PRIMARY KEY AUTOINCREMENT,\
      name TEXT NOT NULL,\
      phone TEXT UNIQUE,\
      address TEXT,\
      created_at TEXT DEFAULT (datetime('now','localtime'))\
    );\
    CREATE TABLE IF NOT EXISTS resident_marks (\
      id INTEGER PRIMARY KEY AUTOINCREMENT,\
      worker_id INTEGER NOT NULL,\
      resident_id INTEGER NOT NULL,\
      mark_type TEXT NOT NULL,\
      mark_note TEXT,\
      created_at TEXT DEFAULT (datetime('now','localtime')),\
      FOREIGN KEY (worker_id) REFERENCES workers(id),\
      FOREIGN KEY (resident_id) REFERENCES residents(id)\
    );\
    CREATE TABLE IF NOT EXISTS orders (\
      id INTEGER PRIMARY KEY AUTOINCREMENT,\
      order_no TEXT UNIQUE NOT NULL,\
      worker_id INTEGER NOT NULL,\
      resident_id INTEGER NOT NULL,\
      service_type TEXT NOT NULL,\
      scheduled_time TEXT NOT NULL,\
      actual_start_time TEXT,\
      actual_end_time TEXT,\
      status TEXT DEFAULT '待服务',\
      has_complaint INTEGER DEFAULT 0,\
      has_noshow INTEGER DEFAULT 0,\
      created_at TEXT DEFAULT (datetime('now','localtime')),\
      FOREIGN KEY (worker_id) REFERENCES workers(id),\
      FOREIGN KEY (resident_id) REFERENCES residents(id)\
    );\
    CREATE TABLE IF NOT EXISTS evaluations (\
      id INTEGER PRIMARY KEY AUTOINCREMENT,\
      order_id INTEGER UNIQUE NOT NULL,\
      worker_id INTEGER NOT NULL,\
      resident_id INTEGER NOT NULL,\
      punctuality INTEGER NOT NULL CHECK (punctuality BETWEEN 1 AND 5),\
      professionalism INTEGER NOT NULL CHECK (professionalism BETWEEN 1 AND 5),\
      attitude INTEGER NOT NULL CHECK (attitude BETWEEN 1 AND 5),\
      overall_score REAL NOT NULL,\
      content TEXT,\
      is_bad_review INTEGER DEFAULT 0,\
      review_status TEXT DEFAULT '已评价',\
      created_at TEXT DEFAULT (datetime('now','localtime')),\
      FOREIGN KEY (order_id) REFERENCES orders(id),\
      FOREIGN KEY (worker_id) REFERENCES workers(id),\
      FOREIGN KEY (resident_id) REFERENCES residents(id)\
    );\
    CREATE TABLE IF NOT EXISTS credit_ledger (\
      id INTEGER PRIMARY KEY AUTOINCREMENT,\
      worker_id INTEGER NOT NULL,\
      order_id INTEGER,\
      evaluation_id INTEGER,\
      appeal_id INTEGER,\
      change_amount INTEGER NOT NULL,\
      before_score INTEGER NOT NULL,\
      after_score INTEGER NOT NULL,\
      source_type TEXT NOT NULL DEFAULT '其他',\
      reason TEXT NOT NULL,\
      reason_detail TEXT,\
      created_at TEXT DEFAULT (datetime('now','localtime')),\
      FOREIGN KEY (worker_id) REFERENCES workers(id),\
      FOREIGN KEY (order_id) REFERENCES orders(id),\
      FOREIGN KEY (evaluation_id) REFERENCES evaluations(id),\
      FOREIGN KEY (appeal_id) REFERENCES appeals(id)\
    );\
    CREATE TABLE IF NOT EXISTS appeals (\
      id INTEGER PRIMARY KEY AUTOINCREMENT,\
      evaluation_id INTEGER NOT NULL,\
      worker_id INTEGER NOT NULL,\
      reason TEXT NOT NULL,\
      evidence TEXT,\
      status TEXT DEFAULT '复核中',\
      reviewer TEXT,\
      review_note TEXT,\
      reviewed_at TEXT,\
      created_at TEXT DEFAULT (datetime('now','localtime')),\
      FOREIGN KEY (evaluation_id) REFERENCES evaluations(id),\
      FOREIGN KEY (worker_id) REFERENCES workers(id)\
    );\
    CREATE TABLE IF NOT EXISTS credit_alerts (\
      id INTEGER PRIMARY KEY AUTOINCREMENT,\
      worker_id INTEGER NOT NULL,\
      alert_type TEXT NOT NULL,\
      alert_level TEXT NOT NULL,\
      score_change INTEGER NOT NULL,\
      period_days INTEGER NOT NULL,\
      message TEXT NOT NULL,\
      is_read INTEGER DEFAULT 0,\
      created_at TEXT DEFAULT (datetime('now','localtime')),\
      FOREIGN KEY (worker_id) REFERENCES workers(id)\
    );\
    CREATE INDEX IF NOT EXISTS idx_credit_ledger_worker ON credit_ledger(worker_id);\
    CREATE INDEX IF NOT EXISTS idx_credit_ledger_source ON credit_ledger(source_type);\
    CREATE INDEX IF NOT EXISTS idx_evaluations_worker ON evaluations(worker_id);\
    CREATE INDEX IF NOT EXISTS idx_orders_worker ON orders(worker_id);\
    CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status);\
    CREATE INDEX IF NOT EXISTS idx_credit_alerts_worker ON credit_alerts(worker_id);\
    CREATE INDEX IF NOT EXISTS idx_credit_alerts_unread ON credit_alerts(is_read);\
  ",
  );

  if (!_columnExists("credit_ledger", "source_type")) {
    db.exec(
      "ALTER TABLE credit_ledger ADD COLUMN source_type TEXT NOT NULL DEFAULT '其他'",
    );
  }
  if (!_columnExists("credit_ledger", "evaluation_id")) {
    db.exec(
      "ALTER TABLE credit_ledger ADD COLUMN evaluation_id INTEGER REFERENCES evaluations(id)",
    );
  }
  if (!_columnExists("credit_ledger", "appeal_id")) {
    db.exec(
      "ALTER TABLE credit_ledger ADD COLUMN appeal_id INTEGER REFERENCES appeals(id)",
    );
  }

  try {
    const existing = db
      .prepare(
        "SELECT COUNT(*) AS c FROM credit_ledger WHERE source_type = '其他' AND reason LIKE '%完成订单%'",
      )
      .get();
    if (existing.c > 0) {
      db.prepare(
        "UPDATE credit_ledger SET source_type = '完单' WHERE source_type = '其他' AND reason LIKE '%完成订单%'",
      ).run();
    }
    db.prepare(
      "UPDATE credit_ledger SET source_type = '评价' WHERE source_type = '其他' AND reason LIKE '%评价%'",
    ).run();
    db.prepare(
      "UPDATE credit_ledger SET source_type = '投诉' WHERE source_type = '其他' AND reason LIKE '%投诉%'",
    ).run();
    db.prepare(
      "UPDATE credit_ledger SET source_type = '爽约' WHERE source_type = '其他' AND reason LIKE '%爽约%'",
    ).run();
    db.prepare(
      "UPDATE credit_ledger SET source_type = '申诉' WHERE source_type = '其他' AND (reason LIKE '%申诉%' OR reason LIKE '%撤销%')",
    ).run();
  } catch (e) {
    console.warn("[db] 迁移历史信用流水来源分类时出错:", e.message);
  }
}

function getDb() {
  return db;
}

module.exports.initDatabase = initDatabase;
module.exports.getDb = getDb;
