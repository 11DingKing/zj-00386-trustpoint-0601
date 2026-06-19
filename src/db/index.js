var Database = require("better-sqlite3");
var path = require("path");

var DB_PATH = path.join(__dirname, "..", "trustpoint.db");

var db = new Database(DB_PATH);
db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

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
      change_amount INTEGER NOT NULL,\
      before_score INTEGER NOT NULL,\
      after_score INTEGER NOT NULL,\
      reason TEXT NOT NULL,\
      reason_detail TEXT,\
      created_at TEXT DEFAULT (datetime('now','localtime')),\
      FOREIGN KEY (worker_id) REFERENCES workers(id),\
      FOREIGN KEY (order_id) REFERENCES orders(id)\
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
    CREATE INDEX IF NOT EXISTS idx_credit_ledger_worker ON credit_ledger(worker_id);\
    CREATE INDEX IF NOT EXISTS idx_evaluations_worker ON evaluations(worker_id);\
    CREATE INDEX IF NOT EXISTS idx_orders_worker ON orders(worker_id);\
    CREATE INDEX IF NOT EXISTS idx_appeals_status ON appeals(status);\
  ",
  );
}

function getDb() {
  return db;
}

module.exports.initDatabase = initDatabase;
module.exports.getDb = getDb;
