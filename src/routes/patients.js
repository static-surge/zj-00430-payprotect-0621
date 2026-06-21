const express = require("express");
const router = express.Router();
const db = require("../db");

router.get("/", (req, res) => {
  const { page = 1, pageSize = 10, keyword, insurance_status } = req.query;
  const offset = (page - 1) * pageSize;

  let whereClause = "WHERE 1=1";
  const params = [];

  if (keyword) {
    whereClause += " AND (name LIKE ? OR id_card LIKE ? OR phone LIKE ?)";
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }

  if (insurance_status) {
    whereClause += " AND insurance_status = ?";
    params.push(insurance_status);
  }

  const total = db
    .prepare(`SELECT COUNT(*) as count FROM patients ${whereClause}`)
    .get(...params).count;

  const patients = db
    .prepare(
      `
    SELECT * FROM patients ${whereClause}
    ORDER BY created_at DESC LIMIT ? OFFSET ?
  `,
    )
    .all(...params, parseInt(pageSize), parseInt(offset));

  res.json({
    code: 0,
    message: "success",
    data: {
      list: patients,
      total,
      page: parseInt(page),
      pageSize: parseInt(pageSize),
    },
  });
});

router.get("/:id", (req, res) => {
  const patient = db
    .prepare("SELECT * FROM patients WHERE id = ?")
    .get(req.params.id);

  if (!patient) {
    return res.json({ code: 404, message: "患者不存在", data: null });
  }

  const diagnoses = db
    .prepare(
      "SELECT * FROM patient_diagnoses WHERE patient_id = ? ORDER BY diagnosis_date DESC",
    )
    .all(req.params.id);
  const prescriptions = db
    .prepare(
      `
    SELECT p.*, d.drug_name, i.name as institution_name
    FROM prescriptions p
    LEFT JOIN drugs d ON p.drug_id = d.id
    LEFT JOIN institutions i ON p.institution_id = i.id
    WHERE p.patient_id = ?
    ORDER BY p.prescription_date DESC
  `,
    )
    .all(req.params.id);

  const reimbursementRecords = db
    .prepare(
      `
    SELECT r.*, d.drug_name, i.name as institution_name
    FROM reimbursement_records r
    LEFT JOIN drugs d ON r.drug_id = d.id
    LEFT JOIN institutions i ON r.institution_id = i.id
    WHERE r.patient_id = ?
    ORDER BY r.settle_date DESC
    LIMIT 20
  `,
    )
    .all(req.params.id);

  const separateApplications = db
    .prepare(
      `
    SELECT a.*, d.drug_name
    FROM separate_payment_applications a
    LEFT JOIN drugs d ON a.drug_id = d.id
    WHERE a.patient_id = ?
    ORDER BY a.apply_date DESC
  `,
    )
    .all(req.params.id);

  res.json({
    code: 0,
    message: "success",
    data: {
      ...patient,
      diagnoses,
      prescriptions,
      reimbursement_records: reimbursementRecords,
      separate_applications: separateApplications,
    },
  });
});

