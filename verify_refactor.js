const path = require("path");
const fs = require("fs");
const Database = require("better-sqlite3");

const ORIG_DB_PATH = path.join(__dirname, "src", "trustpoint.db");
const BACKUP_PATH = path.join(__dirname, "trustpoint.db.backup");
const TMP_TEST_DB = path.join(__dirname, "src", "trustpoint_test_tmp.db");

function assertEqual(actual, expected, label) {
  const pass = JSON.stringify(actual) === JSON.stringify(expected);
  const status = pass ? "✅ PASS" : "❌ FAIL";
  console.log(`  ${status} - ${label}`);
  if (!pass) {
    console.log(`     期望: ${JSON.stringify(expected)}`);
    console.log(`     实际: ${JSON.stringify(actual)}`);
  }
  return pass;
}

function _backupAndSwap() {
  if (fs.existsSync(ORIG_DB_PATH)) {
    fs.copyFileSync(ORIG_DB_PATH, BACKUP_PATH);
  }
  const wal = ORIG_DB_PATH + "-wal";
  const shm = ORIG_DB_PATH + "-shm";
  const walBak = BACKUP_PATH + "-wal";
  const shmBak = BACKUP_PATH + "-shm";
  if (fs.existsSync(wal)) fs.copyFileSync(wal, walBak);
  if (fs.existsSync(shm)) fs.copyFileSync(shm, shmBak);

  if (fs.existsSync(TMP_TEST_DB)) fs.unlinkSync(TMP_TEST_DB);
  if (fs.existsSync(TMP_TEST_DB + "-wal")) fs.unlinkSync(TMP_TEST_DB + "-wal");
  if (fs.existsSync(TMP_TEST_DB + "-shm")) fs.unlinkSync(TMP_TEST_DB + "-shm");

  const tmpDb = new Database(TMP_TEST_DB);
  tmpDb.pragma("journal_mode = WAL");
  tmpDb.pragma("foreign_keys = ON");
  tmpDb.exec(`
    CREATE TABLE IF NOT EXISTS workers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT UNIQUE,
      skills TEXT DEFAULT '',
      hire_date TEXT,
      credit_score INTEGER DEFAULT 60,
      credit_tier TEXT DEFAULT '普通',
      order_count INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS residents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      phone TEXT UNIQUE,
      address TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime'))
    );
    CREATE TABLE IF NOT EXISTS orders (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_no TEXT UNIQUE NOT NULL,
      worker_id INTEGER NOT NULL,
      resident_id INTEGER NOT NULL,
      service_type TEXT NOT NULL,
      scheduled_time TEXT NOT NULL,
      actual_start_time TEXT,
      actual_end_time TEXT,
      status TEXT DEFAULT '待服务',
      has_complaint INTEGER DEFAULT 0,
      has_noshow INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (worker_id) REFERENCES workers(id),
      FOREIGN KEY (resident_id) REFERENCES residents(id)
    );
    CREATE TABLE IF NOT EXISTS evaluations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      order_id INTEGER UNIQUE NOT NULL,
      worker_id INTEGER NOT NULL,
      resident_id INTEGER NOT NULL,
      punctuality INTEGER NOT NULL CHECK (punctuality BETWEEN 1 AND 5),
      professionalism INTEGER NOT NULL CHECK (professionalism BETWEEN 1 AND 5),
      attitude INTEGER NOT NULL CHECK (attitude BETWEEN 1 AND 5),
      overall_score REAL NOT NULL,
      content TEXT,
      is_bad_review INTEGER DEFAULT 0,
      review_status TEXT DEFAULT '已评价',
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (order_id) REFERENCES orders(id),
      FOREIGN KEY (worker_id) REFERENCES workers(id),
      FOREIGN KEY (resident_id) REFERENCES residents(id)
    );
    CREATE TABLE IF NOT EXISTS credit_ledger (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      worker_id INTEGER NOT NULL,
      order_id INTEGER,
      evaluation_id INTEGER,
      appeal_id INTEGER,
      change_amount INTEGER NOT NULL,
      before_score INTEGER NOT NULL,
      after_score INTEGER NOT NULL,
      source_type TEXT NOT NULL DEFAULT '其他',
      reason TEXT NOT NULL,
      reason_detail TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (worker_id) REFERENCES workers(id),
      FOREIGN KEY (order_id) REFERENCES orders(id),
      FOREIGN KEY (evaluation_id) REFERENCES evaluations(id)
    );
    CREATE TABLE IF NOT EXISTS appeals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      evaluation_id INTEGER NOT NULL,
      worker_id INTEGER NOT NULL,
      reason TEXT NOT NULL,
      evidence TEXT,
      status TEXT DEFAULT '复核中',
      reviewer TEXT,
      review_note TEXT,
      reviewed_at TEXT,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (evaluation_id) REFERENCES evaluations(id),
      FOREIGN KEY (worker_id) REFERENCES workers(id)
    );
    CREATE TABLE IF NOT EXISTS credit_alerts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      worker_id INTEGER NOT NULL,
      alert_type TEXT NOT NULL,
      alert_level TEXT NOT NULL,
      score_change INTEGER NOT NULL,
      period_days INTEGER NOT NULL,
      message TEXT NOT NULL,
      is_read INTEGER DEFAULT 0,
      created_at TEXT DEFAULT (datetime('now','localtime')),
      FOREIGN KEY (worker_id) REFERENCES workers(id)
    );
  `);
  tmpDb.close();

  fs.renameSync(ORIG_DB_PATH, ORIG_DB_PATH + ".realswap");
  fs.renameSync(TMP_TEST_DB, ORIG_DB_PATH);
  if (fs.existsSync(TMP_TEST_DB + "-wal")) {
    fs.renameSync(TMP_TEST_DB + "-wal", ORIG_DB_PATH + "-wal");
  }
  if (fs.existsSync(TMP_TEST_DB + "-shm")) {
    fs.renameSync(TMP_TEST_DB + "-shm", ORIG_DB_PATH + "-shm");
  }
  fs.renameSync(ORIG_DB_PATH + ".realswap", TMP_TEST_DB);
  if (fs.existsSync(TMP_TEST_DB + "-wal")) fs.unlinkSync(TMP_TEST_DB + "-wal");
  if (fs.existsSync(TMP_TEST_DB + "-shm")) fs.unlinkSync(TMP_TEST_DB + "-shm");

  Object.keys(require.cache).forEach((key) => {
    if (key.includes("trustpoint-5") && (key.includes("db") || key.includes("services") || key.includes("seed"))) {
      delete require.cache[key];
    }
  });
}

