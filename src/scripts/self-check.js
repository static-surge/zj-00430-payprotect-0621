const http = require("http");
const dayjs = require("dayjs");

const BASE_URL = "localhost";
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 3000;

const results = [];
let passCount = 0;
let failCount = 0;

function request(method, path, data = null) {
  return new Promise((resolve, reject) => {
    const options = {
      hostname: BASE_URL,
      port: PORT,
      path: path,
      method: method,
      headers: {
        "Content-Type": "application/json",
      },
    };

    const req = http.request(options, (res) => {
      let body = "";
      res.on("data", (chunk) => {
        body += chunk;
      });
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode, data: JSON.parse(body) });
        } catch (e) {
          resolve({ status: res.statusCode, data: body });
        }
      });
    });

    req.on("error", (e) => {
      reject(e);
    });

    if (data) {
      req.write(JSON.stringify(data));
    }

    req.end();
  });
}

function assert(description, condition, actual = "", expected = "") {
  const passed = condition;
  if (passed) {
    passCount++;
    console.log(`  ✓ ${description}`);
  } else {
    failCount++;
    console.log(`  ✗ ${description}`);
    if (actual !== "" || expected !== "") {
      console.log(`    期望: ${expected}`);
      console.log(`    实际: ${actual}`);
    }
  }
  results.push({ description, passed, actual, expected });
  return passed;
}

function section(title) {
  console.log("\n" + "=".repeat(60));
  console.log(`  ${title}`);
  console.log("=".repeat(60));
}

function subsection(title) {
  console.log(`\n  ${title}`);
  console.log("  " + "-".repeat(50));
}

async function runSelfCheck() {
  console.log("\n" + "═".repeat(60));
  console.log("  罕见病药品单独支付服务 - 交付前自检");
  console.log("  Rare Drug Separate Payment Self-Check");
  console.log("═".repeat(60));
  console.log(`  服务地址: http://${BASE_URL}:${PORT}`);
  console.log(`  检查时间: ${dayjs().format("YYYY-MM-DD HH:mm:ss")}`);

  try {
    await healthCheck();
    await drugCatalogCheck();
    await patientCasesCheck();
    await pendingApplicationCheck();
    await approvalCheck();
    await settlementCheck();
    await reversalAndProtectionCheck();
    await policySuspensionCheck();
    await statisticsCheck();
    await summaryReport();
  } catch (err) {
    console.error("\n  ❌ 自检过程出错:", err.message);
    process.exit(1);
  }
}

async function healthCheck() {
  section("第0步：服务健康检查");

  try {
    const res = await request("GET", "/api/health");
    assert("服务响应正常", res.status === 200, res.status, 200);
    assert("返回码 code=0", res.data.code === 0, res.data.code, 0);
    assert(
      "数据库连接正常",
      res.data.data?.status === "ok",
      res.data.data?.status,
      "ok",
    );
    assert(
      "数据库状态为 connected",
      res.data.data?.db === "connected",
      res.data.data?.db,
      "connected",
    );
  } catch (err) {
    assert("服务可访问", false, err.message, "服务正常响应");
    throw err;
  }
}

async function drugCatalogCheck() {
  section("第1步：药品目录检查");

  subsection("1.1 药品列表");
  const listRes = await request("GET", "/api/drugs?pageSize=20");
  assert("接口返回成功", listRes.data.code === 0, listRes.data.code, 0);
  assert(
    "药品数量 ≥ 4种",
    listRes.data.data.total >= 4,
    listRes.data.data.total,
    "≥ 4",
  );

  const drugs = listRes.data.data.list;
  const drug1 = drugs.find((d) => d.drug_code === "DR001");
  assert("包含诺西那生钠注射液", !!drug1, drug1?.drug_name, "诺西那生钠注射液");

  subsection("1.2 药品详情（诺西那生钠）");
  const detailRes = await request("GET", `/api/drugs/${drug1?.id || 1}`);
  const detail = detailRes.data.data;
  assert("药品详情返回成功", detailRes.data.code === 0);
  assert("包含适应症", detail?.indications?.length > 0);
  assert("包含定点机构", detail?.institutions?.length > 0);
  assert("包含审核材料", detail?.reviewMaterials?.length > 0);
  assert("包含待遇规则", detail?.benefitRules?.length > 0);
  assert(
    "支付比例为80%",
    detail?.payment_ratio === 0.8,
    detail?.payment_ratio,
    0.8,
  );
  assert(
    "年度限额30万元",
    detail?.max_amount_per_year === 300000,
    detail?.max_amount_per_year,
    300000,
  );

  subsection("1.3 不同药品规则差异验证");
  const drug2 = drugs.find((d) => d.drug_code === "DR002");
  const detail2Res = await request("GET", `/api/drugs/${drug2?.id || 2}`);
  const detail2 = detail2Res.data.data;
  assert(
    "利司扑兰起付线2000元",
    detail2?.deductible === 2000,
    detail2?.deductible,
    2000,
  );
  assert(
    "利司扑兰支付比例75%",
    detail2?.payment_ratio === 0.75,
    detail2?.payment_ratio,
    0.75,
  );
  assert(
    "利司扑兰占用慢病限额",
    detail2?.occupy_chronic_limit === 1,
    detail2?.occupy_chronic_limit,
    1,
  );
}