router.post("/", (req, res) => {
  const {
    id_card,
    name,
    gender,
    birth_date,
    phone,
    insurance_type,
    insurance_status,
    insurance_area,
    chronic_diseases,
    chronic_limit_total,
    chronic_limit_used,
  } = req.body;

  try {
    const result = db
      .prepare(
        `
      INSERT INTO patients (id_card, name, gender, birth_date, phone,
        insurance_type, insurance_status, insurance_area,
        chronic_diseases, chronic_limit_total, chronic_limit_used)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        id_card,
        name,
        gender,
        birth_date,
        phone,
        insurance_type,
        insurance_status || "insured",
        insurance_area,
        chronic_diseases,
        chronic_limit_total || 0,
        chronic_limit_used || 0,
      );

    res.json({
      code: 0,
      message: "创建成功",
      data: { id: result.lastInsertRowid },
    });
  } catch (err) {
    res.json({ code: 500, message: "创建失败：" + err.message, data: null });
  }
});

router.put("/:id", (req, res) => {
  const {
    name,
    gender,
    birth_date,
    phone,
    insurance_type,
    insurance_status,
    insurance_area,
    chronic_diseases,
    chronic_limit_total,
  } = req.body;

  const result = db
    .prepare(
      `
    UPDATE patients SET 
      name = ?, gender = ?, birth_date = ?, phone = ?,
      insurance_type = ?, insurance_status = ?, insurance_area = ?,
      chronic_diseases = ?, chronic_limit_total = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `,
    )
    .run(
      name,
      gender,
      birth_date,
      phone,
      insurance_type,
      insurance_status,
      insurance_area,
      chronic_diseases,
      chronic_limit_total,
      req.params.id,
    );

  if (result.changes === 0) {
    return res.json({ code: 404, message: "患者不存在", data: null });
  }

  res.json({ code: 0, message: "更新成功", data: null });
});

router.get("/:id/diagnoses", (req, res) => {
  const diagnoses = db
    .prepare(
      "SELECT * FROM patient_diagnoses WHERE patient_id = ? ORDER BY diagnosis_date DESC",
    )
    .all(req.params.id);
  res.json({ code: 0, message: "success", data: diagnoses });
});

router.post("/:id/diagnoses", (req, res) => {
  const {
    disease_code,
    disease_name,
    icd_code,
    diagnosis_date,
    diagnosis_hospital,
    diagnosis_doctor,
  } = req.body;

  const result = db
    .prepare(
      `
    INSERT INTO patient_diagnoses (patient_id, disease_code, disease_name, icd_code, diagnosis_date, diagnosis_hospital, diagnosis_doctor)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `,
    )
    .run(
      req.params.id,
      disease_code,
      disease_name,
      icd_code,
      diagnosis_date,
      diagnosis_hospital,
      diagnosis_doctor,
    );

  res.json({
    code: 0,
    message: "添加成功",
    data: { id: result.lastInsertRowid },
  });
});

router.get("/:id/prescriptions", (req, res) => {
  const prescriptions = db
    .prepare(
      `
    SELECT p.*, d.drug_name, d.spec, i.name as institution_name
    FROM prescriptions p
    LEFT JOIN drugs d ON p.drug_id = d.id
    LEFT JOIN institutions i ON p.institution_id = i.id
    WHERE p.patient_id = ?
    ORDER BY p.prescription_date DESC
  `,
    )
    .all(req.params.id);

  res.json({ code: 0, message: "success", data: prescriptions });
});

router.get("/:id/insurance-status", (req, res) => {
  const patient = db
    .prepare(
      "SELECT insurance_status, insurance_type, insurance_area FROM patients WHERE id = ?",
    )
    .get(req.params.id);

  if (!patient) {
    return res.json({ code: 404, message: "患者不存在", data: null });
  }

  const isInsured = patient.insurance_status === "insured";

  res.json({
    code: 0,
    message: "success",
    data: {
      ...patient,
      is_insured: isInsured,
      can_apply: isInsured,
    },
  });
});

router.get("/:id/reimbursement-history", (req, res) => {
  const { drug_id, start_date, end_date } = req.query;

  let whereClause = "WHERE patient_id = ?";
  const params = [req.params.id];

  if (drug_id) {
    whereClause += " AND drug_id = ?";
    params.push(drug_id);
  }

  if (start_date) {
    whereClause += " AND settle_date >= ?";
    params.push(start_date);
  }

  if (end_date) {
    whereClause += " AND settle_date <= ?";
    params.push(end_date);
  }

  const records = db
    .prepare(
      `
    SELECT * FROM reimbursement_records ${whereClause}
    ORDER BY settle_date DESC
  `,
    )
    .all(...params);

  const total_amount = records.reduce((sum, r) => sum + r.total_amount, 0);
  const insurance_pay = records.reduce((sum, r) => sum + r.insurance_pay, 0);
  const self_pay = records.reduce((sum, r) => sum + r.self_pay, 0);

  res.json({
    code: 0,
    message: "success",
    data: {
      records,
      summary: {
        total_amount,
        insurance_pay,
        self_pay,
        count: records.length,
      },
    },
  });
});

module.exports = router;
