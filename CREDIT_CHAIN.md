# 家政服务信用分系统 — 信用链路说明

> 归档日期：2026-06-21
> 适用版本：当前实现（creditService / orderService / evaluationService / appealService / statsService）
> 用途：改规则、排查问题、新人接手时对照

---

## 一、核心数据模型

信用画像的**唯一载体**是 `workers` 表的以下字段：

| 字段 | 说明 | 来源 |
|---|---|---|
| `credit_score` INTEGER | 当前信用分，范围 0-100，默认 60 | 每次加减分后即时 UPDATE |
| `credit_tier` TEXT | 当前档位（金牌/优秀/普通/受限），默认 "普通" | 由 `calculateTier()` 即时计算后写入 |
| `order_count` INTEGER | 历史完单总数 | 订单完成时 +1 |

所有信用变更都会在 `credit_ledger` 流水表留下完整审计记录，包含 `before_score`、`after_score`、`change_amount`、`source_type`、`reason`、关联的 `order_id` / `evaluation_id` / `appeal_id`。

---

## 二、六种信用流水来源

`credit_ledger.source_type` 取值共 6 种（定义于 [creditService.js#L3-L10](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L3-L10)）：

| source_type | 含义 | 正负 | 触发场景 |
|---|---|---|---|
| `完单` | 完成订单 | + | 订单 status → "已完成" |
| `评价` | 用户评价 | ± | 居民提交评价（按评分档位加减） |
| `投诉` | 用户投诉 | - | 订单标记 has_complaint=1 且完成 |
| `爽约` | 未到场爽约 | - | 订单标记 has_noshow=1（取消或完成均可） |
| `申诉` | 申诉结果 | + | 差评申诉成立，回退扣分 |
| `其他` | 其他调整 | ± | 兜底类别（历史遗留迁移用） |

---

## 三、每条流水从哪里产生

### 3.1 完单流水（+1 分）

**入口**：`orderService.updateOrderStatus(orderId, "已完成", extras)`
→ [orderService.js#L148-L232](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js#L148-L232)

**事务内依次执行**：
1. UPDATE `orders.status` = "已完成"（及实际开始/结束时间、投诉/爽约标记）
2. UPDATE `workers.order_count = order_count + 1`
3. 调用 `creditService.applyForOrderComplete(worker_id, orderId)` → 写一条 `source_type='完单'`、`change_amount=+1`、`reason='完成订单'` 的流水
4. 如果 `extras.has_complaint === 1` → 追加调用 `creditService.applyForComplaint(worker_id, orderId, '订单关联投诉记录')` → 写一条 `source_type='投诉'`、`change_amount=-10` 的流水
5. 如果 `extras.has_noshow === 1` → 追加调用 `creditService.applyForNoshow(worker_id, orderId)` → 写一条 `source_type='爽约'`、`change_amount=-15` 的流水

**注意**：一个订单完成时最多可产生 3 条流水（完单 + 投诉 + 爽约），都在同一个数据库事务里。

### 3.2 评价流水（+3 / +1 / 0 / -5 分）

**入口**：`evaluationService.createEvaluation({...})`
→ [evaluationService.js#L11-L89](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/evaluationService.js#L11-L89)

**前置校验**：订单必须已完成、该订单未评价过、人员/居民与订单匹配。

**评分换算规则**（`creditService.getScoreImpactByReview`）→ [creditService.js#L97-L102](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L97-L102)：

| overall_score（三项均值） | 信用分影响 | 是否标记差评 |
|---|---|---|
| ≥ 4.8 | +3 | 否 |
| ≥ 4.0 | +1 | 否 |
| ≥ 3.0 | 0 | 否 |
| < 3.0 | -5 | 是（`is_bad_review=1`） |

**事务内执行**：
1. INSERT `evaluations` 表（计算 overall_score，< 3.0 则 is_bad_review=1，review_status='已评价'）
2. 调用 `creditService.applyForEvaluation(workerId, orderId, overall, isBad, evaluationId)` → 写一条 `source_type='评价'` 的流水，reason 为"评价加分（X.X分）"或"差评扣分（X.X分）"

### 3.3 投诉流水（-10 分）

**入口 A**：订单完成时 `extras.has_complaint=1`（见 3.1）

**入口 B**：目前无独立投诉接口，只能在订单完成时顺带标记。

### 3.4 爽约流水（-15 分）

**入口 A**：订单完成时 `extras.has_noshow=1`（见 3.1）

**入口 B**：订单取消时（status → "已取消"且 has_noshow=1），seed 数据中演示了此路径 → [seed.js#L494-L501](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/seed.js#L494-L501)

**注意**：`addCreditLedger` 中对未完成订单的信用变更做了白名单校验 → [creditService.js#L123-L132](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L123-L132)，只有"申诉成功恢复"、"差评撤销"、"爽约扣分"三种理由允许跳过订单已完成校验，其他均被拦截。

### 3.5 申诉流水（回退扣分）

**入口**：`appealService.reviewAppeal(appealId, reviewer, "申诉成立", reviewNote)`
→ [appealService.js#L46-L95](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/appealService.js#L46-L95)

**事务内执行（仅当 decision="申诉成立"时）**：
1. UPDATE `appeals.status` = "申诉成立"，写入审核人、审核备注、审核时间
2. UPDATE `evaluations.review_status` = "申诉成立" **且** `is_bad_review = 0`（清除差评标记）
3. 调用 `creditService.reverseEvaluationScore(worker_id, evaluation_id, appealId)` → 重新计算原评价的 impact，取绝对值加回，写一条 `source_type='申诉'`、`reason='差评撤销'` 的流水

### 3.6 其他流水

迁移脚本中历史数据分类用，生产环境不主动产生。

---

## 四、核心加减分函数 — addCreditLedger

**位置**：[creditService.js#L104-L191](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L104-L191)

这是**唯一**会改变 `workers.credit_score` 的函数，所有链路最终都汇聚到这里。

**执行顺序**：
1. 读 `workers.credit_score` 作为变更前分数
2. 若传了 orderId：校验订单存在、（除非白名单理由）订单必须已完成、订单 worker_id 匹配
3. 计算 `after = clamp(before + change_amount, 0, 100)`（分数永远钳制在 0-100）
4. 计算实际变更量 `actualChange = after - before`（因钳制可能与入参不同）
5. 计算变更前后档位 `prevTier` / `tier`，判断是否跨档
6. **INSERT** `credit_ledger` 流水（写入 before_score, after_score, change_amount, source_type, reason, reason_detail, 关联 ID）
7. **UPDATE** `workers.credit_score = after, credit_tier = tier.tier`
8. 若跨档，打日志
9. 调用 `detectAndCreateAlert(workerId)` 做波动检测，可能产生告警

---

## 五、信用分档如何汇总

### 5.1 档位配置

定义于 [creditService.js#L21-L70](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L21-L70)：

| 档位 | 分数范围 | 优先级 | 派单权重 | 允许服务类型 |
|---|---|---|---|---|
| 金牌 | 90 - 100 | 4 | ×1.5 | 全品类（含月嫂） |
| 优秀 | 78 - 89 | 3 | ×1.1 | 多数品类（不含月嫂） |
| 普通 | 60 - 77 | 2 | ×1.0 | 基础品类（保洁/家务/陪护/做饭） |
| 受限 | 0 - 59 | 1 | ×0.5 | 仅日常保洁 |

### 5.2 档位计算时机

**每次信用分变更时即时计算**，由 `addCreditLedger` 内第 7 步 UPDATE 写入 `workers.credit_tier`。不需要离线汇总或定时任务。

### 5.3 分档影响的下游

| 下游场景 | 代码位置 | 读的字段 |
|---|---|---|
| 建单时校验是否允许承接该服务类型 | [orderService.js#L32-L41](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js#L32-L41) | `workers.credit_tier` |
| 派单候选排序（综合评分 = 信用分×档位权重×50% + 平均评分×30% + 完单量×20%） | [orderService.js#L74-L146](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js#L74-L146) | `workers.credit_score` + `workers.credit_tier`（取 dispatchBias） |

---

## 六、差评申诉复核 — 状态流转全景

### 6.1 涉及的状态字段

| 表 | 字段 | 取值 |
|---|---|---|
| `evaluations` | `review_status` | 已评价 → 已申诉 → 申诉成立 / 申诉驳回 |
| `appeals` | `status` | 复核中 → 申诉成立 / 申诉驳回 |
| `evaluations` | `is_bad_review` | 1（差评）→ 0（申诉成立时清零） |

### 6.2 完整状态机

```
居民提交差评
    │
    ▼
evaluations.is_bad_review = 1
evaluations.review_status = "已评价"
credit_ledger 写入一条 source_type="评价", change_amount=-5
workers.credit_score -= 5（钳制）
workers.credit_tier 重算
    │
    │ 家政员发起申诉
    ▼
appeals 插入一条 status="复核中"
evaluations.review_status = "已申诉"   ← 注意：此时信用分不动，差评标记仍在
    │
    ├─► 审核人裁定 "申诉驳回"
    │       │
    │       ▼
    │     appeals.status = "申诉驳回"
    │     evaluations.review_status = "申诉驳回"
    │     信用分不变，差评保留
    │
    └─► 审核人裁定 "申诉成立"
            │
            ▼
          appeals.status = "申诉成立"
          evaluations.review_status = "申诉成立"
          evaluations.is_bad_review = 0    ← 清除差评标记
          credit_ledger 写入一条 source_type="申诉", change_amount=+5, reason="差评撤销"
          workers.credit_score += 5（钳制）
          workers.credit_tier 重算
          波动检测 & 可能告警
```

**代码实现**：
- 发起申诉：[appealService.js#L7-L44](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/appealService.js#L7-L44)
- 复核裁定：[appealService.js#L46-L95](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/appealService.js#L46-L95)

### 6.3 申诉成功后的现有状态流转要点

- ✅ `evaluations.is_bad_review` 从 1 改为 0 → 后续差评率统计自动排除该条
- ✅ `evaluations.review_status` 改为 "申诉成立" → 统计 SQL 中 `review_status != '申诉成立'` 条件会排除
- ✅ 信用分回退：按原评价 impact 的**绝对值**加回（原差评扣 5 分则加回 5 分）
- ✅ 档位重算：如果分数回退后跨档，自动更新
- ✅ 留痕：申诉流水带 `appeal_id` 和 `evaluation_id`，可回溯
- ❌ 原差评那条 `credit_ledger` 流水**不会被修改或删除**，而是追加一条反向申诉流水，保持审计完整

---

## 七、家政员对居民的标记 — 不影响信用

`evaluationService.markResident()` → [evaluationService.js#L108-L126](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/evaluationService.js#L108-L126)

写入 `resident_marks` 表，可选标记：`优质居民` / `普通居民` / `需注意` / `难沟通`。

**这是家政员对居民的反向评价**，仅用于家政员接单参考，**完全不经过 creditService，不写入 credit_ledger，不影响任何家政员的信用分**。改规则时不要混淆方向。

---

## 八、哪些统计读流水，哪些读当前分

### 8.1 直接读 `workers` 表的当前快照（credit_score / credit_tier / order_count）

| 统计/功能 | 代码位置 | 读取字段 |
|---|---|---|
| 人员列表排序 | [orderService.js#L280-L283](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js#L280-L283) | `credit_score` |
| 建单时校验服务权限 | [orderService.js#L32-L41](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js#L32-L41) | `credit_tier` |
| 派单候选排序 | [orderService.js#L80-L146](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js#L80-L146) | `credit_score`, `credit_tier`, `order_count` |
| 人员基本统计 | [statsService.js#L4-L79](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js#L4-L79) | `credit_score`, `credit_tier`, `order_count` |
| 信用分分布统计 | [statsService.js#L81-L110](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js#L81-L110) | `credit_score` |
| 人员排行榜 | [statsService.js#L169-L200](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js#L169-L200) | `credit_score`, `credit_tier`, `order_count` |
| 分档影响统计 | [statsService.js#L241-L302](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js#L241-L302) | `credit_tier`, `credit_score`, `order_count` |
| 整体平均信用分 | [statsService.js#L139-L141](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js#L139-L141) | `credit_score` |

### 8.2 聚合 `credit_ledger` 流水表

| 统计/功能 | 代码位置 | 聚合方式 |
|---|---|---|
| 个人信用流水列表 | [creditService.js#L290-L310](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L290-L310) | 按 worker_id 倒序取最近 N 条 |
| 信用解释中的来源拆解（sourceBreakdown） | [creditService.js#L319-L334](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L319-L334) | `GROUP BY source_type`，SUM(change_amount), COUNT(*) |
| 信用解释中的近 30 天变动 | [creditService.js#L336-L342](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L336-L342) | `created_at >= 30天前` 过滤 |
| 波动检测（detectFluctuation） | [creditService.js#L409-L446](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L409-L446) | 取 N 天前最早一条流水的 `after_score`，与当前 `workers.credit_score` 做差 |
| 信用来源分布统计（按天/周/月） | [statsService.js#L202-L239](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js#L202-L239) | `GROUP BY source_type`，分别统计 gain/loss/net |

### 8.3 聚合 `evaluations` 表（注意排除申诉成立的差评）

| 统计/功能 | 代码位置 | 关键条件 |
|---|---|---|
| 差评数量 | [evaluationService.js#L143-L151](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/evaluationService.js#L143-L151) | `is_bad_review = 1 AND review_status != '申诉成立'` |
| 个人平均评分 | [evaluationService.js#L161-L172](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/evaluationService.js#L161-L172) | 全部评价取 AVG |
| 派单时的平均评分 | [orderService.js#L82-L84](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js#L82-L84) | 全部评价取 AVG |
| 整体差评率 | [statsService.js#L116-L120](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js#L116-L120) | `is_bad_review = 1 AND review_status != '申诉成立'` |
| 人员排行榜差评率 | [statsService.js#L179-L198](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js#L179-L198) | `is_bad_review = 1 AND review_status != '申诉成立'` |

> ⚠️ **改规则陷阱**：凡是统计"差评数/差评率"的 SQL，都带了 `review_status != '申诉成立'` 的排除条件。如果以后增加新的 review_status 值，要同步检查这些 SQL 是否需要调整。

---

## 九、波动告警机制

每次信用分变更后自动触发 `detectAndCreateAlert` → [creditService.js#L448-L480](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L448-L480)

告警规则（`FLUCTUATION_RULES`）：

| 周期 | 下跌阈值 | 上涨阈值 | 级别 |
|---|---|---|---|
| 1 天 | ≥ 10 分 | ≥ 15 分 | 严重 |
| 3 天 | ≥ 15 分 | ≥ 20 分 | 重要 |
| 7 天 | ≥ 20 分 | ≥ 25 分 | 提醒 |

**检测逻辑**：取该周期内最早一条 `credit_ledger` 流水的 `after_score`，与当前 `workers.credit_score` 比较。同一天内同级别同方向的告警去重（24 小时内只产生一条）。

告警写入 `credit_alerts` 表，含 `is_read` 标记供前端已读功能。

---

## 十、改规则对照清单（Checklist）

修改信用规则时，请逐项确认：

- [ ] 加减分值 → 改 `creditService.SCORE_RULES`（[creditService.js#L72-L81](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L72-L81)）
- [ ] 档位分数段 / 派单权重 / 允许服务类型 → 改 `creditService.CREDIT_TIER_CONFIG`（[creditService.js#L21-L70](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L21-L70)）
- [ ] 评价分数档位 → 改 `creditService.getScoreImpactByReview()`（[creditService.js#L97-L102](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L97-L102)）
- [ ] 新增来源类型 → 在 `SOURCE_TYPES`、`SOURCE_META` 注册，并检查 `addCreditLedger` 校验是否需要调整
- [ ] 新增评价状态 → 同步修改所有 `WHERE review_status != '申诉成立'` 的 SQL
- [ ] 允许未完成订单触发某类信用变更 → 将 reason 加入 `addCreditLedger` 的 `validReasonsForIncomplete` 白名单
- [ ] 波动告警阈值 → 改 `FLUCTUATION_RULES`（[creditService.js#L83-L87](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js#L83-L87)）
- [ ] 派单排序公式 → 改 `orderService.getDispatchCandidates()`（[orderService.js#L100-L103](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js#L100-L103)）

---

## 十一、文件索引

| 文件 | 职责 |
|---|---|
| [src/db/index.js](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/db/index.js) | 数据库初始化、表结构、历史数据迁移 |
| [src/services/creditService.js](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/creditService.js) | 信用分核心：加减分、分档、流水、波动告警 |
| [src/services/orderService.js](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/orderService.js) | 订单生命周期、完单触发信用变更、派单排序 |
| [src/services/evaluationService.js](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/evaluationService.js) | 居民评价、家政员标记居民、评价统计 |
| [src/services/appealService.js](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/appealService.js) | 申诉发起与复核、状态流转 |
| [src/services/statsService.js](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/services/statsService.js) | 各类聚合统计（分布、来源、分档、告警） |
| [src/routes/index.js](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/routes/index.js) | HTTP API 路由 |
| [src/seed.js](file:///Users/ding/Documents/SOLOCODE%203/0618/macmini/zj-00386-trustpoint-4/src/seed.js) | 示例数据生成（含申诉演示路径） |
