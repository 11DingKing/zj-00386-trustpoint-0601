const { getDb } = require("../db");

const SOURCE_TYPES = {
  ORDER_COMPLETE: "完单",
  EVALUATION: "评价",
  COMPLAINT: "投诉",
  NOSHOW: "爽约",
  APPEAL: "申诉",
  OTHER: "其他",
};

const SOURCE_META = {
  完单: { label: "完成订单", icon: "✓", positive: true },
  评价: { label: "用户评价", icon: "★", positive: null },
  投诉: { label: "用户投诉", icon: "!", positive: false },
  爽约: { label: "未到场爽约", icon: "×", positive: false },
  申诉: { label: "申诉结果", icon: "⚖", positive: true },
  其他: { label: "其他调整", icon: "·", positive: null },
};

const CREDIT_TIER_CONFIG = [
  {
    tier: "金牌",
    min: 90,
    max: 100,
    priority: 4,
    color: "#f5a623",
    allowedServices: ["月嫂", "育儿嫂", "高端保洁", "家电深度清洗", "日常保洁", "基础家务", "老人陪护", "简单做饭"],
    allowedServicesText: "全品类",
    dispatchBias: 1.5,
    desc: "优先派单，可接高价值单，在推荐排序中置顶",
    benefits: ["专属高价值订单池", "派单权重×1.5", "金牌标识展示", "平台活动优先邀请"],
  },
  {
    tier: "优秀",
    min: 78,
    max: 89,
    priority: 3,
    color: "#4a90e2",
    allowedServices: ["育儿嫂", "高端保洁", "家电深度清洗", "日常保洁", "基础家务", "老人陪护", "简单做饭"],
    allowedServicesText: "多数品类",
    dispatchBias: 1.1,
    desc: "正常派单，可接中等价值单",
    benefits: ["多数品类可接单", "派单权重×1.1", "优秀标识展示"],
  },
  {
    tier: "普通",
    min: 60,
    max: 77,
    priority: 2,
    color: "#7aa87a",
    allowedServices: ["日常保洁", "基础家务", "老人陪护", "简单做饭"],
    allowedServicesText: "基础品类",
    dispatchBias: 1.0,
    desc: "普通派单，仅基础服务",
    benefits: ["基础品类可接单", "标准派单权重"],
  },
  {
    tier: "受限",
    min: 0,
    max: 59,
    priority: 1,
    color: "#e74c3c",
    allowedServices: ["日常保洁"],
    allowedServicesText: "限制品类",
    dispatchBias: 0.5,
    desc: "限制派单，需参加信用培训提升",
    benefits: ["仅日常保洁可接", "派单权重×0.5", "建议完成信用提升培训"],
  },
];

const SCORE_RULES = {
  EXCELLENT_REVIEW_BONUS: 3,
  GOOD_REVIEW_BONUS: 1,
  NEUTRAL_REVIEW: 0,
  BAD_REVIEW_PENALTY: -5,
  ORDER_COMPLETE: 1,
  COMPLAINT_PENALTY: -10,
  NOSHOW_PENALTY: -15,
  APPEAL_WON_RESTORE: 5,
};

const FLUCTUATION_RULES = [
  { periodDays: 1, dropThreshold: 10, riseThreshold: 15, level: "严重" },
  { periodDays: 3, dropThreshold: 15, riseThreshold: 20, level: "重要" },
  { periodDays: 7, dropThreshold: 20, riseThreshold: 25, level: "提醒" },
];

function calculateTier(score) {
  const s = Math.max(0, Math.min(100, score));
  for (const t of CREDIT_TIER_CONFIG) {
    if (s >= t.min && s <= t.max) return t;
  }
  return CREDIT_TIER_CONFIG[CREDIT_TIER_CONFIG.length - 1];
}

function getScoreImpactByReview(overallScore) {
  if (overallScore >= 4.8) return SCORE_RULES.EXCELLENT_REVIEW_BONUS;
  if (overallScore >= 4.0) return SCORE_RULES.GOOD_REVIEW_BONUS;
  if (overallScore >= 3.0) return SCORE_RULES.NEUTRAL_REVIEW;
  return SCORE_RULES.BAD_REVIEW_PENALTY;
}

