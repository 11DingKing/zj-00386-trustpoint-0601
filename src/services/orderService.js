const { getDb } = require("../db");
const { CREDIT_TIER_CONFIG, calculateTier } = require("./creditService");
const creditService = require("./creditService");

const VALID_ORDER_STATUSES = ["待服务", "服务中", "已完成", "已取消"];
const VALID_STATUS_TRANSITIONS = {
  待服务: ["服务中", "已取消"],
  服务中: ["已完成", "已取消"],
  已完成: [],
  已取消: [],
};

function generateOrderNo() {
  return (
    "HK" +
    Date.now().toString().slice(-8) +
    Math.floor(Math.random() * 1000)
      .toString()
      .padStart(3, "0")
  );
}

function createOrder({ workerId, residentId, serviceType, scheduledTime }) {
  const db = getDb();
  const worker = db.prepare("SELECT * FROM workers WHERE id = ?").get(workerId);
  if (!worker) return { success: false, message: "家政人员不存在" };
  const resident = db
    .prepare("SELECT * FROM residents WHERE id = ?")
    .get(residentId);
  if (!resident) return { success: false, message: "居民不存在" };

  const tier =
    CREDIT_TIER_CONFIG.find((t) => t.tier === worker.credit_tier) ||
    CREDIT_TIER_CONFIG[2];
  const canAccept = checkServiceAllowed(tier.allowedServices, serviceType);
  if (!canAccept) {
    return {
      success: false,
      message: `当前档位(${worker.credit_tier})无法承接该类型服务`,
    };
  }

  const orderNo = generateOrderNo();
  const result = db
    .prepare(
      `
    INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, status)
    VALUES (?, ?, ?, ?, ?, '待服务')
  `,
    )
    .run(orderNo, workerId, residentId, serviceType, scheduledTime);

  return { success: true, id: result.lastInsertRowid, orderNo };
}

function checkServiceAllowed(allowedServices, serviceType) {
  if (Array.isArray(allowedServices)) {
    return allowedServices.includes(serviceType);
  }
  if (allowedServices === "全品类") return true;
  const premiumTypes = ["月嫂", "育儿嫂", "高端保洁", "家电深度清洗"];
  const baseTypes = ["日常保洁", "基础家务", "老人陪护", "简单做饭"];
  if (allowedServices === "多数品类") {
    return (
      baseTypes.includes(serviceType) ||
      premiumTypes.filter((p) => p !== "月嫂").includes(serviceType)
    );
  }
  if (allowedServices === "基础品类") return baseTypes.includes(serviceType);
  if (allowedServices === "限制品类") return ["日常保洁"].includes(serviceType);
  return true;
}

function getDispatchCandidates(
  serviceType,
  { topN = 10, excludeWorkerIds = [] } = {},
) {
  const db = getDb();

  const allWorkers = db
    .prepare(
      `SELECT w.id, w.name, w.credit_score, w.credit_tier, w.order_count, w.skills,
        (SELECT AVG(e.overall_score) FROM evaluations e WHERE e.worker_id = w.id) AS avg_score,
        (SELECT COUNT(*) FROM evaluations e WHERE e.worker_id = w.id) AS ev_count
       FROM workers w
       ORDER BY w.credit_score DESC`,
    )
    .all();

  const candidates = [];
  for (const w of allWorkers) {
    if (excludeWorkerIds.includes(w.id)) continue;
    const tier =
      CREDIT_TIER_CONFIG.find((t) => t.tier === w.credit_tier) ||
      CREDIT_TIER_CONFIG[2];
    const canAccept = checkServiceAllowed(tier.allowedServices, serviceType);
    if (!canAccept) continue;

    const avgScore = w.avg_score ? Number(w.avg_score.toFixed(2)) : 0;
    const dispatchScore =
      w.credit_score * tier.dispatchBias * 0.5 +
      avgScore * 10 * 0.3 +
      Math.min(w.order_count, 100) * 0.2;

    candidates.push({
      workerId: w.id,
      name: w.name,
      creditScore: w.credit_score,
      creditTier: w.credit_tier,
      tierInfo: {
        tier: tier.tier,
        priority: tier.priority,
        dispatchBias: tier.dispatchBias,
        color: tier.color,
      },
      orderCount: w.order_count,
      avgScore,
      evCount: w.ev_count || 0,
      skills: w.skills ? w.skills.split(",") : [],
      dispatchScore: Number(dispatchScore.toFixed(2)),
      canAcceptService: true,
    });
  }

  candidates.sort((a, b) => b.dispatchScore - a.dispatchScore);

  const ranked = candidates.slice(0, topN).map((c, idx) => ({
    ...c,
    rank: idx + 1,
  }));

  const blockedCount =
    allWorkers.length - candidates.length - excludeWorkerIds.length;

  return {
    serviceType,
    totalEligible: candidates.length,
    totalBlocked: blockedCount,
    topN: ranked,
    scoringFormula: {
      creditWeight: "50% × 信用分 × 档位权重",
      reviewWeight: "30% × 平均评分 × 10",
      orderWeight: "20% × min(完单量, 100)",
    },
  };
}