async function patientCasesCheck() {
  section("第2步：患者案例检查");

  subsection("2.1 患者列表");
  const listRes = await request("GET", "/api/patients?pageSize=20");
  assert("接口返回成功", listRes.data.code === 0);
  assert(
    "患者数量 ≥ 5人",
    listRes.data.data.total >= 5,
    listRes.data.data.total,
    "≥ 5",
  );

  subsection("2.2 患者详情（张三）");
  const detailRes = await request("GET", "/api/patients/1");
  const patient = detailRes.data.data;
  assert("患者详情返回成功", detailRes.data.code === 0);
  assert("患者姓名为张三", patient?.name === "张三", patient?.name, "张三");
  assert("参保类型为职工医保", patient?.insurance_type === "职工医保");
  assert("参保状态正常", patient?.insurance_status === "insured");
  assert("包含诊断记录", patient?.diagnoses?.length > 0);
  assert("包含处方记录", patient?.prescriptions?.length > 0);
  assert("包含历史报销", patient?.reimbursement_records?.length > 0);
  assert("包含单独支付申请", patient?.separate_applications?.length > 0);

  subsection("2.3 特殊患者验证");
  const patient5Res = await request("GET", "/api/patients/5");
  const patient5 = patient5Res.data.data;
  assert("钱七参保状态为暂停", patient5?.insurance_status === "suspended");
}

async function pendingApplicationCheck() {
  section("第3步：待审核场景检查");

  subsection("3.1 待审核申请列表");
  const listRes = await request(
    "GET",
    "/api/applications?status=pending&pageSize=20",
  );
  assert("接口返回成功", listRes.data.code === 0);
  assert(
    "待审核申请 ≥ 2条",
    listRes.data.data.total >= 2,
    listRes.data.data.total,
    "≥ 2",
  );

  const pendingList = listRes.data.data.list;
  const wangwuApp = pendingList.find((a) => a.patient_name === "王五");
  assert("包含王五的待审核申请", !!wangwuApp);

  subsection("3.2 待审核申请详情");
  const appId = wangwuApp?.id || 3;
  const detailRes = await request("GET", `/api/applications/${appId}`);
  const app = detailRes.data.data;
  assert("申请详情返回成功", detailRes.data.code === 0);
  assert("状态为待审核", app?.status === "pending", app?.status, "pending");
  assert("包含患者信息", !!app?.patient_name);
  assert("包含诊断信息", !!app?.disease_name);
  assert("包含处方信息", !!app?.prescription_no);
  assert("包含审核材料清单", Array.isArray(app?.review_materials));
  assert("材料数量 ≥ 5种", app?.review_materials?.length >= 5);
  assert(
    "材料均已提交",
    app?.review_materials?.every((m) => m.is_submitted === true),
  );

  subsection("3.3 资格校验");
  const validateRes = await request(
    "GET",
    `/api/applications/validate?patient_id=${app?.patient_id || 3}&drug_id=${app?.drug_id || 2}&diagnosis_id=${app?.diagnosis_id || 3}&prescription_id=${app?.prescription_id || 3}`,
  );
  assert(
    "资格校验通过",
    validateRes.data.data?.valid === true,
    validateRes.data.data?.valid,
    true,
  );
  assert("可以申请", validateRes.data.data?.can_apply === true);
}

