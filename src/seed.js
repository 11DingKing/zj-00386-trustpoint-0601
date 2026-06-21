const { getDb } = require("./db");
const creditService = require("./services/creditService");
const evaluationService = require("./services/evaluationService");
const appealService = require("./services/appealService");
const orderService = require("./services/orderService");

const SAMPLE_WORKERS = [
  {
    name: "王秀兰",
    phone: "13800000001",
    skills: "月嫂,育儿嫂,日常保洁",
    hire_date: "2019-03-15",
  },
  {
    name: "李桂芳",
    phone: "13800000002",
    skills: "高端保洁,家电深度清洗,日常保洁",
    hire_date: "2020-06-20",
  },
  {
    name: "张翠花",
    phone: "13800000003",
    skills: "老人陪护,简单做饭,日常保洁",
    hire_date: "2021-01-10",
  },
  {
    name: "陈美丽",
    phone: "13800000004",
    skills: "日常保洁,基础家务",
    hire_date: "2022-09-01",
  },
  {
    name: "刘春花",
    phone: "13800000005",
    skills: "月嫂,育儿嫂",
    hire_date: "2018-11-08",
  },
];

const SAMPLE_RESIDENTS = [
  { name: "张女士", phone: "13900000001", address: "阳光花园3栋201" },
  { name: "李先生", phone: "13900000002", address: "翠湖小区5栋1802" },
  { name: "王阿姨", phone: "13900000003", address: "和谐家园1栋503" },
  { name: "赵先生", phone: "13900000004", address: "金桂苑7栋1205" },
  { name: "孙女士", phone: "13900000005", address: "滨江豪庭10栋801" },
];

