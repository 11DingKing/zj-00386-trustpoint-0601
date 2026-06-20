const { getDb } = require("../db");
const { CREDIT_TIER_CONFIG } = require("./creditService");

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

module.exports = {
  getWorkerStats,
  getCreditDistribution,
  getOverallStats,
  listWorkersRanked,
};