async function approvalCheck() {
  section("第4步：审核通过场景检查");

  subsection("4.1 已通过申请列表");
  const listRes = await request(
    "GET",
    "/api/applications?status=approved&pageSize=20",
  );
  assert("接口返回成功", listRes.data.code === 0);
  assert(
    "已通过申请 ≥ 2条",
    listRes.data.data.total >= 2,
    listRes.data.data.total,
    "≥ 2",
  );

  const zhangsanApp = listRes.data.data.list.find(
    (a) => a.patient_name === "张三",
  );
  assert("包含张三的已通过申请", !!zhangsanApp);

  subsection("4.2 已通过申请详情");
  const appId = zhangsanApp?.id || 1;
  const detailRes = await request("GET", `/api/applications/${appId}`);
  const app = detailRes.data.data;
  assert("状态为已通过", app?.status === "approved", app?.status, "approved");
  assert("有审核日期", !!app?.approve_date);
  assert("有审核员", !!app?.reviewer);
  assert("有审核意见", !!app?.review_opinion);
  assert("有生效日期", !!app?.effective_start_date);
  assert("有截止日期", !!app?.effective_end_date);
  assert(
    "有效期约1年",
    dayjs(app?.effective_end_date).diff(
      dayjs(app?.effective_start_date),
      "day",
    ) >= 360,
  );

  subsection("4.3 执行审核通过（新申请）");
  const pendingListRes = await request(
    "GET",
    "/api/applications?status=pending&pageSize=1",
  );
  const pendingApp = pendingListRes.data.data.list?.[0];

  if (pendingApp) {
    const approveRes = await request(
      "POST",
      `/api/applications/${pendingApp.id}/approve`,
      {
        reviewer: "自检系统",
        review_opinion: "自检演示-审核通过",
      },
    );
    assert(
      "审核通过操作成功",
      approveRes.data.code === 0,
      approveRes.data.code,
      0,
    );

    const afterDetail = await request(
      "GET",
      `/api/applications/${pendingApp.id}`,
    );
    assert(
      "审核后状态变为已通过",
      afterDetail.data.data?.status === "approved",
      afterDetail.data.data?.status,
      "approved",
    );
    assert("审核员已记录", afterDetail.data.data?.reviewer === "自检系统");
  } else {
    console.log("  ⚠ 没有可审核的待申请，跳过");
  }
}

async function settlementCheck() {
  section("第5步：购药结算场景检查");

  subsection("5.1 结算测算（无起付线、不占慢病）");
  const calc1Res = await request(
    "GET",
    "/api/settlements/calculate?application_id=1&quantity=1&unit_price=69700&institution_id=4",
  );
  const calc1 = calc1Res.data.data;
  assert("测算接口返回成功", calc1Res.data.code === 0);
  assert(
    "总费用 = 69700元",
    calc1?.total_amount === 69700,
    calc1?.total_amount,
    69700,
  );
  assert(
    "起付线 = 0元",
    calc1?.deductible_amount === 0,
    calc1?.deductible_amount,
    0,
  );
  assert(
    "支付比例 = 80%",
    calc1?.payment_ratio === 0.8,
    calc1?.payment_ratio,
    0.8,
  );

  const expectedInsurancePay = parseFloat((69700 * 0.8).toFixed(2));
  assert(
    "基金支付 = 55760元",
    Math.abs(calc1?.insurance_pay - expectedInsurancePay) < 0.01,
    calc1?.insurance_pay,
    expectedInsurancePay,
  );

  const expectedSelfPay = parseFloat((69700 * 0.2).toFixed(2));
  assert(
    "个人自付 = 13940元",
    Math.abs(calc1?.self_pay - expectedSelfPay) < 0.01,
    calc1?.self_pay,
    expectedSelfPay,
  );

  assert(
    "不占用慢病限额",
    calc1?.occupy_chronic_amount === 0,
    calc1?.occupy_chronic_amount,
    0,
  );

  subsection("5.2 执行结算");
  const settleRes = await request("POST", "/api/settlements", {
    application_id: 1,
    institution_id: 4,
    prescription_id: 1,
    drug_spec: "5ml:12mg",
    quantity: 1,
    unit_price: 69700.0,
    remark: "自检演示结算",
  });
  assert("结算执行成功", settleRes.data.code === 0, settleRes.data.code, 0);
  assert("返回结算编号", !!settleRes.data.data?.settle_no);
  assert("基金支付金额正确", settleRes.data.data?.insurance_pay === 55760);

  subsection("5.3 验证结算记录");
  const settleListRes = await request(
    "GET",
    "/api/settlements?patient_id=1&pageSize=20",
  );
  const normalSettles = settleListRes.data.data.list.filter(
    (s) => s.settle_type === "normal",
  );
  assert("结算记录数增加", normalSettles.length >= 2);

  const patientRes = await request("GET", "/api/patients/1");
  const chronicUsedBefore = 5000;
  assert(
    "不占慢病限额-限额使用量不变",
    Math.abs(patientRes.data.data?.chronic_limit_used - chronicUsedBefore) < 1,
    patientRes.data.data?.chronic_limit_used,
    chronicUsedBefore + "（不变）",
  );
}

