const { getDb } = require("../db");
const creditService = require("./creditService");

function getEvaluationByOrder(orderId) {
  const db = getDb();
  return db
    .prepare("SELECT * FROM evaluations WHERE order_id = ?")
    .get(orderId);
}

function createEvaluation({
  orderId,
  workerId,
  residentId,
  punctuality,
  professionalism,
  attitude,
  content,
}) {
  const db = getDb();

  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!order) {
    return { success: false, message: "订单不存在" };
  }

  const existing = db
    .prepare("SELECT * FROM evaluations WHERE order_id = ?")
    .get(orderId);
  if (existing) {
    return { success: false, message: "该订单已评价" };
  }

  if (order.worker_id !== workerId || order.resident_id !== residentId) {
    return { success: false, message: "订单与人员/居民不匹配" };
  }

  const overall = Number(
    ((punctuality + professionalism + attitude) / 3).toFixed(2),
  );
  const isBad = overall < 3.0 ? 1 : 0;

  const tx = db.transaction(() => {
    const insert = db.prepare(`
      INSERT INTO evaluations (order_id, worker_id, resident_id, punctuality, professionalism, attitude, overall_score, content, is_bad_review, review_status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '已评价')
    `);
    const result = insert.run(
      orderId,
      workerId,
      residentId,
      punctuality,
      professionalism,
      attitude,
      overall,
      content || null,
      isBad,
    );

    db.prepare("UPDATE orders SET status = ? WHERE id = ?").run(
      "已完成",
      orderId,
    );
    db.prepare(
      "UPDATE workers SET order_count = order_count + 1 WHERE id = ?",
    ).run(workerId);

    creditService.applyForOrderComplete(workerId, orderId);
    creditService.applyForEvaluation(workerId, orderId, overall, isBad === 1);

    if (order.has_complaint) {
      creditService.applyForComplaint(workerId, orderId, "订单关联投诉记录");
    }
    if (order.has_noshow) {
      creditService.applyForNoshow(workerId, orderId);
    }

    return result.lastInsertRowid;
  });

  try {
    const id = tx();
    return {
      success: true,
      id,
      overallScore: overall,
      isBadReview: isBad === 1,
    };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function listWorkerEvaluations(workerId, limit = 20) {
  const db = getDb();
  return db
    .prepare(
      `
    SELECT ev.*, r.name AS resident_name, o.service_type, o.order_no
    FROM evaluations ev
    JOIN residents r ON r.id = ev.resident_id
    JOIN orders o ON o.id = ev.order_id
    WHERE ev.worker_id = ?
    ORDER BY ev.created_at DESC
    LIMIT ?
  `,
    )
    .all(workerId, limit);
}

function markResident({ workerId, residentId, markType, markNote }) {
  const db = getDb();
  const validTypes = ["优质居民", "普通居民", "需注意", "难沟通"];
  if (!validTypes.includes(markType)) {
    return {
      success: false,
      message: "标记类型无效，可选：" + validTypes.join("、"),
    };
  }
  const result = db
    .prepare(
      `
    INSERT INTO resident_marks (worker_id, resident_id, mark_type, mark_note)
    VALUES (?, ?, ?, ?)
  `,
    )
    .run(workerId, residentId, markType, markNote || null);
  return { success: true, id: result.lastInsertRowid };
}

function getResidentMarks(residentId) {
  const db = getDb();
  return db
    .prepare(
      `
    SELECT rm.*, w.name AS worker_name
    FROM resident_marks rm
    JOIN workers w ON w.id = rm.worker_id
    WHERE rm.resident_id = ?
    ORDER BY rm.created_at DESC
  `,
    )
    .all(residentId);
}

function getWorkerBadReviewCount(workerId) {
  const db = getDb();
  const r = db
    .prepare(
      "SELECT COUNT(*) AS c FROM evaluations WHERE worker_id = ? AND is_bad_review = 1",
    )
    .get(workerId);
  return r.c;
}

function getWorkerTotalEvaluations(workerId) {
  const db = getDb();
  const r = db
    .prepare("SELECT COUNT(*) AS c FROM evaluations WHERE worker_id = ?")
    .get(workerId);
  return r.c;
}

function getWorkerAvgScore(workerId) {
  const db = getDb();
  const r = db
    .prepare(
      `
    SELECT AVG(overall_score) AS avg, COUNT(*) AS c
    FROM evaluations WHERE worker_id = ?
  `,
    )
    .get(workerId);
  return { avg: r.avg ? Number(r.avg.toFixed(2)) : 0, count: r.c };
}

module.exports = {
  getEvaluationByOrder,
  createEvaluation,
  listWorkerEvaluations,
  markResident,
  getResidentMarks,
  getWorkerBadReviewCount,
  getWorkerTotalEvaluations,
  getWorkerAvgScore,
};
