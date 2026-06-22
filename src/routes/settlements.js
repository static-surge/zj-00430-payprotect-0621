const express = require("express");
const router = express.Router();
const db = require("../db");
const dayjs = require("dayjs");
const {
  settlementRules,
  limitRules,
  reversalRules,
  RULE_VERSION,
} = require("../rules");

function generateSettleNo() {
  const now = dayjs();
  const prefix = "SET" + now.format("YYYYMMDD");
  const count = db
    .prepare(
      "SELECT COUNT(*) as cnt FROM separate_payment_settlements WHERE settle_no LIKE ?",
    )
    .get(prefix + "%").cnt;
  return prefix + String(count + 1).padStart(4, "0");
}

function generateRecordNo() {
  const now = dayjs();
  const prefix = "REIM" + now.format("YYYYMMDD");
  const count = db
    .prepare(
      "SELECT COUNT(*) as cnt FROM reimbursement_records WHERE record_no LIKE ?",
    )
    .get(prefix + "%").cnt;
  return prefix + String(count + 1).padStart(4, "0");
}

function validateSettlement(applicationId, institutionId, settleDate) {
  const result = settlementRules.validateSettlement(
    applicationId,
    institutionId,
    settleDate,
  );
  return {
    valid: result.valid,
    errors: result.errors,
    warnings: result.warnings,
    application: result.application,
    rule_version: RULE_VERSION,
  };
}

function calculateBenefit(
  drug,
  totalAmount,
  yearUsedAmount,
  yearUsedCount,
  yearUsedDeductible,
  patientChronicLimit,
  patientChronicUsed,
) {
  const { benefitRules } = require("../rules");
  return benefitRules.calculate(
    drug,
    totalAmount,
    {
      total_amount: yearUsedAmount,
      cnt: yearUsedCount,
      deductible_used: yearUsedDeductible,
    },
    {
      total: patientChronicLimit,
      used: patientChronicUsed,
    },
  );
}

router.get("/calculate", (req, res) => {
  const { application_id, quantity, unit_price, institution_id, settle_date } =
    req.query;

  if (!application_id || !quantity || !unit_price) {
    return res.json({ code: 400, message: "缺少必要参数", data: null });
  }

  const validation = validateSettlement(
    application_id,
    institution_id,
    settle_date,
  );

  if (validation.errors.length > 0) {
    return res.json({
      code: 400,
      message: "结算校验不通过",
      data: {
        errors: validation.errors,
        warnings: validation.warnings,
      },
    });
  }

  const app = validation.application;
  const totalAmount = parseFloat((quantity * unit_price).toFixed(2));

  const year = dayjs(settle_date || dayjs()).year();
  const yearStart = dayjs(settle_date || dayjs())
    .startOf("year")
    .format("YYYY-MM-DD");
  const yearEnd = dayjs(settle_date || dayjs())
    .endOf("year")
    .format("YYYY-MM-DD");

  const yearStats = db
    .prepare(
      `
    SELECT COUNT(*) as cnt, COALESCE(SUM(total_amount), 0) as total_amount,
           COALESCE(SUM(insurance_pay), 0) as insurance_pay,
           COALESCE(SUM(occupy_chronic_amount), 0) as occupy_chronic_amount,
           COALESCE(SUM(deductible_amount), 0) as deductible_used
    FROM separate_payment_settlements
    WHERE application_id = ? 
    AND settle_date BETWEEN ? AND ?
    AND is_settled = 1 AND settle_type = 'normal'
  `,
    )
    .get(application_id, yearStart, yearEnd);

  const benefit = calculateBenefit(
    app,
    totalAmount,
    yearStats.total_amount,
    yearStats.cnt,
    yearStats.deductible_used,
    app.chronic_limit_total || 0,
    app.chronic_limit_used || 0,
  );

  res.json({
    code: 0,
    message: "测算成功",
    data: {
      ...benefit,
      warnings: [...validation.warnings, ...benefit.warnings],
      year_used: {
        amount: yearStats.total_amount,
        count: yearStats.cnt,
        insurance_pay: yearStats.insurance_pay,
        chronic_occupied: yearStats.occupy_chronic_amount,
        deductible_used: yearStats.deductible_used,
        deductible_total: app.deductible || 0,
        deductible_remaining_before: Math.max(
          0,
          (app.deductible || 0) - (yearStats.deductible_used || 0),
        ),
      },
      year_limit: {
        max_amount: app.max_amount_per_year,
        max_times: app.max_times_per_year,
        remaining_amount: Math.max(
          0,
          (app.max_amount_per_year || Infinity) -
            yearStats.total_amount -
            totalAmount,
        ),
        remaining_times: Math.max(
          0,
          (app.max_times_per_year || Infinity) - yearStats.cnt - 1,
        ),
      },
      drug_info: {
        drug_name: app.drug_name,
        payment_ratio: app.payment_ratio,
        deductible: app.deductible,
        occupy_chronic_limit: app.occupy_chronic_limit,
        chronic_limit_ratio: app.chronic_limit_ratio,
      },
    },
  });
});

