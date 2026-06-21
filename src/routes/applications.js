const express = require("express");
const router = express.Router();
const db = require("../db");
const dayjs = require("dayjs");

function generateApplyNo() {
  const now = dayjs();
  const prefix = "APP" + now.format("YYYYMMDD");
  const count = db
    .prepare(
      "SELECT COUNT(*) as cnt FROM separate_payment_applications WHERE apply_no LIKE ?",
    )
    .get(prefix + "%").cnt;
  return prefix + String(count + 1).padStart(4, "0");
}

function validateApplication(patientId, drugId, diagnosisId, prescriptionId) {
  const errors = [];
  const warnings = [];

  const patient = db
    .prepare("SELECT * FROM patients WHERE id = ?")
    .get(patientId);
  if (!patient) {
    errors.push("患者不存在");
    return { valid: false, errors, warnings, patient: null, drug: null };
  }

  if (patient.insurance_status !== "insured") {
    errors.push("患者参保状态异常：" + patient.insurance_status);
  }

  const drug = db.prepare("SELECT * FROM drugs WHERE id = ?").get(drugId);
  if (!drug) {
    errors.push("药品不存在");
    return { valid: false, errors, warnings, patient, drug: null };
  }

  const today = dayjs().format("YYYY-MM-DD");
  if (!drug.is_active) {
    errors.push("药品已暂停使用，原因：" + (drug.suspension_reason || "未知"));
  }
  if (drug.start_date && drug.start_date > today) {
    errors.push("药品单独支付尚未生效，生效日期：" + drug.start_date);
  }
  if (drug.end_date && drug.end_date < today) {
    errors.push("药品单独支付已过期，截止日期：" + drug.end_date);
  }

  if (diagnosisId) {
    const diagnosis = db
      .prepare(
        "SELECT * FROM patient_diagnoses WHERE id = ? AND patient_id = ?",
      )
      .get(diagnosisId, patientId);
    if (!diagnosis) {
      errors.push("诊断记录不存在");
    } else {
      const indications = db
        .prepare(
          "SELECT * FROM drug_indications WHERE drug_id = ? AND disease_code = ?",
        )
        .get(drugId, diagnosis.disease_code);
      if (!indications) {
        errors.push("诊断病种不在该药品适用范围内");
      }
      if (!diagnosis.is_confirmed) {
        warnings.push("诊断尚未经过确诊");
      }
    }
  } else {
    errors.push("缺少诊断信息");
  }

  if (prescriptionId) {
    const prescription = db
      .prepare("SELECT * FROM prescriptions WHERE id = ? AND patient_id = ?")
      .get(prescriptionId, patientId);
    if (!prescription) {
      errors.push("处方不存在");
    } else {
      if (prescription.drug_id !== parseInt(drugId)) {
        errors.push("处方药品与申请药品不一致");
      }
      if (prescription.status !== "valid") {
        errors.push("处方状态异常：" + prescription.status);
      }
      if (prescription.expire_date && prescription.expire_date < today) {
        errors.push("处方已过期");
      }

      if (prescription.institution_id) {
        const drugInstitution = db
          .prepare(
            "SELECT * FROM drug_institutions WHERE drug_id = ? AND institution_id = ?",
          )
          .get(drugId, prescription.institution_id);
        if (!drugInstitution) {
          warnings.push("处方开具机构不在该药品定点机构范围内");
        }
      }
    }
  }

  const existingApproved = db
    .prepare(
      `
    SELECT * FROM separate_payment_applications 
    WHERE patient_id = ? AND drug_id = ? AND status = 'approved'
    AND (effective_end_date IS NULL OR effective_end_date >= ?)
  `,
    )
    .all(patientId, drugId, today);

  if (existingApproved.length > 0) {
    warnings.push("该患者已有有效的单独支付资格");
  }

  const yearStart = dayjs().startOf("year").format("YYYY-MM-DD");
  const yearEnd = dayjs().endOf("year").format("YYYY-MM-DD");

  const yearSettlements = db
    .prepare(
      `
    SELECT COUNT(*) as cnt, SUM(total_amount) as total_amount, SUM(insurance_pay) as insurance_pay
    FROM separate_payment_settlements s
    JOIN separate_payment_applications a ON s.application_id = a.id
    WHERE a.patient_id = ? AND a.drug_id = ? 
    AND s.settle_date BETWEEN ? AND ?
    AND s.is_settled = 1 AND s.settle_type = 'normal'
  `,
    )
    .get(patientId, drugId, yearStart, yearEnd);

  if (
    drug.max_amount_per_year &&
    yearSettlements.total_amount >= drug.max_amount_per_year
  ) {
    warnings.push("本年度该药品费用已达年度限额");
  }

  const historyRecords = db
    .prepare(
      `
    SELECT COUNT(*) as cnt FROM reimbursement_records 
    WHERE patient_id = ? AND drug_id = ? AND payment_type != 'separate'
  `,
    )
    .get(patientId, drugId);

  if (historyRecords.cnt > 0) {
    warnings.push("患者既往有该药品的普通报销记录，请核对是否需调整");
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    patient,
    drug,
  };
}