function addCreditLedger(
  workerId,
  orderId,
  changeAmount,
  sourceType,
  reason,
  reasonDetail,
  extraIds = {},
) {
  const db = getDb();
  const worker = db
    .prepare("SELECT credit_score FROM workers WHERE id = ?")
    .get(workerId);
  if (!worker) return null;

  if (orderId) {
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
    if (!order) return null;

    const validReasonsForIncomplete = ["申诉成功恢复", "差评撤销", "爽约扣分"];
    if (
      order.status !== "已完成" &&
      !validReasonsForIncomplete.includes(reason)
    ) {
      console.warn(
        `[credit] 跳过未完成订单的信用分变更: orderId=${orderId}, status=${order.status}, reason=${reason}`,
      );
      return null;
    }

    if (order.worker_id !== workerId) {
      console.warn(
        `[credit] 订单与人员不匹配: orderId=${orderId}, orderWorker=${order.worker_id}, workerId=${workerId}`,
      );
      return null;
    }
  }

  const before = worker.credit_score;
  const rawAfter = before + changeAmount;
  const after = Math.max(0, Math.min(100, rawAfter));
  const actualChange = after - before;

  const tier = calculateTier(after);
  const prevTier = calculateTier(before);
  const tierChanged = tier.tier !== prevTier.tier;

  const insert = db.prepare(`
    INSERT INTO credit_ledger (worker_id, order_id, evaluation_id, appeal_id, change_amount, before_score, after_score, source_type, reason, reason_detail)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const result = insert.run(
    workerId,
    orderId || null,
    extraIds.evaluationId || null,
    extraIds.appealId || null,
    actualChange,
    before,
    after,
    sourceType || SOURCE_TYPES.OTHER,
    reason,
    reasonDetail || null,
  );

  db.prepare(
    "UPDATE workers SET credit_score = ?, credit_tier = ? WHERE id = ?",
  ).run(after, tier.tier, workerId);

  if (tierChanged) {
    console.log(
      `[credit] 档位变动 worker=${workerId} ${prevTier.tier} → ${tier.tier} (${before} → ${after})`,
    );
  }

  const fluctuationAlert = detectAndCreateAlert(workerId);

  return {
    ledgerId: result.lastInsertRowid,
    before,
    after,
    change: actualChange,
    tier: tier.tier,
    prevTier: prevTier.tier,
    tierChanged,
    sourceType: sourceType || SOURCE_TYPES.OTHER,
    alert: fluctuationAlert,
  };
}

function applyForOrderComplete(workerId, orderId) {
  return addCreditLedger(
    workerId,
    orderId,
    SCORE_RULES.ORDER_COMPLETE,
    SOURCE_TYPES.ORDER_COMPLETE,
    "完成订单",
    "按时完成服务订单",
  );
}

function applyForEvaluation(workerId, orderId, overallScore, isBadReview, evaluationId) {
  const impact = getScoreImpactByReview(overallScore);
  const reason =
    impact >= 0
      ? `评价加分（${overallScore}分）`
      : `差评扣分（${overallScore}分）`;
  const detail = isBadReview ? "综合评分低于3分，判定为差评" : "用户评价计分";
  return addCreditLedger(
    workerId,
    orderId,
    impact,
    SOURCE_TYPES.EVALUATION,
    reason,
    detail,
    { evaluationId },
  );
}

function applyForComplaint(workerId, orderId, note) {
  return addCreditLedger(
    workerId,
    orderId,
    SCORE_RULES.COMPLAINT_PENALTY,
    SOURCE_TYPES.COMPLAINT,
    "投诉扣分",
    note || "用户投诉",
  );
}

function applyForNoshow(workerId, orderId) {
  return addCreditLedger(
    workerId,
    orderId,
    SCORE_RULES.NOSHOW_PENALTY,
    SOURCE_TYPES.NOSHOW,
    "爽约扣分",
    "未按时到达服务地点",
  );
}

function applyForAppealWon(workerId, evaluationId, appealId) {
  const db = getDb();
  const ev = db
    .prepare("SELECT * FROM evaluations WHERE id = ?")
    .get(evaluationId);
  if (!ev) return null;

  const orderId = ev.order_id;
  const originalImpact = getScoreImpactByReview(ev.overall_score);
  const restoreAmount = Math.abs(originalImpact);

  return addCreditLedger(
    workerId,
    orderId,
    restoreAmount,
    SOURCE_TYPES.APPEAL,
    "申诉成功恢复",
    `评价ID:${evaluationId} 申诉成立，撤销原差评扣分${Math.abs(originalImpact)}分`,
    { evaluationId, appealId },
  );
}

function reverseEvaluationScore(workerId, evaluationId, appealId) {
  const db = getDb();
  const ev = db
    .prepare("SELECT * FROM evaluations WHERE id = ?")
    .get(evaluationId);
  if (!ev) return null;

  const originalImpact = getScoreImpactByReview(ev.overall_score);
  if (originalImpact >= 0) return null;

  const orderId = ev.order_id;
  const reverseAmount = Math.abs(originalImpact);

  return addCreditLedger(
    workerId,
    orderId,
    reverseAmount,
    SOURCE_TYPES.APPEAL,
    "差评撤销",
    `评价ID:${evaluationId} 申诉成立，撤销原差评扣分${reverseAmount}分`,
    { evaluationId, appealId },
  );
}

function getWorkerLedger(workerId, limit = 50, sourceType) {
  const db = getDb();
  let sql = `
    SELECT cl.*, o.order_no, o.service_type,
      ev.overall_score, ev.punctuality, ev.professionalism, ev.attitude,
      ap.status AS appeal_status
    FROM credit_ledger cl
    LEFT JOIN orders o ON o.id = cl.order_id
    LEFT JOIN evaluations ev ON ev.id = cl.evaluation_id
    LEFT JOIN appeals ap ON ap.id = cl.appeal_id
    WHERE cl.worker_id = ?
  `;
  const params = [workerId];
  if (sourceType) {
    sql += " AND cl.source_type = ?";
    params.push(sourceType);
  }
  sql += " ORDER BY cl.created_at DESC LIMIT ?";
  params.push(limit);
  return db.prepare(sql).all(...params);
}

function getWorkerCreditExplanation(workerId) {
  const db = getDb();
  const worker = db.prepare("SELECT * FROM workers WHERE id = ?").get(workerId);
  if (!worker) return null;

  const tier = calculateTier(worker.credit_score);

  const ledgerAll = db
    .prepare(
      `SELECT source_type, SUM(change_amount) AS total, COUNT(*) AS cnt
       FROM credit_ledger WHERE worker_id = ? GROUP BY source_type`,
    )
    .all(workerId);

  const sourceBreakdown = {};
  for (const st of Object.values(SOURCE_TYPES)) {
    const found = ledgerAll.find((r) => r.source_type === st);
    sourceBreakdown[st] = {
      meta: SOURCE_META[st],
      totalChange: found ? found.total : 0,
      count: found ? found.cnt : 0,
    };
  }

  const recent30 = db
    .prepare(
      `SELECT * FROM credit_ledger
       WHERE worker_id = ? AND created_at >= datetime('now','localtime','-30 days')
       ORDER BY created_at DESC`,
    )
    .all(workerId);

  const nextTier = CREDIT_TIER_CONFIG.find((t) => t.min > worker.credit_score);
  const prevTier = [...CREDIT_TIER_CONFIG]
    .reverse()
    .find((t) => t.max < worker.credit_score);

  const toNextTier = nextTier
    ? { tier: nextTier.tier, needed: nextTier.min - worker.credit_score }
    : null;
  const toPrevTier = prevTier
    ? { tier: prevTier.tier, risk: worker.credit_score - prevTier.max }
    : null;

  const alerts = listCreditAlerts(workerId, 5);

  return {
    workerId: worker.id,
    workerName: worker.name,
    currentScore: worker.credit_score,
    currentTier: worker.credit_tier,
    tierDetail: {
      ...tier,
      scorePosition: worker.credit_score - tier.min,
      tierRange: tier.max - tier.min,
    },
    sourceBreakdown,
    recentChanges: recent30,
    pathToNext: toNextTier,
    riskToPrev: toPrevTier,
    rulesReference: {
      scoreRules: SCORE_RULES,
      sourceTypes: SOURCE_META,
    },
    recentAlerts: alerts,
  };
}

function getAllTierConfig() {
  return CREDIT_TIER_CONFIG.map((t) => ({
    tier: t.tier,
    min: t.min,
    max: t.max,
    priority: t.priority,
    color: t.color,
    allowedServices: t.allowedServices,
    allowedServicesText: t.allowedServicesText,
    dispatchBias: t.dispatchBias,
    desc: t.desc,
    benefits: t.benefits,
  }));
}

function getTierDetail(tierName) {
  const tier = CREDIT_TIER_CONFIG.find((t) => t.tier === tierName);
  if (!tier) return null;
  const db = getDb();
  const workers = db
    .prepare("SELECT id, name, credit_score FROM workers WHERE credit_tier = ? ORDER BY credit_score DESC")
    .all(tierName);
  return {
    ...tier,
    workerCount: workers.length,
    workers,
  };
}

function detectFluctuation(workerId) {
  const db = getDb();
  const worker = db.prepare("SELECT credit_score FROM workers WHERE id = ?").get(workerId);
  if (!worker) return null;

  const triggered = [];
  for (const rule of FLUCTUATION_RULES) {
    const oldest = db
      .prepare(
        `SELECT after_score FROM credit_ledger
         WHERE worker_id = ? AND created_at <= datetime('now','localtime',?)
         ORDER BY created_at ASC LIMIT 1`,
      )
      .get(workerId, `-${rule.periodDays} days`);

    if (!oldest) continue;
    const diff = worker.credit_score - oldest.after_score;

    if (diff <= -rule.dropThreshold) {
      triggered.push({
        periodDays: rule.periodDays,
        level: rule.level,
        direction: "下跌",
        change: diff,
        threshold: rule.dropThreshold,
      });
    } else if (diff >= rule.riseThreshold) {
      triggered.push({
        periodDays: rule.periodDays,
        level: rule.level,
        direction: "上涨",
        change: diff,
        threshold: rule.riseThreshold,
      });
    }
  }
  return triggered;
}

function detectAndCreateAlert(workerId) {
  const fluctuations = detectFluctuation(workerId);
  if (!fluctuations || fluctuations.length === 0) return null;

  const db = getDb();
  const created = [];
  for (const f of fluctuations) {
    const recent = db
      .prepare(
        `SELECT * FROM credit_alerts
         WHERE worker_id = ? AND alert_type = ? AND period_days = ?
         AND created_at >= datetime('now','localtime','-1 day')
         ORDER BY created_at DESC LIMIT 1`,
      )
      .get(workerId, `信用分${f.direction}`, f.periodDays);

    if (recent) continue;

    const msg =
      f.direction === "下跌"
        ? `近${f.periodDays}天信用分下跌 ${Math.abs(f.change)} 分，已超过${f.threshold}分预警线`
        : `近${f.periodDays}天信用分上涨 ${f.change} 分，提升显著（阈值${f.threshold}分）`;

    const result = db
      .prepare(
        `INSERT INTO credit_alerts (worker_id, alert_type, alert_level, score_change, period_days, message)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(workerId, `信用分${f.direction}`, f.level, f.change, f.periodDays, msg);
    created.push({ id: result.lastInsertRowid, ...f, message: msg });
  }
  return created.length > 0 ? created : null;
}