function _restoreFromBackup() {
  Object.keys(require.cache).forEach((key) => {
    if (key.includes("trustpoint-5") && (key.includes("db") || key.includes("services") || key.includes("seed"))) {
      delete require.cache[key];
    }
  });

  if (fs.existsSync(ORIG_DB_PATH)) fs.unlinkSync(ORIG_DB_PATH);
  if (fs.existsSync(ORIG_DB_PATH + "-wal")) fs.unlinkSync(ORIG_DB_PATH + "-wal");
  if (fs.existsSync(ORIG_DB_PATH + "-shm")) fs.unlinkSync(ORIG_DB_PATH + "-shm");

  if (fs.existsSync(BACKUP_PATH)) {
    fs.renameSync(BACKUP_PATH, ORIG_DB_PATH);
  }
  const walBak = BACKUP_PATH + "-wal";
  const shmBak = BACKUP_PATH + "-shm";
  if (fs.existsSync(walBak)) fs.renameSync(walBak, ORIG_DB_PATH + "-wal");
  if (fs.existsSync(shmBak)) fs.renameSync(shmBak, ORIG_DB_PATH + "-shm");

  if (fs.existsSync(TMP_TEST_DB)) fs.unlinkSync(TMP_TEST_DB);
}

function scenarioPureRuleComparison() {
  console.log("\n=== 场景0：纯规则函数一致性（不依赖 DB） ===");

  const creditRules = require("./src/services/creditRules");
  const creditService = require("./src/services/creditService");

  let allPass = true;

  assertEqual(
    creditRules.SCORE_RULES.EXCELLENT_REVIEW_BONUS,
    creditService.SCORE_RULES.EXCELLENT_REVIEW_BONUS,
    "SCORE_RULES.EXCELLENT_REVIEW_BONUS 一致",
  ) || (allPass = false);

  assertEqual(
    creditRules.SCORE_RULES.BAD_REVIEW_PENALTY,
    creditService.SCORE_RULES.BAD_REVIEW_PENALTY,
    "SCORE_RULES.BAD_REVIEW_PENALTY 一致",
  ) || (allPass = false);

  assertEqual(
    creditRules.SCORE_RULES.NOSHOW_PENALTY,
    creditService.SCORE_RULES.NOSHOW_PENALTY,
    "SCORE_RULES.NOSHOW_PENALTY 一致",
  ) || (allPass = false);

  assertEqual(
    creditRules.SCORE_RULES.ORDER_COMPLETE,
    creditService.SCORE_RULES.ORDER_COMPLETE,
    "SCORE_RULES.ORDER_COMPLETE 一致",
  ) || (allPass = false);

  const testScores = [5.0, 4.9, 4.8, 4.5, 4.0, 3.5, 3.0, 2.9, 2.0, 1.0];
  for (const s of testScores) {
    allPass =
      assertEqual(
        creditRules.getScoreImpactByReview(s),
        creditService.getScoreImpactByReview(s),
        `getScoreImpactByReview(${s}) 一致`,
      ) && allPass;
  }

  const testTiers = [0, 10, 59, 60, 70, 77, 78, 85, 89, 90, 95, 100, 101, -5];
  for (const t of testTiers) {
    allPass =
      assertEqual(
        creditRules.calculateTier(t).tier,
        creditService.calculateTier(t).tier,
        `calculateTier(${t}).tier 一致`,
      ) && allPass;
  }

  console.log(`  场景0结果: ${allPass ? "✅ 全部通过" : "❌ 存在失败"}`);
  return allPass;
}