async function reversalAndProtectionCheck() {
  section("第6步：冲销保护场景检查");

  subsection("6.1 找到可冲销的结算记录");
  const settleListRes = await request(
    "GET",
    "/api/settlements?patient_id=1&pageSize=20",
  );
  const normalSettle = settleListRes.data.data.list.find(
    (s) => s.settle_type === "normal",
  );
  assert("存在可冲销的正常结算记录", !!normalSettle);

  subsection("6.2 执行冲销操作");
  if (normalSettle) {
    const refundRes = await request(
      "POST",
      `/api/settlements/${normalSettle.id}/refund`,
      {
        refund_date: dayjs().format("YYYY-MM-DD"),
        reason: "自检演示-冲销",
      },
    );
    assert("冲销操作成功", refundRes.data.code === 0, refundRes.data.code, 0);
    assert("返回冲销结算号", !!refundRes.data.data?.settle_no);

    subsection("6.3 验证冲销结果");
    const afterListRes = await request(
      "GET",
      "/api/settlements?patient_id=1&pageSize=50",
    );
    const refundRecords = afterListRes.data.data.list.filter(
      (s) => s.settle_type === "refund",
    );
    assert("存在冲销记录", refundRecords.length >= 1);

    const lastRefund = refundRecords[0];
    assert("冲销金额为负数", lastRefund?.total_amount < 0);
    assert("冲销基金支付为负数", lastRefund?.insurance_pay < 0);
    assert("有原始结算ID关联", !!lastRefund?.original_settle_id);

    const originalStillExists = afterListRes.data.data.list.some(
      (s) => s.id === normalSettle.id && s.settle_type === "normal",
    );
    assert("原结算记录保留（未删除）", originalStillExists === true);
  }

  subsection("6.4 政策保护验证");
  const previewRes = await request("POST", "/api/policy-preview/1/preview", {
    payment_ratio: 0.7,
    max_amount_per_year: 250000,
    end_date: dayjs().add(1, "month").format("YYYY-MM-DD"),
  });
  assert("政策预检接口返回成功", previewRes.data.code === 0);

  const preview = previewRes.data.data;
  assert(
    "有受保护的结算记录",
    preview?.summary?.protected_settlements_count > 0,
    preview?.summary?.protected_settlements_count,
    "> 0",
  );
  assert(
    "保护结算金额 > 0",
    preview?.summary?.protected_settlements_amount > 0,
  );

  const protectedList = preview?.protected_settlements?.list || [];
  if (protectedList.length > 0) {
    const firstProtected = protectedList[0];
    assert("保护标记 is_protected=true", firstProtected?.is_protected === true);
    assert(
      "不可冲销标记 cannot_be_reversed=true",
      firstProtected?.cannot_be_reversed === true,
    );
    assert(
      "有法律保护说明",
      firstProtected?.protections?.some((p) => p.type === "legal_protection"),
    );
    assert(
      "有政策保护说明",
      firstProtected?.protections?.some((p) => p.type === "policy_protection"),
    );
  }

  subsection("6.5 影响范围分析");
  assert("有待审核申请受影响", preview?.affected_new_applications?.count >= 0);
  assert("有历史待遇患者", preview?.affected_historical_patients?.count > 0);

  const historicalPatients = preview?.affected_historical_patients?.list || [];
  if (historicalPatients.length > 0) {
    assert(
      "历史患者可按原待遇结算",
      historicalPatients[0]?.can_use_historical === true,
    );
  }
}

async function policySuspensionCheck() {
  section("第7步：政策暂停场景检查");

  subsection("7.1 暂停药品");
  const suspendRes = await request("POST", "/api/drugs/4/suspend", {
    reason: "自检演示-药品暂停",
    suspension_date: dayjs().format("YYYY-MM-DD"),
  });
  assert(
    "药品暂停操作成功",
    suspendRes.data.code === 0,
    suspendRes.data.code,
    0,
  );

  subsection("7.2 验证暂停后新申请受限");
  const drugDetailRes = await request("GET", "/api/drugs/4");
  assert(
    "药品状态变为未激活",
    drugDetailRes.data.data?.is_active === 0,
    drugDetailRes.data.data?.is_active,
    0,
  );
  assert("有暂停原因", !!drugDetailRes.data.data?.suspension_reason);

  const validateRes = await request(
    "GET",
    "/api/applications/validate?patient_id=4&drug_id=4&diagnosis_id=4&prescription_id=4",
  );
  assert(
    "暂停后新申请校验不通过",
    validateRes.data.data?.valid === false,
    validateRes.data.data?.valid,
    false,
  );
  assert(
    "错误信息包含药品已暂停",
    validateRes.data.data?.errors?.some((e) => e.includes("暂停")),
    validateRes.data.data?.errors?.join("；"),
    "包含'暂停'相关错误",
  );

  subsection("7.3 历史待遇验证（老人老办法）");
  const approvedAppRes = await request(
    "GET",
    "/api/applications?status=approved&drug_id=1&pageSize=1",
  );
  const approvedApp = approvedAppRes.data.data.list?.[0];

  if (approvedApp) {
    const calcRes = await request(
      "GET",
      `/api/settlements/calculate?application_id=${approvedApp.id}&quantity=1&unit_price=69700&institution_id=4`,
    );
    assert("已通过资格的患者仍可结算（原政策）", calcRes.data.code === 0);
  }

  subsection("7.4 恢复药品");
  const resumeRes = await request("POST", "/api/drugs/4/resume", {
    resume_date: dayjs().format("YYYY-MM-DD"),
  });
  assert("药品恢复操作成功", resumeRes.data.code === 0);

  const afterResume = await request("GET", "/api/drugs/4");
  assert("药品状态恢复为激活", afterResume.data.data?.is_active === 1);
}