function listCreditAlerts(workerId, limit = 20) {
  const db = getDb();
  let sql = `
    SELECT ca.*, w.name AS worker_name
    FROM credit_alerts ca
    JOIN workers w ON w.id = ca.worker_id
  `;
  const params = [];
  if (workerId) {
    sql += " WHERE ca.worker_id = ?";
    params.push(workerId);
  }
  sql += " ORDER BY ca.created_at DESC LIMIT ?";
  params.push(limit);
  return db.prepare(sql).all(...params);
}

function listAllCreditAlerts({ unreadOnly, level } = {}) {
  const db = getDb();
  let sql = `
    SELECT ca.*, w.name AS worker_name, w.credit_score, w.credit_tier
    FROM credit_alerts ca
    JOIN workers w ON w.id = ca.worker_id
    WHERE 1=1
  `;
  const params = [];
  if (unreadOnly) {
    sql += " AND ca.is_read = 0";
    params.push();
  }
  if (level) {
    sql += " AND ca.alert_level = ?";
    params.push(level);
  }
  sql += " ORDER BY CASE ca.alert_level WHEN '严重' THEN 1 WHEN '重要' THEN 2 WHEN '提醒' THEN 3 END, ca.created_at DESC LIMIT 100";
  return db.prepare(sql).all(...params);
}