function scenarioExcellentReview(dbMod, creditRules, creditService) {
  console.log("\n=== 场景一：好评加分（4.8→+3，4.0→+1） ===");
  const db = dbMod.getDb();

  const worker = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 80)")
    .run("测试员-好评", "13800000100");
  const workerId = worker.lastInsertRowid;

  const resident = db
    .prepare("INSERT INTO residents (name, phone) VALUES (?, ?)")
    .run("居民A", "13900000100");
  const residentId = resident.lastInsertRowid;

  const order = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status) VALUES (?, ?, ?, ?, ?, '已完成')",
    )
    .run("HK-TEST-EXC-01", workerId, residentId, "日常保洁", "2026-06-21 09:00");
  const orderId = order.lastInsertRowid;

  const before = db
    .prepare("SELECT credit_score, credit_tier FROM workers WHERE id = ?")
    .get(workerId);
  console.log(`  操作前: 分数=${before.credit_score}, 档位=${before.credit_tier}`);

  const result = creditRules.applyCreditChange(
    "EVALUATION",
    workerId,
    orderId,
    { overallScore: 4.8, isBadReview: false },
    {},
  );
  const after = db
    .prepare("SELECT credit_score, credit_tier FROM workers WHERE id = ?")
    .get(workerId);
  const ledger = db
    .prepare(
      "SELECT * FROM credit_ledger WHERE worker_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(workerId);

  let allPass = true;
  allPass = assertEqual(result.success, true, "返回 success=true") && allPass;
  allPass = assertEqual(result.change, 3, "加分值 = +3") && allPass;
  allPass = assertEqual(result.sourceType, "评价", "sourceType = '评价'") && allPass;
  allPass = assertEqual(result.reason, "评价加分（4.8分）", "reason 正确") && allPass;
  allPass = assertEqual(after.credit_score, 83, "分数从80→83") && allPass;
  allPass = assertEqual(after.credit_tier, "优秀", "83分属于'优秀'档位") && allPass;
  allPass = assertEqual(ledger.before_score, 80, "流水 before_score=80") && allPass;
  allPass = assertEqual(ledger.after_score, 83, "流水 after_score=83") && allPass;
  allPass = assertEqual(ledger.source_type, "评价", "流水 source_type='评价'") && allPass;
  allPass = assertEqual(ledger.reason_detail, "用户评价计分", "流水 reason_detail 正确") && allPass;

  const order2 = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status) VALUES (?, ?, ?, ?, ?, '已完成')",
    )
    .run("HK-TEST-EXC-02", workerId, residentId, "日常保洁", "2026-06-21 10:00");

  const r2 = creditService.applyForEvaluation(
    workerId,
    order2.lastInsertRowid,
    4.0,
    false,
    null,
  );
  const after2 = db
    .prepare("SELECT credit_score FROM workers WHERE id = ?")
    .get(workerId);
  allPass = assertEqual(r2.change, 1, "传统applyForEvaluation: 4.0→+1") && allPass;
  allPass = assertEqual(after2.credit_score, 84, "传统方式分数也正确（83→84）") && allPass;

  console.log(`  场景一结果: ${allPass ? "✅ 全部通过" : "❌ 存在失败"}`);
  return allPass;
}