router.get("/validate", (req, res) => {
  const { patient_id, drug_id, diagnosis_id, prescription_id } = req.query;

  const result = validateApplication(
    patient_id,
    drug_id,
    diagnosis_id,
    prescription_id,
  );

  res.json({
    code: 0,
    message: result.valid ? "校验通过" : "校验不通过",
    data: {
      valid: result.valid,
      errors: result.errors,
      warnings: result.warnings,
      can_apply: result.errors.length === 0,
    },
  });
});

router.get("/", (req, res) => {
  const {
    page = 1,
    pageSize = 10,
    status,
    patient_id,
    drug_id,
    start_date,
    end_date,
    keyword,
  } = req.query;

  const offset = (page - 1) * pageSize;

  let whereClause = "WHERE 1=1";
  const params = [];

  if (status) {
    whereClause += " AND a.status = ?";
    params.push(status);
  }

  if (patient_id) {
    whereClause += " AND a.patient_id = ?";
    params.push(patient_id);
  }

  if (drug_id) {
    whereClause += " AND a.drug_id = ?";
    params.push(drug_id);
  }

  if (start_date) {
    whereClause += " AND a.apply_date >= ?";
    params.push(start_date);
  }

  if (end_date) {
    whereClause += " AND a.apply_date <= ?";
    params.push(end_date);
  }

  if (keyword) {
    whereClause +=
      " AND (p.name LIKE ? OR p.id_card LIKE ? OR d.drug_name LIKE ? OR a.apply_no LIKE ?)";
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }

  const total = db
    .prepare(
      `
    SELECT COUNT(*) as count FROM separate_payment_applications a
    LEFT JOIN patients p ON a.patient_id = p.id
    LEFT JOIN drugs d ON a.drug_id = d.id
    ${whereClause}
  `,
    )
    .get(...params).count;

  const applications = db
    .prepare(
      `
    SELECT a.*, p.name as patient_name, p.id_card, p.insurance_type,
           d.drug_name, d.drug_code, d.spec
    FROM separate_payment_applications a
    LEFT JOIN patients p ON a.patient_id = p.id
    LEFT JOIN drugs d ON a.drug_id = d.id
    ${whereClause}
    ORDER BY a.apply_date DESC, a.created_at DESC
    LIMIT ? OFFSET ?
  `,
    )
    .all(...params, parseInt(pageSize), parseInt(offset));

  res.json({
    code: 0,
    message: "success",
    data: {
      list: applications,
      total,
      page: parseInt(page),
      pageSize: parseInt(pageSize),
    },
  });
});

router.get("/:id", (req, res) => {
  const application = db
    .prepare(
      `
    SELECT a.*, p.name as patient_name, p.id_card, p.gender, p.birth_date,
           p.phone, p.insurance_type, p.insurance_status, p.insurance_area,
           p.chronic_limit_total, p.chronic_limit_used,
           d.drug_name, d.drug_code, d.spec, d.manufacturer,
           d.payment_ratio, d.deductible, d.max_amount_per_year,
           d.occupy_chronic_limit, d.chronic_limit_ratio,
           diag.disease_name, diag.disease_code, diag.icd_code, diag.diagnosis_date,
           pres.prescription_no, pres.doctor_name, pres.dosage, pres.quantity
    FROM separate_payment_applications a
    LEFT JOIN patients p ON a.patient_id = p.id
    LEFT JOIN drugs d ON a.drug_id = d.id
    LEFT JOIN patient_diagnoses diag ON a.diagnosis_id = diag.id
    LEFT JOIN prescriptions pres ON a.prescription_id = pres.id
    WHERE a.id = ?
  `,
    )
    .get(req.params.id);

  if (!application) {
    return res.json({ code: 404, message: "申请不存在", data: null });
  }

  const reviewMaterials = db
    .prepare(
      `
    SELECT * FROM drug_review_materials WHERE drug_id = ?
  `,
    )
    .all(application.drug_id);

  const submittedMaterials = application.materials_submitted
    ? application.materials_submitted.split(",")
    : [];
  const materialsWithStatus = reviewMaterials.map((m) => ({
    ...m,
    is_submitted: submittedMaterials.includes(m.material_name),
  }));

  const settlements = db
    .prepare(
      `
    SELECT s.*, i.name as institution_name
    FROM separate_payment_settlements s
    LEFT JOIN institutions i ON s.institution_id = i.id
    WHERE s.application_id = ?
    ORDER BY s.settle_date DESC
  `,
    )
    .all(req.params.id);

  res.json({
    code: 0,
    message: "success",
    data: {
      ...application,
      review_materials: materialsWithStatus,
      settlements,
    },
  });
});