async function statisticsCheck() {
  section("第8步：统计报表检查");

  subsection("8.1 总体概览");
  const overviewRes = await request("GET", "/api/statistics/overview");
  assert("概览接口返回成功", overviewRes.data.code === 0);
  const overview = overviewRes.data.data;
  assert("包含结算统计", !!overview?.settlement);
  assert("包含申请统计", !!overview?.applications);
  assert("包含在享待遇人数", overview?.active_patients !== undefined);
  assert("包含按药品统计", Array.isArray(overview?.by_drug));
  assert("申请通过率 ≥ 0%", overview?.applications?.approve_rate >= 0);

  subsection("8.2 按药品统计");
  const byDrugRes = await request("GET", "/api/statistics/by-drug");
  assert("按药品统计返回成功", byDrugRes.data.code === 0);
  assert("药品数量 ≥ 4种", byDrugRes.data.data.length >= 4);

  subsection("8.3 按月份统计");
  const byMonthRes = await request("GET", "/api/statistics/by-month");
  assert("按月份统计返回成功", byMonthRes.data.code === 0);
  assert("返回12个月数据", byMonthRes.data.data?.monthly?.length === 12);
  assert("有年度汇总", !!byMonthRes.data.data?.yearly_total);

  subsection("8.4 按机构统计");
  const byInstRes = await request("GET", "/api/statistics/by-institution");
  assert("按机构统计返回成功", byInstRes.data.code === 0);
  assert("包含机构数据", byInstRes.data.data?.institutions?.length > 0);
  assert("包含平均值对比", !!byInstRes.data.data?.averages);

  subsection("8.5 退回原因分析");
  const rejectRes = await request("GET", "/api/statistics/reject-reasons");
  assert("退回原因分析返回成功", rejectRes.data.code === 0);
  assert("有总退回数统计", rejectRes.data.data?.total_rejected !== undefined);
  assert("有按类别统计", !!rejectRes.data.data?.by_category);
  assert("有按原因统计", Array.isArray(rejectRes.data.data?.by_reason));

  subsection("8.6 慢病限额使用");
  const chronicRes = await request(
    "GET",
    "/api/statistics/chronic-limit-usage",
  );
  assert("慢病限额统计返回成功", chronicRes.data.code === 0);
  assert("有汇总数据", !!chronicRes.data.data?.summary);
  assert("有TOP患者排名", Array.isArray(chronicRes.data.data?.top_patients));
}

async function summaryReport() {
  section("自检结果汇总");

  console.log(`\n  总检查项: ${results.length}`);
  console.log(`  通过: ${passCount} ✓`);
  console.log(`  失败: ${failCount} ✗`);
  console.log(`  通过率: ${((passCount / results.length) * 100).toFixed(1)}%`);

  if (failCount > 0) {
    console.log("\n  失败项明细:");
    results
      .filter((r) => !r.passed)
      .forEach((r, i) => {
        console.log(`    ${i + 1}. ${r.description}`);
        if (r.expected) console.log(`       期望: ${r.expected}`);
        if (r.actual) console.log(`       实际: ${r.actual}`);
      });
  }

  console.log("\n" + "═".repeat(60));
  if (failCount === 0) {
    console.log("  ✅ 所有检查项通过，系统可以交付验收");
  } else {
    console.log("  ⚠️  部分检查项未通过，请修复后重新自检");
  }
  console.log("═".repeat(60) + "\n");

  return failCount === 0;
}

runSelfCheck().catch((err) => {
  console.error("\n自检执行失败:", err.message);
  process.exit(1);
});