function scenarioBadReviewAndAppeal(dbMod, creditRules, creditService) {
  console.log("\n=== 场景二：差评扣分 + 申诉成立恢复 ===");
  const db = dbMod.getDb();

  const worker = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 70)")
    .run("测试员-申诉", "13800000200");
  const workerId = worker.lastInsertRowid;

  const resident = db
    .prepare("INSERT INTO residents (name, phone) VALUES (?, ?)")
    .run("居民B", "13900000200");
  const residentId = resident.lastInsertRowid;

  const order = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status) VALUES (?, ?, ?, ?, ?, '已完成')",
    )
    .run("HK-TEST-APL-01", workerId, residentId, "老人陪护", "2026-06-20 08:00");
  const orderId = order.lastInsertRowid;

  const ev = db
    .prepare(
      `INSERT INTO evaluations (order_id, worker_id, resident_id, punctuality, professionalism, attitude, overall_score, is_bad_review, review_status)
       VALUES (?, ?, ?, 2, 2, 2, 2.0, 1, '已评价')`,
    )
    .run(orderId, workerId, residentId);
  const evaluationId = ev.lastInsertRowid;

  const badResult = creditRules.applyCreditChange(
    "EVALUATION",
    workerId,
    orderId,
    { overallScore: 2.0, isBadReview: true },
    { evaluationId },
  );
  const afterBad = db
    .prepare("SELECT credit_score, credit_tier FROM workers WHERE id = ?")
    .get(workerId);
  const badLedger = db
    .prepare(
      "SELECT * FROM credit_ledger WHERE worker_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(workerId);

  let allPass = true;
  allPass = assertEqual(badResult.change, -5, "差评扣分 = -5") && allPass;
  allPass = assertEqual(badResult.sourceType, "评价", "sourceType='评价'") && allPass;
  allPass = assertEqual(badResult.reason, "差评扣分（2分）", "reason 正确") && allPass;
  allPass = assertEqual(afterBad.credit_score, 65, "分数从70→65") && allPass;
  allPass = assertEqual(
    badLedger.reason_detail,
    "综合评分低于3分，判定为差评",
    "reason_detail 正确",
  ) && allPass;
  allPass = assertEqual(badLedger.evaluation_id, evaluationId, "流水关联 evaluation_id") && allPass;

  const appeal = db
    .prepare(
      "INSERT INTO appeals (evaluation_id, worker_id, reason, evidence, status) VALUES (?, ?, '交通封路', '交警截图', '复核中')",
    )
    .run(evaluationId, workerId);
  const appealId = appeal.lastInsertRowid;

  db.prepare(
    "UPDATE evaluations SET review_status = '申诉成立', is_bad_review = 0 WHERE id = ?",
  ).run(evaluationId);
  db.prepare(
    "UPDATE appeals SET status = '申诉成立' WHERE id = ?",
  ).run(appealId);

  const appealResult = creditRules.applyCreditChange(
    "REVERSE_BAD_REVIEW",
    workerId,
    orderId,
    { evaluationId },
    { evaluationId, appealId },
  );
  const afterAppeal = db
    .prepare("SELECT credit_score, credit_tier FROM workers WHERE id = ?")
    .get(workerId);
  const appealLedger = db
    .prepare(
      "SELECT * FROM credit_ledger WHERE worker_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(workerId);

  allPass = assertEqual(appealResult.change, 5, "申诉恢复 = +5") && allPass;
  allPass = assertEqual(appealResult.sourceType, "申诉", "sourceType='申诉'") && allPass;
  allPass = assertEqual(appealResult.reason, "差评撤销", "reason='差评撤销'") && allPass;
  allPass = assertEqual(afterAppeal.credit_score, 70, "分数从65→70（完全恢复）") && allPass;
  allPass = assertEqual(appealLedger.appeal_id, appealId, "流水关联 appeal_id") && allPass;

  const ledgers = db
    .prepare("SELECT * FROM credit_ledger WHERE worker_id = ? ORDER BY id ASC")
    .all(workerId);
  const net = ledgers.reduce((s, l) => s + l.change_amount, 0);
  allPass = assertEqual(net, 0, "差评+撤销 两条流水净值=0") && allPass;

  const legacyAppealTest = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 68)")
    .run("测试员-申诉-传统", "13800000250");
  const lwId = legacyAppealTest.lastInsertRowid;
  const lOrder = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status) VALUES (?, ?, ?, ?, ?, '已完成')",
    )
    .run("HK-TEST-APL-LEG-01", lwId, residentId, "日常保洁", "2026-06-21 08:00");
  const lEv = db
    .prepare(
      `INSERT INTO evaluations (order_id, worker_id, resident_id, punctuality, professionalism, attitude, overall_score, is_bad_review, review_status)
       VALUES (?, ?, ?, 1, 1, 2, 1.33, 1, '已评价')`,
    )
    .run(lOrder.lastInsertRowid, lwId, residentId);

  creditService.applyForEvaluation(lwId, lOrder.lastInsertRowid, 1.33, true, lEv.lastInsertRowid);
  const scoreAfterBad = db
    .prepare("SELECT credit_score FROM workers WHERE id = ?")
    .get(lwId).credit_score;
  assertEqual(scoreAfterBad, 63, "传统方式差评：68→63（-5）") || (allPass = false);

  const lAppeal = db
    .prepare(
      "INSERT INTO appeals (evaluation_id, worker_id, reason, status) VALUES (?, ?, 'test', '复核中')",
    )
    .run(lEv.lastInsertRowid, lwId);

  creditService.reverseEvaluationScore(lwId, lEv.lastInsertRowid, lAppeal.lastInsertRowid);
  const scoreAfterAppeal = db
    .prepare("SELECT credit_score FROM workers WHERE id = ?")
    .get(lwId).credit_score;
  allPass =
    assertEqual(scoreAfterAppeal, 68, "传统方式申诉恢复：63→68（完全一致）") && allPass;

  console.log(`  场景二结果: ${allPass ? "✅ 全部通过" : "❌ 存在失败"}`);
  return allPass;
}

