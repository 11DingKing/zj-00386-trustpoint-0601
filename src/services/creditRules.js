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

const VALID_INCOMPLETE_ORDER_REASONS = [
  "申诉成功恢复",
  "差评撤销",
  "爽约扣分",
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

const SCENARIO_RULES = {
  ORDER_COMPLETE: {
    sourceType: SOURCE_TYPES.ORDER_COMPLETE,
    compute: (ctx) => ({
      changeAmount: SCORE_RULES.ORDER_COMPLETE,
      reason: "完成订单",
      reasonDetail: "按时完成服务订单",
    }),
    validate: (ctx, db) => null,
  },

  EVALUATION: {
    sourceType: SOURCE_TYPES.EVALUATION,
    compute: (ctx) => {
      const { overallScore, isBadReview } = ctx;
      const impact = getScoreImpactByReview(overallScore);
      const reason =
        impact >= 0
          ? `评价加分（${overallScore}分）`
          : `差评扣分（${overallScore}分）`;
      const reasonDetail = isBadReview
        ? "综合评分低于3分，判定为差评"
        : "用户评价计分";
      return { changeAmount: impact, reason, reasonDetail };
    },
    validate: (ctx, db) => null,
  },

  COMPLAINT: {
    sourceType: SOURCE_TYPES.COMPLAINT,
    compute: (ctx) => ({
      changeAmount: SCORE_RULES.COMPLAINT_PENALTY,
      reason: "投诉扣分",
      reasonDetail: ctx.note || "用户投诉",
    }),
    validate: (ctx, db) => null,
  },

  NOSHOW: {
    sourceType: SOURCE_TYPES.NOSHOW,
    compute: (ctx) => ({
      changeAmount: SCORE_RULES.NOSHOW_PENALTY,
      reason: "爽约扣分",
      reasonDetail: "未按时到达服务地点",
    }),
    validate: (ctx, db) => null,
  },

  APPEAL_WON: {
    sourceType: SOURCE_TYPES.APPEAL,
    compute: (ctx) => {
      const { evaluationId } = ctx;
      const db = getDb();
      const ev = db
        .prepare("SELECT * FROM evaluations WHERE id = ?")
        .get(evaluationId);
      if (!ev) return null;
      const originalImpact = getScoreImpactByReview(ev.overall_score);
      const restoreAmount = Math.abs(originalImpact);
      return {
        changeAmount: restoreAmount,
        reason: "申诉成功恢复",
        reasonDetail: `评价ID:${evaluationId} 申诉成立，撤销原差评扣分${Math.abs(originalImpact)}分`,
      };
    },
    validate: (ctx, db) => {
      const { evaluationId } = ctx;
      const ev = db
        .prepare("SELECT * FROM evaluations WHERE id = ?")
        .get(evaluationId);
      if (!ev) return { success: false, message: "评价不存在" };
      return null;
    },
  },

  REVERSE_BAD_REVIEW: {
    sourceType: SOURCE_TYPES.APPEAL,
    compute: (ctx) => {
      const { evaluationId } = ctx;
      const db = getDb();
      const ev = db
        .prepare("SELECT * FROM evaluations WHERE id = ?")
        .get(evaluationId);
      if (!ev) return null;
      const originalImpact = getScoreImpactByReview(ev.overall_score);
      if (originalImpact >= 0) return null;
      const reverseAmount = Math.abs(originalImpact);
      return {
        changeAmount: reverseAmount,
        reason: "差评撤销",
        reasonDetail: `评价ID:${evaluationId} 申诉成立，撤销原差评扣分${reverseAmount}分`,
      };
    },
    validate: (ctx, db) => {
      const { evaluationId } = ctx;
      const ev = db
        .prepare("SELECT * FROM evaluations WHERE id = ?")
        .get(evaluationId);
      if (!ev) return { success: false, message: "评价不存在" };
      return null;
    },
  },

  MANUAL_ADJUST: {
    sourceType: SOURCE_TYPES.OTHER,
    compute: (ctx) => ({
      changeAmount: ctx.changeAmount,
      reason: ctx.reason || "其他调整",
      reasonDetail: ctx.reasonDetail || null,
    }),
    validate: (ctx, db) => null,
  },
};

function _validateOrderForCredit(db, orderId, workerId, reason) {
  if (!orderId) return null;
  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!order) return { success: false, message: "订单不存在" };
  if (
    order.status !== "已完成" &&
    !VALID_INCOMPLETE_ORDER_REASONS.includes(reason)
  ) {
    console.warn(
      `[credit] 跳过未完成订单的信用分变更: orderId=${orderId}, status=${order.status}, reason=${reason}`,
    );
    return { success: false, _skip: true };
  }
  if (order.worker_id !== workerId) {
    console.warn(
      `[credit] 订单与人员不匹配: orderId=${orderId}, orderWorker=${order.worker_id}, workerId=${workerId}`,
    );
    return { success: false, message: "订单与人员不匹配" };
  }
  return null;
}

function applyCreditChange(scenario, workerId, orderId, ctx = {}, extraIds = {}) {
  const db = getDb();
  const rule = SCENARIO_RULES[scenario];
  if (!rule) {
    return { success: false, message: `未知信用场景: ${scenario}` };
  }

  const worker = db
    .prepare("SELECT credit_score FROM workers WHERE id = ?")
    .get(workerId);
  if (!worker) return { success: false, message: "人员不存在" };

  const validationError = rule.validate(ctx, db);
  if (validationError) return validationError;

  const computed = rule.compute(ctx);
  if (!computed) return { success: false, message: "场景计算失败" };

  const { changeAmount, reason, reasonDetail } = computed;
  const sourceType = rule.sourceType;

  const orderCheck = _validateOrderForCredit(db, orderId, workerId, reason);
  if (orderCheck) {
    if (orderCheck._skip) return null;
    return orderCheck;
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
    sourceType,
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
    success: true,
    ledgerId: result.lastInsertRowid,
    before,
    after,
    change: actualChange,
    tier: tier.tier,
    prevTier: prevTier.tier,
    tierChanged,
    sourceType,
    reason,
    reasonDetail,
    alert: fluctuationAlert,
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
  SCENARIO_RULES,
  VALID_INCOMPLETE_ORDER_REASONS,
  calculateTier,
  getScoreImpactByReview,
  applyCreditChange,
  detectFluctuation,
  detectAndCreateAlert,
  runFluctuationScan,
};