router.post("/", (req, res) => {
  const {
    application_id,
    institution_id,
    prescription_id,
    settle_date,
    drug_spec,
    quantity,
    unit_price,
    remark,
  } = req.body;

  if (!application_id || !quantity || !unit_price) {
    return res.json({ code: 400, message: "缺少必要参数", data: null });
  }

  const transaction = db.transaction(() => {
    const validation = validateSettlement(
      application_id,
      institution_id,
      settle_date,
    );

    if (validation.errors.length > 0) {
      throw new Error(validation.errors.join("；"));
    }

    const app = validation.application;
    const totalAmount = parseFloat((quantity * unit_price).toFixed(2));
    const settleDt = settle_date || dayjs().format("YYYY-MM-DD");
    const year = dayjs(settleDt).year();

    const yearStart = dayjs(settleDt).startOf("year").format("YYYY-MM-DD");
    const yearEnd = dayjs(settleDt).endOf("year").format("YYYY-MM-DD");

    const yearStats = db
      .prepare(
        `
      SELECT COUNT(*) as cnt, COALESCE(SUM(total_amount), 0) as total_amount,
             COALESCE(SUM(insurance_pay), 0) as insurance_pay,
             COALESCE(SUM(occupy_chronic_amount), 0) as occupy_chronic_amount,
             COALESCE(SUM(deductible_amount), 0) as deductible_used
      FROM separate_payment_settlements
      WHERE application_id = ? 
      AND settle_date BETWEEN ? AND ?
      AND is_settled = 1 AND settle_type = 'normal'
    `,
      )
      .get(application_id, yearStart, yearEnd);

    const benefit = calculateBenefit(
      app,
      totalAmount,
      yearStats.total_amount,
      yearStats.cnt,
      yearStats.deductible_used,
      app.chronic_limit_total || 0,
      app.chronic_limit_used || 0,
    );

    const settleNo = generateSettleNo();

    const result = db
      .prepare(
        `
      INSERT INTO separate_payment_settlements (
        settle_no, application_id, patient_id, drug_id, institution_id,
        prescription_id, settle_date, drug_spec, quantity, unit_price,
        total_amount, deductible_amount, payment_base, insurance_pay,
        self_pay, payment_ratio, occupy_chronic_amount, is_settled,
        settle_type, remark
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'normal', ?)
    `,
      )
      .run(
        settleNo,
        application_id,
        app.patient_id,
        app.drug_id,
        institution_id,
        prescription_id,
        settleDt,
        drug_spec,
        quantity,
        unit_price,
        benefit.total_amount,
        benefit.deductible_amount,
        benefit.payment_base,
        benefit.insurance_pay,
        benefit.self_pay,
        benefit.payment_ratio,
        benefit.occupy_chronic_amount,
        remark,
      );

    const recordNo = generateRecordNo();
    db.prepare(
      `
      INSERT INTO reimbursement_records (
        record_no, patient_id, drug_id, institution_id,
        total_amount, insurance_pay, self_pay, payment_type, settle_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'separate', ?)
    `,
    ).run(
      recordNo,
      app.patient_id,
      app.drug_id,
      institution_id,
      benefit.total_amount,
      benefit.insurance_pay,
      benefit.self_pay,
      settleDt,
    );

    limitRules.updateChronicLimit(
      app.patient_id,
      benefit.occupy_chronic_amount,
      false,
    );

    limitRules.updateAnnualSummary(
      app.patient_id,
      app.drug_id,
      year,
      benefit,
      false,
    );

    if (prescription_id) {
      db.prepare(
        "UPDATE prescriptions SET status = 'used', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
      ).run(prescription_id);
    }

    return {
      settle_id: result.lastInsertRowid,
      settle_no: settleNo,
      ...benefit,
      warnings: [...validation.warnings, ...benefit.warnings],
    };
  });

  try {
    const result = transaction();
    res.json({ code: 0, message: "结算成功", data: result });
  } catch (err) {
    res.json({ code: 500, message: "结算失败：" + err.message, data: null });
  }
});