function scenarioNoshow(dbMod, creditRules, creditService) {
  console.log("\n=== 场景三：爽约扣分（订单未完成，-15） ===");
  const db = dbMod.getDb();

  const worker = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 75)")
    .run("测试员-爽约", "13800000300");
  const workerId = worker.lastInsertRowid;

  const resident = db
    .prepare("INSERT INTO residents (name, phone) VALUES (?, ?)")
    .run("居民C", "13900000300");
  const residentId = resident.lastInsertRowid;

  const order = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status, has_noshow) VALUES (?, ?, ?, ?, ?, '已取消', 1)",
    )
    .run("HK-TEST-NO-01", workerId, residentId, "日常保洁", "2026-06-21 10:00");
  const orderId = order.lastInsertRowid;

  const result = creditRules.applyCreditChange("NOSHOW", workerId, orderId, {});
  const after = db
    .prepare("SELECT credit_score, credit_tier FROM workers WHERE id = ?")
    .get(workerId);
  const ledger = db
    .prepare(
      "SELECT * FROM credit_ledger WHERE worker_id = ? ORDER BY id DESC LIMIT 1",
    )
    .get(workerId);

  let allPass = true;
  allPass = assertEqual(result.success, true, "success=true") && allPass;
  allPass = assertEqual(result.change, -15, "爽约扣分 = -15") && allPass;
  allPass = assertEqual(result.sourceType, "爽约", "sourceType='爽约'") && allPass;
  allPass = assertEqual(result.reason, "爽约扣分", "reason='爽约扣分'") && allPass;
  allPass = assertEqual(after.credit_score, 60, "分数从75→60") && allPass;
  allPass = assertEqual(after.credit_tier, "普通", "60分属于'普通'") && allPass;
  allPass = assertEqual(ledger.order_id, orderId, "流水关联 order_id") && allPass;
  allPass = assertEqual(ledger.reason_detail, "未按时到达服务地点", "reason_detail 正确") && allPass;

  const worker2 = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 73)")
    .run("测试员-爽约-传统", "13800000350");
  const w2Id = worker2.lastInsertRowid;
  const order2 = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status, has_noshow) VALUES (?, ?, ?, ?, ?, '已取消', 1)",
    )
    .run("HK-TEST-NO-LEG-01", w2Id, residentId, "日常保洁", "2026-06-21 11:00");

  creditService.applyForNoshow(w2Id, order2.lastInsertRowid);
  const s2 = db.prepare("SELECT credit_score FROM workers WHERE id = ?").get(w2Id).credit_score;
  allPass = assertEqual(s2, 58, "传统applyForNoshow: 73→58（-15）一致") && allPass;

  console.log(`  场景三结果: ${allPass ? "✅ 全部通过" : "❌ 存在失败"}`);
  return allPass;
}

