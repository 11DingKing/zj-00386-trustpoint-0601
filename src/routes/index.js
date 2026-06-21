const express = require("express");
const router = express.Router();
const orderService = require("../services/orderService");
const evaluationService = require("../services/evaluationService");
const creditService = require("../services/creditService");
const appealService = require("../services/appealService");
const statsService = require("../services/statsService");

function send(res, data) {
  if (data && data.success === false) {
    return res
      .status(400)
      .json({ code: 400, message: data.message, data: null });
  }
  res.json({ code: 0, message: "ok", data });
}

router.get("/health", (req, res) => {
  res.json({
    code: 0,
    message: "service running",
    data: { timestamp: new Date().toLocaleString("zh-CN", { hour12: false }) },
  });
});

router.get("/workers", (req, res) => {
  send(res, orderService.listWorkers());
});

router.post("/workers", (req, res) => {
  send(res, orderService.createWorker(req.body));
});

router.get("/workers/:id", (req, res) => {
  const w = orderService.getWorker(Number(req.params.id));
  send(res, w || { success: false, message: "人员不存在" });
});

router.get("/workers/:id/stats", (req, res) => {
  const s = statsService.getWorkerStats(Number(req.params.id));
  send(res, s || { success: false, message: "人员不存在" });
});

router.get("/workers/:id/evaluations", (req, res) => {
  const limit = Number(req.query.limit) || 20;
  send(
    res,
    evaluationService.listWorkerEvaluations(Number(req.params.id), limit),
  );
});

router.get("/workers/:id/credit-ledger", (req, res) => {
  const limit = Number(req.query.limit) || 50;
  const sourceType = req.query.source || undefined;
  send(
    res,
    creditService.getWorkerLedger(Number(req.params.id), limit, sourceType),
  );
});

router.get("/workers/:id/credit-explanation", (req, res) => {
  const ex = creditService.getWorkerCreditExplanation(Number(req.params.id));
  send(res, ex || { success: false, message: "人员不存在" });
});

router.get("/workers/:id/appeals", (req, res) => {
  send(res, appealService.getAppealsByWorker(Number(req.params.id)));
});

router.get("/workers/ranked", (req, res) => {
  const { sortBy = "credit_score", order = "desc" } = req.query;
  send(res, statsService.listWorkersRanked(sortBy, order));
});

router.get("/residents", (req, res) => {
  send(res, orderService.listResidents());
});

router.post("/residents", (req, res) => {
  send(res, orderService.createResident(req.body));
});

router.get("/residents/:id", (req, res) => {
  const r = orderService.getResident(Number(req.params.id));
  send(res, r || { success: false, message: "居民不存在" });
});

router.get("/residents/:id/marks", (req, res) => {
  send(res, evaluationService.getResidentMarks(Number(req.params.id)));
});

router.post("/resident-marks", (req, res) => {
  const { workerId, residentId, markType, markNote } = req.body;
  send(
    res,
    evaluationService.markResident({
      workerId,
      residentId,
      markType,
      markNote,
    }),
  );
});

router.get("/orders", (req, res) => {
  const { workerId, residentId, status } = req.query;
  const params = {};
  if (workerId) params.workerId = Number(workerId);
  if (residentId) params.residentId = Number(residentId);
  if (status) params.status = status;
  send(res, orderService.listOrders(params));
});

router.post("/orders", (req, res) => {
  const { workerId, residentId, serviceType, scheduledTime } = req.body;
  send(
    res,
    orderService.createOrder({
      workerId: Number(workerId),
      residentId: Number(residentId),
      serviceType,
      scheduledTime,
    }),
  );
});

router.get("/orders/:id", (req, res) => {
  const o = orderService.getOrder(Number(req.params.id));
  send(res, o || { success: false, message: "订单不存在" });
});

router.put("/orders/:id/status", (req, res) => {
  const { status, ...extras } = req.body;
  send(
    res,
    orderService.updateOrderStatus(Number(req.params.id), status, extras),
  );
});

router.post("/evaluations", (req, res) => {
  const {
    orderId,
    workerId,
    residentId,
    punctuality,
    professionalism,
    attitude,
    content,
  } = req.body;
  send(
    res,
    evaluationService.createEvaluation({
      orderId: Number(orderId),
      workerId: Number(workerId),
      residentId: Number(residentId),
      punctuality: Number(punctuality),
      professionalism: Number(professionalism),
      attitude: Number(attitude),
      content,
    }),
  );
});

router.get("/evaluations/order/:orderId", (req, res) => {
  const ev = evaluationService.getEvaluationByOrder(Number(req.params.orderId));
  send(res, ev || null);
});

router.get("/credit/tiers", (req, res) => {
  send(res, creditService.getAllTierConfig());
});

router.get("/credit/tiers/:name", (req, res) => {
  const d = creditService.getTierDetail(req.params.name);
  send(res, d || { success: false, message: "档位不存在" });
});

router.get("/credit/score-rules", (req, res) => {
  send(res, {
    scoreRules: creditService.SCORE_RULES,
    sourceTypes: creditService.SOURCE_META,
    fluctuationRules: creditService.FLUCTUATION_RULES,
  });
});

router.get("/dispatch/candidates", (req, res) => {
  const { serviceType, topN } = req.query;
  if (!serviceType) {
    send(res, { success: false, message: "缺少 serviceType 参数" });
    return;
  }
  send(
    res,
    orderService.getDispatchCandidates(serviceType, {
      topN: topN ? Number(topN) : 10,
    }),
  );
});

router.get("/credit/alerts", (req, res) => {
  const { unreadOnly, level } = req.query;
  send(
    res,
    creditService.listAllCreditAlerts({
      unreadOnly: unreadOnly === "true" || unreadOnly === "1",
      level,
    }),
  );
});

router.post("/credit/alerts/:id/read", (req, res) => {
  send(res, creditService.markAlertRead(Number(req.params.id)));
});

router.post("/credit/alerts/scan", (req, res) => {
  send(res, creditService.runFluctuationScan());
});

router.get("/stats/credit-source", (req, res) => {
  const days = Number(req.query.days) || 30;
  send(res, statsService.getCreditSourceStats(days));
});

router.get("/stats/tier-impact", (req, res) => {
  send(res, statsService.getTierImpactStats());
});

router.get("/stats/alert-stats", (req, res) => {
  const days = Number(req.query.days) || 7;
  send(res, statsService.getAlertStats(days));
});

router.get("/stats/credit-integrated", (req, res) => {
  send(res, statsService.getCreditIntegratedStats());
});

router.post("/appeals", (req, res) => {
  const { evaluationId, workerId, reason, evidence } = req.body;
  send(
    res,
    appealService.createAppeal({
      evaluationId: Number(evaluationId),
      workerId: Number(workerId),
      reason,
      evidence,
    }),
  );
});

router.get("/appeals", (req, res) => {
  const { status } = req.query;
  send(res, appealService.listAppeals(status));
});

router.get("/appeals/:id", (req, res) => {
  const a = appealService.getAppealDetail(Number(req.params.id));
  send(res, a || { success: false, message: "申诉不存在" });
});

router.post("/appeals/:id/review", (req, res) => {
  const { reviewer, decision, reviewNote } = req.body;
  send(
    res,
    appealService.reviewAppeal(
      Number(req.params.id),
      reviewer,
      decision,
      reviewNote,
    ),
  );
});

router.get("/stats/overall", (req, res) => {
  send(res, statsService.getOverallStats());
});

router.get("/stats/credit-distribution", (req, res) => {
  send(res, statsService.getCreditDistribution());
});

module.exports = router;