router.get("/", (req, res) => {
  const {
    page = 1,
    pageSize = 10,
    application_id,
    patient_id,
    drug_id,
    institution_id,
    start_date,
    end_date,
    keyword,
  } = req.query;

  const offset = (page - 1) * pageSize;

  let whereClause = "WHERE 1=1";
  const params = [];

  if (application_id) {
    whereClause += " AND s.application_id = ?";
    params.push(application_id);
  }

  if (patient_id) {
    whereClause += " AND s.patient_id = ?";
    params.push(patient_id);
  }

  if (drug_id) {
    whereClause += " AND s.drug_id = ?";
    params.push(drug_id);
  }

  if (institution_id) {
    whereClause += " AND s.institution_id = ?";
    params.push(institution_id);
  }

  if (start_date) {
    whereClause += " AND s.settle_date >= ?";
    params.push(start_date);
  }

  if (end_date) {
    whereClause += " AND s.settle_date <= ?";
    params.push(end_date);
  }

  if (keyword) {
    whereClause +=
      " AND (p.name LIKE ? OR p.id_card LIKE ? OR d.drug_name LIKE ? OR s.settle_no LIKE ?)";
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }

  const total = db
    .prepare(
      `
    SELECT COUNT(*) as count FROM separate_payment_settlements s
    LEFT JOIN patients p ON s.patient_id = p.id
    LEFT JOIN drugs d ON s.drug_id = d.id
    ${whereClause}
  `,
    )
    .get(...params).count;

  const settlements = db
    .prepare(
      `
    SELECT s.*, p.name as patient_name, p.id_card,
           d.drug_name, d.drug_code,
           i.name as institution_name, i.code as institution_code,
           a.apply_no
    FROM separate_payment_settlements s
    LEFT JOIN patients p ON s.patient_id = p.id
    LEFT JOIN drugs d ON s.drug_id = d.id
    LEFT JOIN institutions i ON s.institution_id = i.id
    LEFT JOIN separate_payment_applications a ON s.application_id = a.id
    ${whereClause}
    ORDER BY s.settle_date DESC, s.created_at DESC
    LIMIT ? OFFSET ?
  `,
    )
    .all(...params, parseInt(pageSize), parseInt(offset));

  res.json({
    code: 0,
    message: "success",
    data: {
      list: settlements,
      total,
      page: parseInt(page),
      pageSize: parseInt(pageSize),
    },
  });
});

router.get("/:id", (req, res) => {
  const settlement = db
    .prepare(
      `
    SELECT s.*, p.name as patient_name, p.id_card, p.gender, p.birth_date,
           p.insurance_type, p.insurance_status,
           d.drug_name, d.drug_code, d.spec, d.manufacturer,
           i.name as institution_name, i.type as institution_type,
           a.apply_no, a.status as application_status,
           a.effective_start_date, a.effective_end_date
    FROM separate_payment_settlements s
    LEFT JOIN patients p ON s.patient_id = p.id
    LEFT JOIN drugs d ON s.drug_id = d.id
    LEFT JOIN institutions i ON s.institution_id = i.id
    LEFT JOIN separate_payment_applications a ON s.application_id = a.id
    WHERE s.id = ?
  `,
    )
    .get(req.params.id);

  if (!settlement) {
    return res.json({ code: 404, message: "结算记录不存在", data: null });
  }

  res.json({ code: 0, message: "success", data: settlement });
});

router.post("/:id/refund", (req, res) => {
  const { refund_date, reason } = req.body;

  const validation = reversalRules.validateOriginalSettlement(req.params.id);

  if (!validation.valid) {
    return res.json({
      code: validation.original ? 400 : 404,
      message: validation.errors.join("；"),
      data: null,
    });
  }

  const original = validation.original;

  const transaction = db.transaction(() => {
    const settleNo = generateSettleNo();
    const refundDt = refund_date || dayjs().format("YYYY-MM-DD");
    const year = dayjs(original.settle_date).year();

    const reversalData = reversalRules.createReversalData(
      original,
      refundDt,
      reason,
    );

    db.prepare(
      `
      INSERT INTO separate_payment_settlements (
        settle_no, application_id, patient_id, drug_id, institution_id,
        prescription_id, settle_date, drug_spec, quantity, unit_price,
        total_amount, deductible_amount, payment_base, insurance_pay,
        self_pay, payment_ratio, occupy_chronic_amount, is_settled,
        settle_type, original_settle_id, remark
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'refund', ?, ?)
    `,
    ).run(
      settleNo,
      original.application_id,
      original.patient_id,
      original.drug_id,
      original.institution_id,
      original.prescription_id,
      reversalData.settle_date,
      original.drug_spec,
      reversalData.quantity,
      original.unit_price,
      reversalData.total_amount,
      reversalData.deductible_amount,
      reversalData.payment_base,
      reversalData.insurance_pay,
      reversalData.self_pay,
      original.payment_ratio,
      reversalData.occupy_chronic_amount,
      original.id,
      reversalData.remark,
    );

    const recordNo = generateRecordNo();
    db.prepare(
      `
      INSERT INTO reimbursement_records (
        record_no, patient_id, drug_id, institution_id,
        total_amount, insurance_pay, self_pay, payment_type, settle_date
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'separate', ?)
    `,
    ).run(
      recordNo,
      original.patient_id,
      original.drug_id,
      original.institution_id,
      reversalData.total_amount,
      reversalData.insurance_pay,
      reversalData.self_pay,
      reversalData.settle_date,
    );

    limitRules.updateChronicLimit(
      original.patient_id,
      original.occupy_chronic_amount,
      true,
    );

    limitRules.updateAnnualSummary(
      original.patient_id,
      original.drug_id,
      year,
      original,
      true,
    );

    return { settle_no: settleNo, rule_version: RULE_VERSION };
  });

  try {
    const result = transaction();
    res.json({
      code: 0,
      message:
        "冲销成功。原结算记录保留，新增一条负数冲销记录，不影响其他已结算数据。",
      data: result,
    });
  } catch (err) {
    res.json({ code: 500, message: "冲销失败：" + err.message, data: null });
  }
});

module.exports = router;