function scenarioEdgeCases(dbMod, creditRules) {
  console.log("\n=== 场景四：边界与完单/投诉场景 ===");
  const db = dbMod.getDb();

  let allPass = true;

  const wh = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 99)")
    .run("测试-上限", "13800000400");
  const rh = db
    .prepare("INSERT INTO residents (name, phone) VALUES (?, ?)")
    .run("RH", "13900000400");
  const oh = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status) VALUES (?, ?, ?, ?, ?, '已完成')",
    )
    .run("HK-TEST-EDGE-1", wh.lastInsertRowid, rh.lastInsertRowid, "月嫂", "2026-06-21 08:00");

  const rh_ = creditRules.applyCreditChange(
    "EVALUATION",
    wh.lastInsertRowid,
    oh.lastInsertRowid,
    { overallScore: 5.0, isBadReview: false },
    {},
  );
  allPass =
    assertEqual(
      rh_.change,
      1,
      "钳制: 99+3=102→实际+1（因为钳制到100）",
    ) && allPass;
  allPass =
    assertEqual(
      db.prepare("SELECT credit_score FROM workers WHERE id = ?").get(wh.lastInsertRowid)
        .credit_score,
      100,
      "钳制后分数=100",
    ) && allPass;

  const wl = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 8)")
    .run("测试-下限", "13800000500");
  const ol = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status) VALUES (?, ?, ?, ?, ?, '已取消')",
    )
    .run("HK-TEST-EDGE-2", wl.lastInsertRowid, rh.lastInsertRowid, "日常保洁", "2026-06-21 09:00");
  const rl = creditRules.applyCreditChange(
    "NOSHOW",
    wl.lastInsertRowid,
    ol.lastInsertRowid,
    {},
  );
  allPass =
    assertEqual(rl.change, -8, "钳制: 8-15=-7→实际-8（钳制到0）") && allPass;

  const wo = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 65)")
    .run("测试-完单", "13800000600");
  const oo = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status) VALUES (?, ?, ?, ?, ?, '已完成')",
    )
    .run(
      "HK-TEST-EDGE-3",
      wo.lastInsertRowid,
      rh.lastInsertRowid,
      "日常保洁",
      "2026-06-21 10:00",
    );
  const ro = creditRules.applyCreditChange(
    "ORDER_COMPLETE",
    wo.lastInsertRowid,
    oo.lastInsertRowid,
    {},
  );
  allPass = assertEqual(ro.change, 1, "完单加分 = +1") && allPass;
  allPass = assertEqual(ro.sourceType, "完单", "sourceType='完单'") && allPass;

  const wc = db
    .prepare("INSERT INTO workers (name, phone, credit_score) VALUES (?, ?, 82)")
    .run("测试-投诉", "13800000700");
  const oc = db
    .prepare(
      "INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status) VALUES (?, ?, ?, ?, ?, '已完成')",
    )
    .run(
      "HK-TEST-EDGE-4",
      wc.lastInsertRowid,
      rh.lastInsertRowid,
      "日常保洁",
      "2026-06-21 11:00",
    );
  const rc = creditRules.applyCreditChange(
    "COMPLAINT",
    wc.lastInsertRowid,
    oc.lastInsertRowid,
    { note: "服务态度恶劣" },
  );
  allPass = assertEqual(rc.change, -10, "投诉扣分 = -10") && allPass;
  allPass = assertEqual(rc.sourceType, "投诉", "sourceType='投诉'") && allPass;
  allPass =
    assertEqual(rc.reasonDetail, "服务态度恶劣", "投诉 reasonDetail 携带 note") && allPass;

  console.log(`  场景四结果: ${allPass ? "✅ 全部通过" : "❌ 存在失败"}`);
  return allPass;
}

