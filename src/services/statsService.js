const { getDb } = require("../db");
const { CREDIT_TIER_CONFIG, SOURCE_META } = require("./creditService");

function getWorkerStats(workerId) {
  const db = getDb();
  const worker = db.prepare("SELECT * FROM workers WHERE id = ?").get(workerId);
  if (!worker) return null;

  const avgData = db
    .prepare(
      `
    SELECT
      AVG(punctuality) AS p_avg,
      AVG(professionalism) AS pr_avg,
      AVG(attitude) AS a_avg,
      AVG(overall_score) AS o_avg,
      COUNT(*) AS total_ev,
      SUM(CASE WHEN is_bad_review = 1 AND review_status != '申诉成立' THEN 1 ELSE 0 END) AS bad_count
    FROM evaluations WHERE worker_id = ?
  `,
    )
    .get(workerId);

  const appealData = db
    .prepare(
      `
    SELECT COUNT(*) AS total
    FROM appeals WHERE worker_id = ?
  `,
    )
    .get(workerId);

  const complaintData = db
    .prepare(
      `
    SELECT COUNT(*) AS total
    FROM orders WHERE worker_id = ? AND has_complaint = 1
  `,
    )
    .get(workerId);

  const noshowData = db
    .prepare(
      `
    SELECT COUNT(*) AS total
    FROM orders WHERE worker_id = ? AND has_noshow = 1
  `,
    )
    .get(workerId);

  const totalEv = avgData.total_ev || 0;
  const badCount = avgData.bad_count || 0;
  const totalAppeals = appealData.total || 0;
  const complaints = complaintData.total || 0;
  const noshows = noshowData.total || 0;

  return {
    workerId,
    workerName: worker.name,
    creditScore: worker.credit_score,
    creditTier: worker.credit_tier,
    orderCount: worker.order_count,
    evaluationCount: totalEv,
    badReviewCount: badCount,
    badReviewRate:
      totalEv > 0 ? Number(((badCount / totalEv) * 100).toFixed(2)) : 0,
    appealCount: totalAppeals,
    appealRate:
      totalEv > 0 ? Number(((totalAppeals / totalEv) * 100).toFixed(2)) : 0,
    complaintCount: complaints,
    noshowCount: noshows,
    avgScores: {
      punctuality: avgData.p_avg ? Number(avgData.p_avg.toFixed(2)) : 0,
      professionalism: avgData.pr_avg ? Number(avgData.pr_avg.toFixed(2)) : 0,
      attitude: avgData.a_avg ? Number(avgData.a_avg.toFixed(2)) : 0,
      overall: avgData.o_avg ? Number(avgData.o_avg.toFixed(2)) : 0,
    },
  };
}

function getCreditDistribution() {
  const db = getDb();
  const dist = {};
  for (const t of CREDIT_TIER_CONFIG) {
    const r = db
      .prepare(
        `
      SELECT COUNT(*) AS c FROM workers WHERE credit_score >= ? AND credit_score <= ?
    `,
      )
      .get(t.min, t.max);
    dist[t.tier] = {
      count: r.c,
      range: `${t.min}-${t.max}`,
      priority: t.priority,
      allowedServices: t.allowedServices,
    };
  }
  const total = db.prepare("SELECT COUNT(*) AS c FROM workers").get().c;
  return {
    totalWorkers: total,
    tiers: dist,
    percentages: Object.fromEntries(
      Object.entries(dist).map(([k, v]) => [
        k,
        total > 0 ? Number(((v.count / total) * 100).toFixed(2)) : 0,
      ]),
    ),
  };
}