router.post("/", (req, res) => {
  const {
    patient_id,
    drug_id,
    prescription_id,
    diagnosis_id,
    apply_date,
    materials_submitted,
  } = req.body;

  const validation = validateApplication(
    patient_id,
    drug_id,
    diagnosis_id,
    prescription_id,
  );

  if (validation.errors.length > 0) {
    return res.json({
      code: 400,
      message: "申请校验不通过",
      data: {
        errors: validation.errors,
        warnings: validation.warnings,
      },
    });
  }

  const applyNo = generateApplyNo();
  const applyDate = apply_date || dayjs().format("YYYY-MM-DD");
  const materialsStr = Array.isArray(materials_submitted)
    ? materials_submitted.join(",")
    : materials_submitted;

  const result = db
    .prepare(
      `
    INSERT INTO separate_payment_applications (
      apply_no, patient_id, drug_id, prescription_id, diagnosis_id,
      apply_date, status, materials_submitted, is_occupy_chronic_limit
    ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)
  `,
    )
    .run(
      applyNo,
      patient_id,
      drug_id,
      prescription_id,
      diagnosis_id,
      applyDate,
      materialsStr,
      validation.drug?.occupy_chronic_limit || 0,
    );

  res.json({
    code: 0,
    message: "申请提交成功",
    data: {
      id: result.lastInsertRowid,
      apply_no: applyNo,
      warnings: validation.warnings,
    },
  });
});

router.post("/:id/approve", (req, res) => {
  const { reviewer, review_opinion, effective_start_date, effective_end_date } =
    req.body;

  const application = db
    .prepare("SELECT * FROM separate_payment_applications WHERE id = ?")
    .get(req.params.id);

  if (!application) {
    return res.json({ code: 404, message: "申请不存在", data: null });
  }

  if (application.status !== "pending") {
    return res.json({
      code: 400,
      message: "申请状态不是待审核，当前状态：" + application.status,
      data: null,
    });
  }

  const drug = db
    .prepare("SELECT * FROM drugs WHERE id = ?")
    .get(application.drug_id);
  const today = dayjs().format("YYYY-MM-DD");

  if (!drug || !drug.is_active) {
    return res.json({
      code: 400,
      message: "药品已暂停或不存在，无法通过审核",
      data: null,
    });
  }

  const startDate = effective_start_date || today;
  const endDate =
    effective_end_date || dayjs(startDate).add(1, "year").format("YYYY-MM-DD");

  const result = db
    .prepare(
      `
    UPDATE separate_payment_applications SET 
      status = 'approved',
      approve_date = ?,
      reviewer = ?,
      review_opinion = ?,
      effective_start_date = ?,
      effective_end_date = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'pending'
  `,
    )
    .run(today, reviewer, review_opinion, startDate, endDate, req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 400, message: "审核失败", data: null });
  }

  res.json({ code: 0, message: "审核通过", data: null });
});

router.post("/:id/reject", (req, res) => {
  const { reject_reason, reviewer, review_opinion } = req.body;

  if (!reject_reason) {
    return res.json({ code: 400, message: "请填写退回原因", data: null });
  }

  const application = db
    .prepare("SELECT * FROM separate_payment_applications WHERE id = ?")
    .get(req.params.id);

  if (!application) {
    return res.json({ code: 404, message: "申请不存在", data: null });
  }

  if (application.status !== "pending") {
    return res.json({
      code: 400,
      message: "申请状态不是待审核，当前状态：" + application.status,
      data: null,
    });
  }

  const result = db
    .prepare(
      `
    UPDATE separate_payment_applications SET 
      status = 'rejected',
      reject_reason = ?,
      reviewer = ?,
      review_opinion = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'pending'
  `,
    )
    .run(reject_reason, reviewer, review_opinion, req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 400, message: "退回失败", data: null });
  }

  res.json({ code: 0, message: "已退回", data: null });
});

router.post("/:id/revoke", (req, res) => {
  const { reason, revoke_date } = req.body;

  const application = db
    .prepare("SELECT * FROM separate_payment_applications WHERE id = ?")
    .get(req.params.id);

  if (!application) {
    return res.json({ code: 404, message: "申请不存在", data: null });
  }

  if (application.status !== "approved") {
    return res.json({
      code: 400,
      message: "只有已通过的申请才能撤销",
      data: null,
    });
  }

  const today = revoke_date || dayjs().format("YYYY-MM-DD");

  const result = db
    .prepare(
      `
    UPDATE separate_payment_applications SET 
      status = 'revoked',
      effective_end_date = ?,
      review_opinion = COALESCE(review_opinion, '') || '; 撤销原因：' || ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ? AND status = 'approved'
  `,
    )
    .run(today, reason || "政策调整", req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 400, message: "撤销失败", data: null });
  }

  res.json({
    code: 0,
    message:
      "已撤销，自 " + today + " 起不再享受单独支付待遇。已结算记录不受影响。",
    data: null,
  });
});

module.exports = router;
