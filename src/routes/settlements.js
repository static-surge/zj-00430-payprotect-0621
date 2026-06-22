const express = require("express");
const router = express.Router();
const db = require("../db");
const dayjs = require("dayjs");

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

function calculateBenefit(
  drug,
  totalAmount,
  yearUsedAmount,
  yearUsedCount,
  yearUsedDeductible,
  patientChronicLimit,
  patientChronicUsed,
) {
  const result = {
    total_amount: totalAmount,
    deductible_amount: 0,
    deductible_used_before: yearUsedDeductible || 0,
    deductible_remaining: 0,
    payment_base: 0,
    insurance_pay: 0,
    self_pay: 0,
    payment_ratio: drug.payment_ratio || 0,
    occupy_chronic_amount: 0,
    exceed_limit: false,
    exceed_limit_amount: 0,
    warnings: [],
  };

  if (drug.deductible && drug.deductible > 0) {
    const usedDed = yearUsedDeductible || 0;
    const remainingDed = Math.max(0, drug.deductible - usedDed);
    result.deductible_remaining = remainingDed;
    if (remainingDed > 0) {
      result.deductible_amount = Math.min(remainingDed, totalAmount);
    }
  }

  result.payment_base = Math.max(0, totalAmount - result.deductible_amount);

  let remainingLimit = Infinity;
  if (drug.max_amount_per_year && drug.max_amount_per_year > 0) {
    remainingLimit = Math.max(0, drug.max_amount_per_year - yearUsedAmount);
  }

  if (result.payment_base > remainingLimit) {
    result.exceed_limit = true;
    result.exceed_limit_amount = result.payment_base - remainingLimit;
    result.warnings.push(
      "超出年度限额 " + result.exceed_limit_amount.toFixed(2) + " 元",
    );
    result.payment_base = remainingLimit;
  }

  if (drug.max_times_per_year && drug.max_times_per_year > 0) {
    if (yearUsedCount >= drug.max_times_per_year) {
      result.warnings.push("已达年度最高结算次数");
      result.insurance_pay = 0;
      result.self_pay = totalAmount;
      result.payment_base = 0;
      return result;
    }
  }

  result.insurance_pay = parseFloat(
    (result.payment_base * result.payment_ratio).toFixed(2),
  );
  result.self_pay = parseFloat((totalAmount - result.insurance_pay).toFixed(2));

  if (drug.occupy_chronic_limit && drug.occupy_chronic_limit === 1) {
    const ratio = drug.chronic_limit_ratio || 1.0;
    result.occupy_chronic_amount = parseFloat(
      (result.insurance_pay * ratio).toFixed(2),
    );

    const chronicRemaining = patientChronicLimit - patientChronicUsed;
    if (
      result.occupy_chronic_amount > chronicRemaining &&
      chronicRemaining > 0
    ) {
      result.warnings.push("本次占用将超出普通慢性病限额");
    }
  }

  return result;
}