function markAlertRead(alertId) {
  const db = getDb();
  db.prepare("UPDATE credit_alerts SET is_read = 1 WHERE id = ?").run(alertId);
  return { success: true };
}

function runFluctuationScan() {
  const db = getDb();
  const workers = db.prepare("SELECT id FROM workers").all();
  const allAlerts = [];
  for (const w of workers) {
    const alerts = detectAndCreateAlert(w.id);
    if (alerts) allAlerts.push(...alerts.map((a) => ({ workerId: w.id, ...a })));
  }
  return { scanned: workers.length, newAlerts: allAlerts.length, alerts: allAlerts };
}

module.exports = {
  SOURCE_TYPES,
  SOURCE_META,
  CREDIT_TIER_CONFIG,
  SCORE_RULES,
  FLUCTUATION_RULES,
  calculateTier,
  getScoreImpactByReview,
  addCreditLedger,
  applyForOrderComplete,
  applyForEvaluation,
  applyForComplaint,
  applyForNoshow,
  applyForAppealWon,
  reverseEvaluationScore,
  getWorkerLedger,
  getWorkerCreditExplanation,
  getAllTierConfig,
  getTierDetail,
  detectFluctuation,
  detectAndCreateAlert,
  listCreditAlerts,
  listAllCreditAlerts,
  markAlertRead,
  runFluctuationScan,
};
