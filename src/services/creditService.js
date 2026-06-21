const { getDb } = require("../db");
const creditRules = require("./creditRules");

const {
  SOURCE_TYPES,
  SOURCE_META,
  CREDIT_TIER_CONFIG,
  SCORE_RULES,
  FLUCTUATION_RULES,
  calculateTier,
  getScoreImpactByReview,
  applyCreditChange,
  detectFluctuation,
  detectAndCreateAlert,
  runFluctuationScan,
} = creditRules;

function addCreditLedger(
  workerId,
  orderId,
  changeAmount,
  sourceType,
  reason,
  reasonDetail,
  extraIds = {},
) {
  const result = applyCreditChange(
    "MANUAL_ADJUST",
    workerId,
    orderId,
    { changeAmount, reason, reasonDetail },
    extraIds,
  );
  if (!result || result.success === false) return null;
  return {
    ledgerId: result.ledgerId,
    before: result.before,
    after: result.after,
    change: result.change,
    tier: result.tier,
    prevTier: result.prevTier,
    tierChanged: result.tierChanged,
    sourceType: sourceType || result.sourceType,
    alert: result.alert,
  };
}

function applyForOrderComplete(workerId, orderId) {
  const result = applyCreditChange("ORDER_COMPLETE", workerId, orderId, {});
  if (!result || result.success === false) return null;
  return {
    ledgerId: result.ledgerId,
    before: result.before,
    after: result.after,
    change: result.change,
    tier: result.tier,
    prevTier: result.prevTier,
    tierChanged: result.tierChanged,
    sourceType: result.sourceType,
    alert: result.alert,
  };
}

function applyForEvaluation(
  workerId,
  orderId,
  overallScore,
  isBadReview,
  evaluationId,
) {
  const result = applyCreditChange(
    "EVALUATION",
    workerId,
    orderId,
    { overallScore, isBadReview },
    { evaluationId },
  );
  if (!result || result.success === false) return null;
  return {
    ledgerId: result.ledgerId,
    before: result.before,
    after: result.after,
    change: result.change,
    tier: result.tier,
    prevTier: result.prevTier,
    tierChanged: result.tierChanged,
    sourceType: result.sourceType,
    alert: result.alert,
  };
}

function applyForComplaint(workerId, orderId, note) {
  const result = applyCreditChange("COMPLAINT", workerId, orderId, { note });
  if (!result || result.success === false) return null;
  return {
    ledgerId: result.ledgerId,
    before: result.before,
    after: result.after,
    change: result.change,
    tier: result.tier,
    prevTier: result.prevTier,
    tierChanged: result.tierChanged,
    sourceType: result.sourceType,
    alert: result.alert,
  };
}

function applyForNoshow(workerId, orderId) {
  const result = applyCreditChange("NOSHOW", workerId, orderId, {});
  if (!result || result.success === false) return null;
  return {
    ledgerId: result.ledgerId,
    before: result.before,
    after: result.after,
    change: result.change,
    tier: result.tier,
    prevTier: result.prevTier,
    tierChanged: result.tierChanged,
    sourceType: result.sourceType,
    alert: result.alert,
  };
}

function applyForAppealWon(workerId, evaluationId, appealId) {
  const db = getDb();
  const ev = db
    .prepare("SELECT * FROM evaluations WHERE id = ?")
    .get(evaluationId);
  if (!ev) return null;

  const result = applyCreditChange(
    "APPEAL_WON",
    workerId,
    ev.order_id,
    { evaluationId },
    { evaluationId, appealId },
  );
  if (!result || result.success === false) return null;
  return {
    ledgerId: result.ledgerId,
    before: result.before,
    after: result.after,
    change: result.change,
    tier: result.tier,
    prevTier: result.prevTier,
    tierChanged: result.tierChanged,
    sourceType: result.sourceType,
    alert: result.alert,
  };
}

function reverseEvaluationScore(workerId, evaluationId, appealId) {
  const db = getDb();
  const ev = db
    .prepare("SELECT * FROM evaluations WHERE id = ?")
    .get(evaluationId);
  if (!ev) return null;

  const originalImpact = getScoreImpactByReview(ev.overall_score);
  if (originalImpact >= 0) return null;

  const result = applyCreditChange(
    "REVERSE_BAD_REVIEW",
    workerId,
    ev.order_id,
    { evaluationId },
    { evaluationId, appealId },
  );
  if (!result || result.success === false) return null;
  return {
    ledgerId: result.ledgerId,
    before: result.before,
    after: result.after,
    change: result.change,
    tier: result.tier,
    prevTier: result.prevTier,
    tierChanged: result.tierChanged,
    sourceType: result.sourceType,
    alert: result.alert,
  };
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
    .prepare(
      "SELECT id, name, credit_score FROM workers WHERE credit_tier = ? ORDER BY credit_score DESC",
    )
    .all(tierName);
  return {
    ...tier,
    workerCount: workers.length,
    workers,
  };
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
  sql +=
    " ORDER BY CASE ca.alert_level WHEN '严重' THEN 1 WHEN '重要' THEN 2 WHEN '提醒' THEN 3 END, ca.created_at DESC LIMIT 100";
  return db.prepare(sql).all(...params);
}

function markAlertRead(alertId) {
  const db = getDb();
  db.prepare("UPDATE credit_alerts SET is_read = 1 WHERE id = ?").run(alertId);
  return { success: true };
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