function validateSettlement(applicationId, institutionId, settleDate) {
  const errors = [];
  const warnings = [];

  const application = db
    .prepare(
      `
    SELECT a.*, p.name as patient_name, p.id_card, p.insurance_status,
           p.chronic_limit_total, p.chronic_limit_used,
           d.*
    FROM separate_payment_applications a
    JOIN patients p ON a.patient_id = p.id
    JOIN drugs d ON a.drug_id = d.id
    WHERE a.id = ?
  `,
    )
    .get(applicationId);

  if (!application) {
    errors.push("申请记录不存在");
    return { valid: false, errors, warnings, application: null };
  }

  if (application.status !== "approved") {
    errors.push("申请状态不是已通过，当前状态：" + application.status);
  }

  const settleDt = settleDate || dayjs().format("YYYY-MM-DD");

  if (
    application.effective_start_date &&
    settleDt < application.effective_start_date
  ) {
    errors.push(
      "结算日期早于待遇生效日期：" + application.effective_start_date,
    );
  }

  if (
    application.effective_end_date &&
    settleDt > application.effective_end_date
  ) {
    errors.push("结算日期晚于待遇截止日期：" + application.effective_end_date);
  }

  if (application.insurance_status !== "insured") {
    warnings.push("患者参保状态：" + application.insurance_status);
  }

  if (!application.is_active) {
    warnings.push(
      "药品已暂停，暂停原因：" + (application.suspension_reason || "未知"),
    );
  }

  if (application.start_date && settleDt < application.start_date) {
    errors.push("药品单独支付尚未生效：" + application.start_date);
  }

  if (application.end_date && settleDt > application.end_date) {
    errors.push("药品单独支付已过期：" + application.end_date);
  }

  if (institutionId) {
    const drugInst = db
      .prepare(
        "SELECT * FROM drug_institutions WHERE drug_id = ? AND institution_id = ?",
      )
      .get(application.drug_id, institutionId);

    if (!drugInst) {
      warnings.push("结算机构不在该药品定点机构范围内");
    }
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    application,
  };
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

    if (benefit.occupy_chronic_amount > 0) {
      db.prepare(
        `
        UPDATE patients SET 
          chronic_limit_used = chronic_limit_used + ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(benefit.occupy_chronic_amount, app.patient_id);
    }

    const existingSummary = db
      .prepare(
        "SELECT id FROM annual_benefit_summary WHERE patient_id = ? AND drug_id = ? AND year = ?",
      )
      .get(app.patient_id, app.drug_id, year);

    if (existingSummary) {
      db.prepare(
        `
        UPDATE annual_benefit_summary SET
          total_amount = total_amount + ?,
          insurance_pay = insurance_pay + ?,
          self_pay = self_pay + ?,
          deductible_used = deductible_used + ?,
          settle_count = settle_count + 1,
          chronic_occupied_amount = chronic_occupied_amount + ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(
        benefit.total_amount,
        benefit.insurance_pay,
        benefit.self_pay,
        benefit.deductible_amount,
        benefit.occupy_chronic_amount,
        existingSummary.id,
      );
    } else {
      db.prepare(
        `
        INSERT INTO annual_benefit_summary (
          patient_id, drug_id, year, total_amount, insurance_pay,
          self_pay, deductible_used, settle_count, chronic_occupied_amount
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      `,
      ).run(
        app.patient_id,
        app.drug_id,
        year,
        benefit.total_amount,
        benefit.insurance_pay,
        benefit.self_pay,
        benefit.deductible_amount,
        benefit.occupy_chronic_amount,
      );
    }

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

  const original = db
    .prepare(
      "SELECT * FROM separate_payment_settlements WHERE id = ? AND is_settled = 1",
    )
    .get(req.params.id);

  if (!original) {
    return res.json({
      code: 404,
      message: "结算记录不存在或已冲销",
      data: null,
    });
  }

  if (original.settle_type !== "normal") {
    return res.json({
      code: 400,
      message: "只有正常结算记录才能冲销",
      data: null,
    });
  }

  const transaction = db.transaction(() => {
    const settleNo = generateSettleNo();
    const refundDt = refund_date || dayjs().format("YYYY-MM-DD");
    const year = dayjs(refundDt).year();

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
      refundDt,
      original.drug_spec,
      -original.quantity,
      original.unit_price,
      -original.total_amount,
      -original.deductible_amount,
      -original.payment_base,
      -original.insurance_pay,
      -original.self_pay,
      original.payment_ratio,
      -original.occupy_chronic_amount,
      original.id,
      "冲销：" + (reason || "政策调整") + "；原结算号：" + original.settle_no,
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
      -original.total_amount,
      -original.insurance_pay,
      -original.self_pay,
      refundDt,
    );

    if (original.occupy_chronic_amount > 0) {
      db.prepare(
        `
        UPDATE patients SET 
          chronic_limit_used = MAX(0, chronic_limit_used - ?),
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(original.occupy_chronic_amount, original.patient_id);
    }

    const summary = db
      .prepare(
        "SELECT id FROM annual_benefit_summary WHERE patient_id = ? AND drug_id = ? AND year = ?",
      )
      .get(
        original.patient_id,
        original.drug_id,
        dayjs(original.settle_date).year(),
      );

    if (summary) {
      db.prepare(
        `
        UPDATE annual_benefit_summary SET
          total_amount = total_amount - ?,
          insurance_pay = insurance_pay - ?,
          self_pay = self_pay - ?,
          deductible_used = MAX(0, deductible_used - ?),
          settle_count = settle_count - 1,
          chronic_occupied_amount = chronic_occupied_amount - ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(
        original.total_amount,
        original.insurance_pay,
        original.self_pay,
        original.deductible_amount,
        original.occupy_chronic_amount,
        summary.id,
      );
    }

    return { settle_no: settleNo };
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
