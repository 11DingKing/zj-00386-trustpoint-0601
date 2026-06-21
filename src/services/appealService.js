const { getDb } = require("../db");
const creditRules = require("./creditRules");
const { applyCreditChange } = creditRules;

const APPEAL_STATUS_FLOW = ["复核中", "申诉成立", "申诉驳回"];
const EVALUATION_REVIEW_STATUSES = ["已评价", "已申诉", "申诉成立", "申诉驳回"];

function createAppeal({ evaluationId, workerId, reason, evidence }) {
  const db = getDb();

  const ev = db
    .prepare("SELECT * FROM evaluations WHERE id = ?")
    .get(evaluationId);
  if (!ev) return { success: false, message: "评价不存在" };
  if (ev.worker_id !== workerId)
    return { success: false, message: "评价不属于该人员" };
  if (ev.review_status === "已申诉")
    return { success: false, message: "该评价已提交申诉" };

  const existing = db
    .prepare("SELECT * FROM appeals WHERE evaluation_id = ? AND status = ?")
    .get(evaluationId, "复核中");
  if (existing) return { success: false, message: "已有正在复核的申诉" };

  const tx = db.transaction(() => {
    const insert = db.prepare(`
      INSERT INTO appeals (evaluation_id, worker_id, reason, evidence, status)
      VALUES (?, ?, ?, ?, '复核中')
    `);
    const result = insert.run(evaluationId, workerId, reason, evidence || null);

    db.prepare(
      "UPDATE evaluations SET review_status = '已申诉' WHERE id = ?",
    ).run(evaluationId);

    return result.lastInsertRowid;
  });

  try {
    const id = tx();
    return { success: true, id };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function reviewAppeal(appealId, reviewer, decision, reviewNote) {
  const db = getDb();

  if (!["申诉成立", "申诉驳回"].includes(decision)) {
    return { success: false, message: "决策只能是 申诉成立 或 申诉驳回" };
  }

  const appeal = db.prepare("SELECT * FROM appeals WHERE id = ?").get(appealId);
  if (!appeal) return { success: false, message: "申诉不存在" };
  if (appeal.status !== "复核中")
    return { success: false, message: "该申诉已处理" };

  const evaluation = db
    .prepare("SELECT * FROM evaluations WHERE id = ?")
    .get(appeal.evaluation_id);
  if (!evaluation) return { success: false, message: "关联评价不存在" };

  const tx = db.transaction(() => {
    const now = new Date().toLocaleString("zh-CN", { hour12: false });

    db.prepare(
      `
      UPDATE appeals SET status = ?, reviewer = ?, review_note = ?, reviewed_at = ?
      WHERE id = ?
    `,
    ).run(decision, reviewer, reviewNote || null, now, appealId);

    if (decision === "申诉成立") {
      db.prepare(
        "UPDATE evaluations SET review_status = '申诉成立', is_bad_review = 0 WHERE id = ?",
      ).run(appeal.evaluation_id);
      applyCreditChange(
        "REVERSE_BAD_REVIEW",
        appeal.worker_id,
        evaluation.order_id,
        { evaluationId: appeal.evaluation_id },
        { evaluationId: appeal.evaluation_id, appealId },
      );
    } else {
      db.prepare(
        "UPDATE evaluations SET review_status = '申诉驳回' WHERE id = ?",
      ).run(appeal.evaluation_id);
    }
  });

  try {
    tx();
    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function listAppeals(status) {
  const db = getDb();
  let sql = `
    SELECT a.*,
      ev.overall_score, ev.punctuality, ev.professionalism, ev.attitude, ev.content AS ev_content, ev.review_status,
      w.name AS worker_name,
      r.name AS resident_name,
      o.order_no, o.service_type
    FROM appeals a
    JOIN evaluations ev ON ev.id = a.evaluation_id
    JOIN workers w ON w.id = a.worker_id
    JOIN orders o ON o.id = ev.order_id
    JOIN residents r ON r.id = ev.resident_id
  `;
  const params = [];
  if (status) {
    sql += " WHERE a.status = ?";
    params.push(status);
  }
  sql += " ORDER BY a.created_at DESC";
  return db.prepare(sql).all(...params);
}

function getAppealDetail(appealId) {
  const db = getDb();
  return db
    .prepare(
      `
    SELECT a.*,
      ev.overall_score, ev.punctuality, ev.professionalism, ev.attitude, ev.content AS ev_content, ev.review_status,
      w.name AS worker_name,
      r.name AS resident_name,
      o.order_no, o.service_type
    FROM appeals a
    JOIN evaluations ev ON ev.id = a.evaluation_id
    JOIN workers w ON w.id = a.worker_id
    JOIN orders o ON o.id = ev.order_id
    JOIN residents r ON r.id = ev.resident_id
    WHERE a.id = ?
  `,
    )
    .get(appealId);
}

function getAppealsByWorker(workerId) {
  const db = getDb();
  return db
    .prepare(
      `
    SELECT a.*, ev.overall_score, o.order_no, o.service_type
    FROM appeals a
    JOIN evaluations ev ON ev.id = a.evaluation_id
    JOIN orders o ON o.id = ev.order_id
    WHERE a.worker_id = ?
    ORDER BY a.created_at DESC
  `,
    )
    .all(workerId);
}

function getAppealStats() {
  const db = getDb();
  return db
    .prepare(
      `
    SELECT status, COUNT(*) AS count FROM appeals GROUP BY status
  `,
    )
    .all();
}

module.exports = {
  createAppeal,
  reviewAppeal,
  listAppeals,
  getAppealDetail,
  getAppealsByWorker,
  getAppealStats,
  APPEAL_STATUS_FLOW,
  EVALUATION_REVIEW_STATUSES,
};
