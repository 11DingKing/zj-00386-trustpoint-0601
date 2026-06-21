const express = require("express");
const cors = require("cors");
const morgan = require("morgan");
const path = require("path");

const { initDatabase } = require("./src/db");
const { seed } = require("./src/seed");
const routes = require("./src/routes");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(morgan("dev"));

initDatabase();
seed();

app.use("/api", routes);

app.use((err, req, res, next) => {
  console.error("[ERROR]", err);
  res
    .status(500)
    .json({ code: 500, message: err.message || "服务器内部错误", data: null });
});

app.use((req, res) => {
  res.status(404).json({ code: 404, message: "接口不存在", data: null });
});

app.listen(PORT, () => {
  console.log("");
  console.log("========================================");
  console.log("  家政服务评价与信用积分系统");
  console.log("  Trustpoint Housekeeping Service");
  console.log("========================================");
  console.log(`  服务地址: http://localhost:${PORT}`);
  console.log(`  健康检查: http://localhost:${PORT}/api/health`);
  console.log("");
  console.log("  ── 基础接口 ──");
  console.log("    GET  /api/workers                      - 家政人员列表");
  console.log("    GET  /api/workers/ranked               - 人员排行榜");
  console.log("    GET  /api/workers/:id/stats            - 人员详细统计");
  console.log("    GET  /api/workers/:id/evaluations      - 人员评价列表");
  console.log("    POST /api/evaluations                  - 提交评价");
  console.log("    POST /api/appeals                      - 提交申诉");
  console.log("    POST /api/appeals/:id/review           - 复核申诉");
  console.log("    POST /api/resident-marks               - 家政人员标记居民");
  console.log("");
  console.log("  ── 信用解释（新增）──");
  console.log(
    "    GET  /api/workers/:id/credit-ledger    - 信用流水（可按来源筛选）",
  );
  console.log(
    "    GET  /api/workers/:id/credit-explanation - 信用分涨跌解释报告",
  );
  console.log(
    "    GET  /api/credit/score-rules           - 加减分规则与来源说明",
  );
  console.log("");
  console.log("  ── 分档与派单（新增）──");
  console.log("    GET  /api/credit/tiers                 - 信用档位规则");
  console.log(
    "    GET  /api/credit/tiers/:name           - 档位详情（人员列表）",
  );
  console.log("    GET  /api/dispatch/candidates          - 派单候选排序参考");
  console.log("");
  console.log("  ── 波动提醒（新增）──");
  console.log("    GET  /api/credit/alerts                - 信用波动提醒列表");
  console.log("    POST /api/credit/alerts/:id/read       - 标记提醒已读");
  console.log("    POST /api/credit/alerts/scan           - 运行全量波动扫描");
  console.log("");
  console.log("  ── 统计与联动（新增）──");
  console.log("    GET  /api/stats/overall                - 整体统计数据");
  console.log("    GET  /api/stats/credit-distribution    - 信用分分布");
  console.log("    GET  /api/stats/credit-source          - 信用变化来源分布");
  console.log("    GET  /api/stats/tier-impact            - 分档派单影响统计");
  console.log("    GET  /api/stats/alert-stats            - 提醒统计");
  console.log("    GET  /api/stats/credit-integrated      - 信用联动全景数据");
  console.log("========================================");
  console.log("");
});