function main() {
  console.log("=".repeat(72));
  console.log("  信用分规则层重构 — 结果验证");
  console.log("  样例: 好评加分 / 差评申诉成立 / 爽约扣分");
  console.log("=".repeat(72));

  _backupAndSwap();

  let results = [];

  try {
    const dbMod = require("./src/db");
    dbMod.initDatabase();
    const creditRules = require("./src/services/creditRules");
    const creditService = require("./src/services/creditService");

    results.push(["场景0：纯规则一致性", scenarioPureRuleComparison()]);
    results.push(["场景一：好评加分档位", scenarioExcellentReview(dbMod, creditRules, creditService)]);
    results.push([
      "场景二：差评扣分 + 申诉成立恢复",
      scenarioBadReviewAndAppeal(dbMod, creditRules, creditService),
    ]);
    results.push(["场景三：爽约扣分", scenarioNoshow(dbMod, creditRules, creditService)]);
    results.push(["场景四：边界钳制/完单/投诉", scenarioEdgeCases(dbMod, creditRules)]);
  } catch (e) {
    console.error("\n❌ 测试过程中发生异常:", e.message);
    console.error(e.stack);
  } finally {
    _restoreFromBackup();
  }

  console.log("\n" + "=".repeat(72));
  console.log("  验证汇总");
  console.log("=".repeat(72));

  let totalPass = 0;
  for (const [name, pass] of results) {
    const mark = pass ? "✅" : "❌";
    console.log(`  ${mark}  ${name}`);
    if (pass) totalPass++;
  }
  console.log(`\n  通过: ${totalPass} / ${results.length}`);

  if (totalPass === results.length && results.length > 0) {
    console.log(
      "\n🎉 所有样例通过！重构后好评加分、差评申诉、爽约扣分结果完全不变。",
    );
    process.exit(0);
  } else {
    console.log("\n⚠️  存在失败项，请对照上述细节检查。");
    process.exit(1);
  }
}

main();