function updateOrderStatus(orderId, status, extras = {}) {
  const db = getDb();

  if (!VALID_ORDER_STATUSES.includes(status)) {
    return {
      success: false,
      message: `无效的订单状态，可选：${VALID_ORDER_STATUSES.join("、")}`,
    };
  }

  const order = db.prepare("SELECT * FROM orders WHERE id = ?").get(orderId);
  if (!order) {
    return { success: false, message: "订单不存在" };
  }

  if (order.status === status) {
    return { success: true, message: "订单状态未变化" };
  }

  const allowedTransitions = VALID_STATUS_TRANSITIONS[order.status] || [];
  if (!allowedTransitions.includes(status)) {
    return {
      success: false,
      message: `无法从「${order.status}」变更为「${status}」`,
    };
  }

  const fields = ["status = ?"];
  const params = [status];

  if (extras.actual_start_time) {
    fields.push("actual_start_time = ?");
    params.push(extras.actual_start_time);
  }
  if (extras.actual_end_time) {
    fields.push("actual_end_time = ?");
    params.push(extras.actual_end_time);
  }
  if (extras.has_complaint !== undefined) {
    fields.push("has_complaint = ?");
    params.push(extras.has_complaint);
  }
  if (extras.has_noshow !== undefined) {
    fields.push("has_noshow = ?");
    params.push(extras.has_noshow);
  }

  params.push(orderId);

  const tx = db.transaction(() => {
    db.prepare(`UPDATE orders SET ${fields.join(", ")} WHERE id = ?`).run(
      ...params,
    );

    if (status === "已完成") {
      db.prepare(
        "UPDATE workers SET order_count = order_count + 1 WHERE id = ?",
      ).run(order.worker_id);

      creditService.applyForOrderComplete(order.worker_id, orderId);

      const updatedOrder = db
        .prepare("SELECT * FROM orders WHERE id = ?")
        .get(orderId);

      if (updatedOrder.has_complaint) {
        creditService.applyForComplaint(
          order.worker_id,
          orderId,
          "订单关联投诉记录",
        );
      }
      if (updatedOrder.has_noshow) {
        creditService.applyForNoshow(order.worker_id, orderId);
      }
    }
  });

  try {
    tx();
    return { success: true };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function getOrder(orderId) {
  const db = getDb();
  return db
    .prepare(
      `
    SELECT o.*, w.name AS worker_name, r.name AS resident_name, r.address AS resident_address
    FROM orders o
    JOIN workers w ON w.id = o.worker_id
    JOIN residents r ON r.id = o.resident_id
    WHERE o.id = ?
  `,
    )
    .get(orderId);
}

function listOrders({ workerId, residentId, status } = {}) {
  const db = getDb();
  let sql = `
    SELECT o.*, w.name AS worker_name, r.name AS resident_name
    FROM orders o
    JOIN workers w ON w.id = o.worker_id
    JOIN residents r ON r.id = o.resident_id
    WHERE 1=1
  `;
  const params = [];
  if (workerId) {
    sql += " AND o.worker_id = ?";
    params.push(workerId);
  }
  if (residentId) {
    sql += " AND o.resident_id = ?";
    params.push(residentId);
  }
  if (status) {
    sql += " AND o.status = ?";
    params.push(status);
  }
  sql += " ORDER BY o.created_at DESC";
  return db.prepare(sql).all(...params);
}

function getWorker(workerId) {
  const db = getDb();
  return db.prepare("SELECT * FROM workers WHERE id = ?").get(workerId);
}

function listWorkers() {
  const db = getDb();
  return db.prepare("SELECT * FROM workers ORDER BY credit_score DESC").all();
}

function getResident(residentId) {
  const db = getDb();
  return db.prepare("SELECT * FROM residents WHERE id = ?").get(residentId);
}

function listResidents() {
  const db = getDb();
  return db.prepare("SELECT * FROM residents ORDER BY created_at DESC").all();
}

function createWorker({ name, phone, skills, hireDate }) {
  const db = getDb();
  try {
    const result = db
      .prepare(
        `
      INSERT INTO workers (name, phone, skills, hire_date) VALUES (?, ?, ?, ?)
    `,
      )
      .run(name, phone || null, skills || "", hireDate || null);
    return { success: true, id: result.lastInsertRowid };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

function createResident({ name, phone, address }) {
  const db = getDb();
  try {
    const result = db
      .prepare(
        `
      INSERT INTO residents (name, phone, address) VALUES (?, ?, ?)
    `,
      )
      .run(name, phone || null, address || null);
    return { success: true, id: result.lastInsertRowid };
  } catch (e) {
    return { success: false, message: e.message };
  }
}

module.exports = {
  generateOrderNo,
  createOrder,
  checkServiceAllowed,
  getDispatchCandidates,
  updateOrderStatus,
  getOrder,
  listOrders,
  getWorker,
  listWorkers,
  getResident,
  listResidents,
  createWorker,
  createResident,
  VALID_ORDER_STATUSES,
  VALID_STATUS_TRANSITIONS,
};
