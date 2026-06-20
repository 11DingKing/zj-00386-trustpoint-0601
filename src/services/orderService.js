const { getDb } = require("../db");
const { CREDIT_TIER_CONFIG } = require("./creditService");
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

function checkServiceAllowed(allowedText, serviceType) {
  if (allowedText === "全品类") return true;
  const premiumTypes = ["月嫂", "育儿嫂", "高端保洁", "家电深度清洗"];
  const baseTypes = ["日常保洁", "基础家务", "老人陪护", "简单做饭"];
  if (allowedText === "多数品类") {
    return (
      !["月嫂"].includes(serviceType) ||
      baseTypes.includes(serviceType) ||
      premiumTypes.filter((p) => p !== "月嫂").includes(serviceType)
    );
  }
  if (allowedText === "基础品类") return baseTypes.includes(serviceType);
  if (allowedText === "限制品类") return ["日常保洁"].includes(serviceType);
  return true;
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