function getOverallStats() {
  const db = getDb();
  const orderCount = db.prepare("SELECT COUNT(*) AS c FROM orders").get().c;
  const evCount = db.prepare("SELECT COUNT(*) AS c FROM evaluations").get().c;
  const badCount = db
    .prepare(
      "SELECT COUNT(*) AS c FROM evaluations WHERE is_bad_review = 1 AND review_status != '申诉成立'",
    )
    .get().c;
  const appealCount = db.prepare("SELECT COUNT(*) AS c FROM appeals").get().c;
  const appealApproved = db
    .prepare("SELECT COUNT(*) AS c FROM appeals WHERE status = '申诉成立'")
    .get().c;
  const complaintCount = db
    .prepare(
      "SELECT COUNT(*) AS c FROM orders WHERE has_complaint = 1 AND status = '已完成'",
    )
    .get().c;
  const noshowCount = db
    .prepare(
      "SELECT COUNT(*) AS c FROM orders WHERE has_noshow = 1 AND status = '已完成'",
    )
    .get().c;

  const avgAll = db
    .prepare("SELECT AVG(overall_score) AS avg FROM evaluations")
    .get().avg;
  const avgCredit = db
    .prepare("SELECT AVG(credit_score) AS avg FROM workers")
    .get().avg;

  return {
    overview: {
      totalOrders: orderCount,
      totalEvaluations: evCount,
      totalAppeals: appealCount,
      totalComplaints: complaintCount,
      totalNoshows: noshowCount,
    },
    rates: {
      badReviewRate:
        evCount > 0 ? Number(((badCount / evCount) * 100).toFixed(2)) : 0,
      appealRate:
        evCount > 0 ? Number(((appealCount / evCount) * 100).toFixed(2)) : 0,
      appealApprovalRate:
        appealCount > 0
          ? Number(((appealApproved / appealCount) * 100).toFixed(2))
          : 0,
    },
    averages: {
      overallScore: avgAll ? Number(avgAll.toFixed(2)) : 0,
      avgCreditScore: avgCredit ? Number(avgCredit.toFixed(2)) : 0,
    },
    creditDistribution: getCreditDistribution(),
  };
}

function listWorkersRanked(sortBy = "credit_score", order = "desc") {
  const db = getDb();
  const validSorts = ["credit_score", "order_count", "avg_score"];
  const sb = validSorts.includes(sortBy) ? sortBy : "credit_score";
  const ord = order === "asc" ? "ASC" : "DESC";

  let sql = `
    SELECT
      w.id, w.name, w.credit_score, w.credit_tier, w.order_count, w.skills,
      (SELECT AVG(e.overall_score) FROM evaluations e WHERE e.worker_id = w.id) AS avg_score,
      (SELECT COUNT(*) FROM evaluations e WHERE e.worker_id = w.id AND e.is_bad_review = 1 AND e.review_status != '申诉成立') AS bad_count,
      (SELECT COUNT(*) FROM evaluations e WHERE e.worker_id = w.id) AS ev_count
    FROM workers w
  `;
  if (sb === "credit_score" || sb === "order_count") {
    sql += ` ORDER BY w.${sb} ${ord}`;
  } else {
    sql += ` ORDER BY avg_score ${ord}`;
  }

  return db
    .prepare(sql)
    .all()
    .map((r) => ({
      ...r,
      avg_score: r.avg_score ? Number(r.avg_score.toFixed(2)) : 0,
      badReviewRate:
        r.ev_count > 0
          ? Number(((r.bad_count / r.ev_count) * 100).toFixed(2))
          : 0,
    }));
}

function getCreditSourceStats(days = 30) {
  const db = getDb();
  const rows = db
    .prepare(
      `SELECT source_type,
        COUNT(*) AS cnt,
        SUM(CASE WHEN change_amount > 0 THEN change_amount ELSE 0 END) AS total_gain,
        SUM(CASE WHEN change_amount < 0 THEN change_amount ELSE 0 END) AS total_loss,
        SUM(change_amount) AS net_change
       FROM credit_ledger
       WHERE created_at >= datetime('now','localtime',?)
       GROUP BY source_type
       ORDER BY net_change ASC`,
    )
    .all(`-${days} days`);

  const result = {};
  for (const key of Object.keys(SOURCE_META)) {
    const row = rows.find((r) => r.source_type === key);
    result[key] = {
      meta: SOURCE_META[key],
      count: row ? row.cnt : 0,
      totalGain: row ? row.total_gain : 0,
      totalLoss: row ? row.total_loss : 0,
      netChange: row ? row.net_change : 0,
    };
  }
  const totals = rows.reduce(
    (acc, r) => ({
      count: acc.count + r.cnt,
      totalGain: acc.totalGain + (r.total_gain || 0),
      totalLoss: acc.totalLoss + (r.total_loss || 0),
      netChange: acc.netChange + (r.net_change || 0),
    }),
    { count: 0, totalGain: 0, totalLoss: 0, netChange: 0 },
  );
  return { periodDays: days, bySource: result, totals };
}

