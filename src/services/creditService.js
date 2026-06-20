const { getDb } = require("../db");

const CREDIT_TIER_CONFIG = [
  {
    tier: "金牌",
    min: 90,
    max: 100,
    priority: 4,
    allowedServices: "全品类",
    desc: "优先派单，可接高价值单",
  },
  {
    tier: "优秀",
    min: 78,
    max: 89,
    priority: 3,
    allowedServices: "多数品类",
    desc: "正常派单，可接中等价值单",
  },
  {
    tier: "普通",
    min: 60,
    max: 77,
    priority: 2,
    allowedServices: "基础品类",
    desc: "普通派单，基础服务",
  },
  {
    tier: "受限",
    min: 0,
    max: 59,
    priority: 1,
    allowedServices: "限制品类",
    desc: "限制派单，需培训提升",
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
  reason,
  reasonDetail,
) {
  const db = getDb();
  const worker = db
    .prepare("SELECT credit_score FROM workers WHERE id = ?")
    .get(workerId);
  if (!worker) return null;

  if (orderId) {
    const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
    if (!order) return null;

    const validReasonsForIncomplete = ["申诉成功恢复", "差评撤销"];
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

  const insert = db.prepare(`
    INSERT INTO credit_ledger (worker_id, order_id, change_amount, before_score, after_score, reason, reason_detail)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);
  const result = insert.run(
    workerId,
    orderId,
    actualChange,
    before,
    after,
    reason,
    reasonDetail || null,
  );

  db.prepare(
    "UPDATE workers SET credit_score = ?, credit_tier = ? WHERE id = ?",
  ).run(after, tier.tier, workerId);

  return {
    ledgerId: result.lastInsertRowid,
    before,
    after,
    change: actualChange,
    tier: tier.tier,
  };
}

function applyForOrderComplete(workerId, orderId) {
  return addCreditLedger(
    workerId,
    orderId,
    SCORE_RULES.ORDER_COMPLETE,
    "完成订单",
    "按时完成服务订单",
  );
}

function applyForEvaluation(workerId, orderId, overallScore, isBadReview) {
  const impact = getScoreImpactByReview(overallScore);
  const reason =
    impact >= 0
      ? `评价加分（${overallScore}分）`
      : `差评扣分（${overallScore}分）`;
  const detail = isBadReview ? "综合评分低于3分，判定为差评" : "用户评价计分";
  return addCreditLedger(workerId, orderId, impact, reason, detail);
}

function applyForComplaint(workerId, orderId, note) {
  return addCreditLedger(
    workerId,
    orderId,
    SCORE_RULES.COMPLAINT_PENALTY,
    "投诉扣分",
    note || "用户投诉",
  );
}

function applyForNoshow(workerId, orderId) {
  return addCreditLedger(
    workerId,
    orderId,
    SCORE_RULES.NOSHOW_PENALTY,
    "爽约扣分",
    "未按时到达服务地点",
  );
}

function applyForAppealWon(workerId, evaluationId) {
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
    "申诉成功恢复",
    `评价ID:${evaluationId} 申诉成立，撤销原差评扣分${Math.abs(originalImpact)}分`,
  );
}

function reverseEvaluationScore(workerId, evaluationId) {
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
    "差评撤销",
    `评价ID:${evaluationId} 申诉成立，撤销原差评扣分${reverseAmount}分`,
  );
}

function getWorkerLedger(workerId, limit = 50) {
  const db = getDb();
  return db
    .prepare(
      `
    SELECT cl.*, o.order_no, o.service_type
    FROM credit_ledger cl
    LEFT JOIN orders o ON o.id = cl.order_id
    WHERE cl.worker_id = ?
    ORDER BY cl.created_at DESC
    LIMIT ?
  `,
    )
    .all(workerId, limit);
}

function getAllTierConfig() {
  return CREDIT_TIER_CONFIG;
}

module.exports = {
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
  getAllTierConfig,
  CREDIT_TIER_CONFIG,
  SCORE_RULES,
};