function seed() {
  const db = getDb();
  const count = db.prepare("SELECT COUNT(*) AS c FROM workers").get().c;
  if (count > 0) {
    console.log("[seed] 已有数据，跳过示例数据生成");
    return;
  }

  console.log("[seed] 开始生成示例数据...");

  const workerIds = [];
  for (const w of SAMPLE_WORKERS) {
    const r = db
      .prepare(
        "INSERT INTO workers (name, phone, skills, hire_date) VALUES (?, ?, ?, ?)",
      )
      .run(w.name, w.phone, w.skills, w.hire_date);
    workerIds.push(r.lastInsertRowid);
  }

  const residentIds = [];
  for (const r of SAMPLE_RESIDENTS) {
    const res = db
      .prepare("INSERT INTO residents (name, phone, address) VALUES (?, ?, ?)")
      .run(r.name, r.phone, r.address);
    residentIds.push(res.lastInsertRowid);
  }

  const today = new Date();
  function daysAgo(n) {
    const d = new Date(today);
    d.setDate(d.getDate() - n);
    return d.toLocaleString("zh-CN", { hour12: false }).replace(/\//g, "-");
  }
  function orderNo() {
    return "HK" + Math.floor(Math.random() * 90000000 + 10000000);
  }

  const scenarios = [
    {
      workerIdx: 0,
      residentIdx: 0,
      serviceType: "月嫂",
      daysAgo: 45,
      scheduled: daysAgo(45).split(" ")[0] + " 08:00",
      actualStart: daysAgo(45).split(" ")[0] + " 07:55",
      actualEnd: daysAgo(45).split(" ")[0] + " 18:00",
      status: "已完成",
      punctuality: 5,
      professionalism: 5,
      attitude: 5,
      content: "王姐专业又负责，宝宝护理非常到位，强烈推荐！",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 0,
      residentIdx: 1,
      serviceType: "育儿嫂",
      daysAgo: 30,
      scheduled: daysAgo(30).split(" ")[0] + " 09:00",
      actualStart: daysAgo(30).split(" ")[0] + " 09:05",
      actualEnd: daysAgo(30).split(" ")[0] + " 19:00",
      status: "已完成",
      punctuality: 4,
      professionalism: 5,
      attitude: 5,
      content: "经验丰富，和孩子互动很好，令人放心。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: { type: "优质居民", note: "沟通顺畅，按时付款" },
    },
    {
      workerIdx: 0,
      residentIdx: 2,
      serviceType: "日常保洁",
      daysAgo: 15,
      scheduled: daysAgo(15).split(" ")[0] + " 14:00",
      actualStart: daysAgo(15).split(" ")[0] + " 13:50",
      actualEnd: daysAgo(15).split(" ")[0] + " 17:30",
      status: "已完成",
      punctuality: 5,
      professionalism: 4,
      attitude: 5,
      content: "打扫得很干净，阿姨态度也很好。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 0,
      residentIdx: 3,
      serviceType: "月嫂",
      daysAgo: 5,
      scheduled: daysAgo(5).split(" ")[0] + " 08:00",
      actualStart: daysAgo(5).split(" ")[0] + " 08:00",
      actualEnd: daysAgo(5).split(" ")[0] + " 18:30",
      status: "已完成",
      punctuality: 5,
      professionalism: 5,
      attitude: 4,
      content: "整体不错，照顾产妇和婴儿很专业。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },

    {
      workerIdx: 1,
      residentIdx: 1,
      serviceType: "高端保洁",
      daysAgo: 40,
      scheduled: daysAgo(40).split(" ")[0] + " 09:00",
      actualStart: daysAgo(40).split(" ")[0] + " 09:10",
      actualEnd: daysAgo(40).split(" ")[0] + " 15:00",
      status: "已完成",
      punctuality: 4,
      professionalism: 5,
      attitude: 4,
      content: "清洁效果很好，工具专业。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 1,
      residentIdx: 2,
      serviceType: "家电深度清洗",
      daysAgo: 25,
      scheduled: daysAgo(25).split(" ")[0] + " 10:00",
      actualStart: daysAgo(25).split(" ")[0] + " 09:55",
      actualEnd: daysAgo(25).split(" ")[0] + " 13:00",
      status: "已完成",
      punctuality: 5,
      professionalism: 5,
      attitude: 5,
      content: "油烟机清洗得非常干净，超出预期！",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: { type: "优质居民", note: "家里环境好" },
    },
    {
      workerIdx: 1,
      residentIdx: 0,
      serviceType: "日常保洁",
      daysAgo: 12,
      scheduled: daysAgo(12).split(" ")[0] + " 13:00",
      actualStart: daysAgo(12).split(" ")[0] + " 13:00",
      actualEnd: daysAgo(12).split(" ")[0] + " 16:00",
      status: "已完成",
      punctuality: 5,
      professionalism: 4,
      attitude: 4,
      content: "整体满意，卫生间边角还可以更仔细些。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 1,
      residentIdx: 4,
      serviceType: "高端保洁",
      daysAgo: 3,
      scheduled: daysAgo(3).split(" ")[0] + " 08:30",
      actualStart: daysAgo(3).split(" ")[0] + " 08:45",
      actualEnd: daysAgo(3).split(" ")[0] + " 14:30",
      status: "已完成",
      punctuality: 3,
      professionalism: 4,
      attitude: 3,
      content: "迟到了一会儿，态度一般。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: { type: "难沟通", note: "对时间要求特别严格" },
    },

    {
      workerIdx: 2,
      residentIdx: 3,
      serviceType: "老人陪护",
      daysAgo: 50,
      scheduled: daysAgo(50).split(" ")[0] + " 07:00",
      actualStart: daysAgo(50).split(" ")[0] + " 07:00",
      actualEnd: daysAgo(50).split(" ")[0] + " 19:00",
      status: "已完成",
      punctuality: 5,
      professionalism: 5,
      attitude: 5,
      content: "对我家老人非常耐心细致，饭也做得可口。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: { type: "优质居民", note: "家人配合度高" },
    },
    {
      workerIdx: 2,
      residentIdx: 4,
      serviceType: "简单做饭",
      daysAgo: 35,
      scheduled: daysAgo(35).split(" ")[0] + " 11:00",
      actualStart: daysAgo(35).split(" ")[0] + " 11:05",
      actualEnd: daysAgo(35).split(" ")[0] + " 13:00",
      status: "已完成",
      punctuality: 4,
      professionalism: 4,
      attitude: 5,
      content: "家常菜味道不错，分量足。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 2,
      residentIdx: 0,
      serviceType: "日常保洁",
      daysAgo: 20,
      scheduled: daysAgo(20).split(" ")[0] + " 15:00",
      actualStart: daysAgo(20).split(" ")[0] + " 15:40",
      actualEnd: daysAgo(20).split(" ")[0] + " 18:30",
      status: "已完成",
      punctuality: 2,
      professionalism: 3,
      attitude: 3,
      content: "迟到了40分钟，解释说是堵车，但提前不沟通，体验不好。",
      hasComplaint: 1,
      hasNoshow: 0,
      residentMark: null,
      needAppeal: {
        reason: "当天确实有交通事故导致封路，有交警证明可提供",
        evidence: "交通事故现场照片及交警记录截图",
      },
    },
    {
      workerIdx: 2,
      residentIdx: 1,
      serviceType: "老人陪护",
      daysAgo: 8,
      scheduled: daysAgo(8).split(" ")[0] + " 07:30",
      actualStart: daysAgo(8).split(" ")[0] + " 07:35",
      actualEnd: daysAgo(8).split(" ")[0] + " 19:30",
      status: "已完成",
      punctuality: 4,
      professionalism: 4,
      attitude: 5,
      content: "陪护很到位，老人很满意。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },

    {
      workerIdx: 3,
      residentIdx: 2,
      serviceType: "日常保洁",
      daysAgo: 28,
      scheduled: daysAgo(28).split(" ")[0] + " 10:00",
      actualStart: daysAgo(28).split(" ")[0] + " 10:00",
      actualEnd: daysAgo(28).split(" ")[0] + " 13:00",
      status: "已完成",
      punctuality: 5,
      professionalism: 3,
      attitude: 4,
      content: "基础保洁还行，厨房灶台油垢没擦干净。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 3,
      residentIdx: 4,
      serviceType: "基础家务",
      daysAgo: 18,
      scheduled: daysAgo(18).split(" ")[0] + " 09:00",
      actualStart: daysAgo(18).split(" ")[0] + " 09:15",
      actualEnd: daysAgo(18).split(" ")[0] + " 12:00",
      status: "已完成",
      punctuality: 3,
      professionalism: 3,
      attitude: 3,
      content: "普普通通，没什么亮点也没大问题。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: { type: "普通居民", note: "需求比较明确" },
    },
    {
      workerIdx: 3,
      residentIdx: 0,
      serviceType: "日常保洁",
      daysAgo: 10,
      scheduled: daysAgo(10).split(" ")[0] + " 14:00",
      actualStart: null,
      actualEnd: null,
      status: "已取消",
      punctuality: null,
      professionalism: null,
      attitude: null,
      content: null,
      hasComplaint: 0,
      hasNoshow: 1,
      residentMark: null,
    },
    {
      workerIdx: 3,
      residentIdx: 1,
      serviceType: "日常保洁",
      daysAgo: 2,
      scheduled: daysAgo(2).split(" ")[0] + " 09:00",
      actualStart: daysAgo(2).split(" ")[0] + " 09:00",
      actualEnd: daysAgo(2).split(" ")[0] + " 12:30",
      status: "已完成",
      punctuality: 5,
      professionalism: 3,
      attitude: 4,
      content: "准时到达，打扫一般。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },

    {
      workerIdx: 4,
      residentIdx: 0,
      serviceType: "月嫂",
      daysAgo: 60,
      scheduled: daysAgo(60).split(" ")[0] + " 08:00",
      actualStart: daysAgo(60).split(" ")[0] + " 07:50",
      actualEnd: daysAgo(60).split(" ")[0] + " 20:00",
      status: "已完成",
      punctuality: 5,
      professionalism: 5,
      attitude: 5,
      content: "金牌月嫂当之无愧！照顾母婴非常专业，经验丰富。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: { type: "优质居民", note: "非常通情达理" },
    },
    {
      workerIdx: 4,
      residentIdx: 3,
      serviceType: "育儿嫂",
      daysAgo: 42,
      scheduled: daysAgo(42).split(" ")[0] + " 08:00",
      actualStart: daysAgo(42).split(" ")[0] + " 08:00",
      actualEnd: daysAgo(42).split(" ")[0] + " 19:00",
      status: "已完成",
      punctuality: 5,
      professionalism: 5,
      attitude: 5,
      content: "早教互动做得很好，孩子非常喜欢刘阿姨。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 4,
      residentIdx: 4,
      serviceType: "月嫂",
      daysAgo: 22,
      scheduled: daysAgo(22).split(" ")[0] + " 08:00",
      actualStart: daysAgo(22).split(" ")[0] + " 07:55",
      actualEnd: daysAgo(22).split(" ")[0] + " 19:30",
      status: "已完成",
      punctuality: 5,
      professionalism: 5,
      attitude: 4,
      content: "专业能力强，照顾周到。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 4,
      residentIdx: 2,
      serviceType: "育儿嫂",
      daysAgo: 6,
      scheduled: daysAgo(6).split(" ")[0] + " 08:30",
      actualStart: daysAgo(6).split(" ")[0] + " 08:30",
      actualEnd: daysAgo(6).split(" ")[0] + " 19:00",
      status: "已完成",
      punctuality: 5,
      professionalism: 5,
      attitude: 5,
      content: "对孩子很有耐心，辅食做得也很讲究。",
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
    {
      workerIdx: 4,
      residentIdx: 1,
      serviceType: "月嫂",
      daysAgo: 1,
      scheduled: daysAgo(1).split(" ")[0] + " 08:00",
      actualStart: daysAgo(1).split(" ")[0] + " 08:00",
      actualEnd: null,
      status: "服务中",
      punctuality: null,
      professionalism: null,
      attitude: null,
      content: null,
      hasComplaint: 0,
      hasNoshow: 0,
      residentMark: null,
    },
  ];

  const createdOrders = [];
  for (const s of scenarios) {
    const worker = db
      .prepare("SELECT * FROM workers WHERE id = ?")
      .get(workerIds[s.workerIdx]);
    const tier =
      creditService.CREDIT_TIER_CONFIG.find(
        (t) => t.tier === worker.credit_tier,
      ) || creditService.CREDIT_TIER_CONFIG[2];
    const canAccept = orderService.checkServiceAllowed(
      tier.allowedServices,
      s.serviceType,
    );

    const result = db
      .prepare(
        `
      INSERT INTO orders (order_no, worker_id, resident_id, service_type, scheduled_time, actual_start_time, actual_end_time, status, has_complaint, has_noshow, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        orderNo(),
        workerIds[s.workerIdx],
        residentIds[s.residentIdx],
        s.serviceType,
        s.scheduled,
        s.actualStart,
        s.actualEnd,
        "待服务",
        0,
        0,
        daysAgo(s.daysAgo),
      );
    createdOrders.push({ id: result.lastInsertRowid, scenario: s });
  }

  for (const { id, scenario } of createdOrders) {
    const s = scenario;

    if (s.status === "已取消") {
      db.prepare(
        "UPDATE orders SET status = '已取消', has_noshow = ? WHERE id = ?",
      ).run(s.hasNoshow, id);
      if (s.hasNoshow) {
        creditService.applyForNoshow(workerIds[s.workerIdx], id);
      }
      continue;
    }

    if (s.status === "服务中") {
      db.prepare(
        "UPDATE orders SET status = '服务中', actual_start_time = ? WHERE id = ?",
      ).run(s.actualStart, id);
      continue;
    }

    if (s.status === "已完成") {
      orderService.updateOrderStatus(id, "服务中", {
        actual_start_time: s.actualStart,
      });
      orderService.updateOrderStatus(id, "已完成", {
        actual_end_time: s.actualEnd,
        has_complaint: s.hasComplaint,
        has_noshow: s.hasNoshow,
      });
    }

    if (s.punctuality !== null && s.status === "已完成") {
      const ev = evaluationService.createEvaluation({
        orderId: id,
        workerId: workerIds[s.workerIdx],
        residentId: residentIds[s.residentIdx],
        punctuality: s.punctuality,
        professionalism: s.professionalism,
        attitude: s.attitude,
        content: s.content,
      });

      if (ev.success && s.needAppeal) {
        appealService.createAppeal({
          evaluationId: ev.id,
          workerId: workerIds[s.workerIdx],
          reason: s.needAppeal.reason,
          evidence: s.needAppeal.evidence,
        });
      }
    }

    if (s.residentMark) {
      evaluationService.markResident({
        workerId: workerIds[s.workerIdx],
        residentId: residentIds[s.residentIdx],
        markType: s.residentMark.type,
        markNote: s.residentMark.note,
      });
    }
  }

  const appealToReview = db
    .prepare("SELECT id FROM appeals WHERE status = '复核中' LIMIT 1")
    .get();
  if (appealToReview) {
    appealService.reviewAppeal(
      appealToReview.id,
      "平台管理员-周姐",
      "申诉成立",
      "已核实当日该路段确实发生交通事故导致封路，申诉成立，信用分恢复。",
    );
  }

  console.log(`[seed] 示例数据生成完成：`);
  console.log(`  - 家政人员：${workerIds.length} 名`);
  console.log(`  - 居民：${residentIds.length} 名`);
  console.log(`  - 订单：${createdOrders.length} 个`);
  console.log(
    `  - 评价：${db.prepare("SELECT COUNT(*) AS c FROM evaluations").get().c} 条`,
  );
  console.log(
    `  - 信用流水：${db.prepare("SELECT COUNT(*) AS c FROM credit_ledger").get().c} 条`,
  );
  console.log(
    `  - 申诉：${db.prepare("SELECT COUNT(*) AS c FROM appeals").get().c} 条`,
  );
}

module.exports = { seed };