function getTierImpactStats() {
  const db = getDb();
  const result = {};
  for (const tier of CREDIT_TIER_CONFIG) {
    const tierData = db
      .prepare(
        `SELECT COUNT(*) AS worker_count,
          AVG(credit_score) AS avg_score,
          AVG(order_count) AS avg_orders
         FROM workers WHERE credit_tier = ?`,
      )
      .get(tier.tier);

    const orderData = db
      .prepare(
        `SELECT COUNT(DISTINCT o.id) AS order_count
         FROM orders o
         JOIN workers w ON w.id = o.worker_id
         WHERE w.credit_tier = ? AND o.status = '已完成'`,
      )
      .get(tier.tier);

    result[tier.tier] = {
      tierInfo: {
        tier: tier.tier,
        range: `${tier.min}-${tier.max}`,
        dispatchBias: tier.dispatchBias,
        allowedServicesText: tier.allowedServicesText,
        color: tier.color,
        desc: tier.desc,
      },
      workerCount: tierData.worker_count || 0,
      avgScore: tierData.avg_score ? Number(tierData.avg_score.toFixed(2)) : 0,
      avgOrders: tierData.avg_orders
        ? Number(tierData.avg_orders.toFixed(2))
        : 0,
      completedOrders: orderData.order_count || 0,
    };
  }

  const totalWorkers = db.prepare("SELECT COUNT(*) AS c FROM workers").get().c;
  const totalOrders = db
    .prepare("SELECT COUNT(*) AS c FROM orders WHERE status = '已完成'")
    .get().c;

  for (const key of Object.keys(result)) {
    result[key].workerPercentage =
      totalWorkers > 0
        ? Number(((result[key].workerCount / totalWorkers) * 100).toFixed(2))
        : 0;
    result[key].orderPercentage =
      totalOrders > 0
        ? Number(((result[key].completedOrders / totalOrders) * 100).toFixed(2))
        : 0;
  }

  return {
    totalWorkers,
    totalCompletedOrders: totalOrders,
    tiers: result,
  };
}

function getAlertStats(days = 7) {
  const db = getDb();
  const alerts = db
    .prepare(
      `SELECT alert_level, alert_type, COUNT(*) AS cnt, COUNT(DISTINCT worker_id) AS affected_workers
       FROM credit_alerts
       WHERE created_at >= datetime('now','localtime',?)
       GROUP BY alert_level, alert_type
       ORDER BY cnt DESC`,
    )
    .all(`-${days} days`);

  const unread = db
    .prepare("SELECT COUNT(*) AS c FROM credit_alerts WHERE is_read = 0")
    .get().c;

  const byLevel = { 严重: 0, 重要: 0, 提醒: 0 };
  const byType = {};
  let totalAffected = new Set();
  for (const a of alerts) {
    if (byLevel[a.alert_level] !== undefined) byLevel[a.alert_level] += a.cnt;
    byType[a.alert_type] = (byType[a.alert_type] || 0) + a.cnt;
  }

  const distinctWorkers = db
    .prepare(
      `SELECT COUNT(DISTINCT worker_id) AS c FROM credit_alerts
       WHERE created_at >= datetime('now','localtime',?)`,
    )
    .get(`-${days} days`).c;

  return {
    periodDays: days,
    totalAlerts: alerts.reduce((s, a) => s + a.cnt, 0),
    unreadCount: unread,
    affectedWorkerCount: distinctWorkers,
    byLevel,
    byType,
    details: alerts,
  };
}

function getCreditIntegratedStats() {
  return {
    sourceStats: getCreditSourceStats(30),
    tierImpact: getTierImpactStats(),
    alertStats: getAlertStats(7),
    generatedAt: new Date().toLocaleString("zh-CN", { hour12: false }),
  };
}

module.exports = {
  getWorkerStats,
  getCreditDistribution,
  getOverallStats,
  listWorkersRanked,
  getCreditSourceStats,
  getTierImpactStats,
  getAlertStats,
  getCreditIntegratedStats,
};
