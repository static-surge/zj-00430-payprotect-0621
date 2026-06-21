const express = require("express");
const router = express.Router();
const db = require("../db");
const dayjs = require("dayjs");

router.get("/", (req, res) => {
  const { page = 1, pageSize = 10, keyword, status } = req.query;
  const offset = (page - 1) * pageSize;

  let whereClause = "WHERE 1=1";
  const params = [];

  if (keyword) {
    whereClause +=
      " AND (drug_name LIKE ? OR drug_code LIKE ? OR generic_name LIKE ?)";
    params.push(`%${keyword}%`, `%${keyword}%`, `%${keyword}%`);
  }

  if (status === "active") {
    whereClause +=
      " AND is_active = 1 AND start_date <= ? AND (end_date IS NULL OR end_date >= ?)";
    const today = dayjs().format("YYYY-MM-DD");
    params.push(today, today);
  } else if (status === "inactive") {
    whereClause += " AND (is_active = 0 OR end_date < ?)";
    params.push(dayjs().format("YYYY-MM-DD"));
  }

  const total = db
    .prepare(`SELECT COUNT(*) as count FROM drugs ${whereClause}`)
    .get(...params).count;

  const drugs = db
    .prepare(
      `
    SELECT * FROM drugs ${whereClause}
    ORDER BY created_at DESC LIMIT ? OFFSET ?
  `,
    )
    .all(...params, parseInt(pageSize), parseInt(offset));

  res.json({
    code: 0,
    message: "success",
    data: {
      list: drugs,
      total,
      page: parseInt(page),
      pageSize: parseInt(pageSize),
    },
  });
});

router.get("/:id", (req, res) => {
  const drug = db
    .prepare("SELECT * FROM drugs WHERE id = ?")
    .get(req.params.id);

  if (!drug) {
    return res.json({ code: 404, message: "药品不存在", data: null });
  }

  const indications = db
    .prepare("SELECT * FROM drug_indications WHERE drug_id = ?")
    .all(req.params.id);
  const institutions = db
    .prepare(
      `
    SELECT di.*, i.name as institution_name, i.code as institution_code, i.type as institution_type
    FROM drug_institutions di
    JOIN institutions i ON di.institution_id = i.id
    WHERE di.drug_id = ?
  `,
    )
    .all(req.params.id);
  const reviewMaterials = db
    .prepare("SELECT * FROM drug_review_materials WHERE drug_id = ?")
    .all(req.params.id);
  const benefitRules = db
    .prepare(
      "SELECT * FROM drug_benefit_rules WHERE drug_id = ? ORDER BY priority",
    )
    .all(req.params.id);

  res.json({
    code: 0,
    message: "success",
    data: {
      ...drug,
      indications,
      institutions,
      reviewMaterials,
      benefitRules,
    },
  });
});

router.post("/", (req, res) => {
  const {
    drug_code,
    drug_name,
    generic_name,
    spec,
    manufacturer,
    start_date,
    end_date,
    max_amount_per_year,
    max_times_per_year,
    payment_ratio,
    deductible,
    occupy_chronic_limit,
    chronic_limit_ratio,
    indications = [],
    institutions = [],
    reviewMaterials = [],
    benefitRules = [],
  } = req.body;

  const transaction = db.transaction(() => {
    const result = db
      .prepare(
        `
      INSERT INTO drugs (drug_code, drug_name, generic_name, spec, manufacturer,
        start_date, end_date, max_amount_per_year, max_times_per_year,
        payment_ratio, deductible, occupy_chronic_limit, chronic_limit_ratio)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `,
      )
      .run(
        drug_code,
        drug_name,
        generic_name,
        spec,
        manufacturer,
        start_date,
        end_date,
        max_amount_per_year,
        max_times_per_year,
        payment_ratio,
        deductible,
        occupy_chronic_limit ? 1 : 0,
        chronic_limit_ratio || 1.0,
      );

    const drugId = result.lastInsertRowid;

    const insertIndication = db.prepare(`
      INSERT INTO drug_indications (drug_id, disease_code, disease_name, icd_code, description)
      VALUES (?, ?, ?, ?, ?)
    `);
    indications.forEach((ind) => {
      insertIndication.run(
        drugId,
        ind.disease_code,
        ind.disease_name,
        ind.icd_code,
        ind.description,
      );
    });

    const insertInstitution = db.prepare(`
      INSERT OR IGNORE INTO drug_institutions (drug_id, institution_id, start_date, end_date)
      VALUES (?, ?, ?, ?)
    `);
    institutions.forEach((inst) => {
      insertInstitution.run(
        drugId,
        inst.institution_id,
        inst.start_date,
        inst.end_date,
      );
    });

    const insertMaterial = db.prepare(`
      INSERT INTO drug_review_materials (drug_id, material_name, material_type, is_required, description)
      VALUES (?, ?, ?, ?, ?)
    `);
    reviewMaterials.forEach((mat) => {
      insertMaterial.run(
        drugId,
        mat.material_name,
        mat.material_type,
        mat.is_required ? 1 : 0,
        mat.description,
      );
    });

    const insertRule = db.prepare(`
      INSERT INTO drug_benefit_rules (drug_id, rule_name, rule_type, rule_content, priority)
      VALUES (?, ?, ?, ?, ?)
    `);
    benefitRules.forEach((rule) => {
      insertRule.run(
        drugId,
        rule.rule_name,
        rule.rule_type,
        rule.rule_content,
        rule.priority || 0,
      );
    });

    return drugId;
  });

  try {
    const drugId = transaction();
    res.json({ code: 0, message: "创建成功", data: { id: drugId } });
  } catch (err) {
    res.json({ code: 500, message: "创建失败：" + err.message, data: null });
  }
});

router.put("/:id", (req, res) => {
  const {
    drug_name,
    generic_name,
    spec,
    manufacturer,
    start_date,
    end_date,
    max_amount_per_year,
    max_times_per_year,
    payment_ratio,
    deductible,
    occupy_chronic_limit,
    chronic_limit_ratio,
  } = req.body;

  const result = db
    .prepare(
      `
    UPDATE drugs SET 
      drug_name = ?, generic_name = ?, spec = ?, manufacturer = ?,
      start_date = ?, end_date = ?, max_amount_per_year = ?, 
      max_times_per_year = ?, payment_ratio = ?, deductible = ?,
      occupy_chronic_limit = ?, chronic_limit_ratio = ?, updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `,
    )
    .run(
      drug_name,
      generic_name,
      spec,
      manufacturer,
      start_date,
      end_date,
      max_amount_per_year,
      max_times_per_year,
      payment_ratio,
      deductible,
      occupy_chronic_limit ? 1 : 0,
      chronic_limit_ratio || 1.0,
      req.params.id,
    );

  if (result.changes === 0) {
    return res.json({ code: 404, message: "药品不存在", data: null });
  }

  res.json({ code: 0, message: "更新成功", data: null });
});

router.delete("/:id", (req, res) => {
  const result = db
    .prepare("DELETE FROM drugs WHERE id = ?")
    .run(req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 404, message: "药品不存在", data: null });
  }

  res.json({ code: 0, message: "删除成功", data: null });
});

router.post("/:id/suspend", (req, res) => {
  const { reason, suspension_date } = req.body;
  const today = suspension_date || dayjs().format("YYYY-MM-DD");

  const result = db
    .prepare(
      `
    UPDATE drugs SET 
      is_active = 0, 
      suspension_reason = ?, 
      suspension_date = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `,
    )
    .run(reason, today, req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 404, message: "药品不存在", data: null });
  }

  res.json({ code: 0, message: "药品已暂停", data: null });
});

router.post("/:id/resume", (req, res) => {
  const { resume_date } = req.body;
  const today = resume_date || dayjs().format("YYYY-MM-DD");

  const result = db
    .prepare(
      `
    UPDATE drugs SET 
      is_active = 1, 
      suspension_reason = NULL, 
      suspension_date = NULL,
      resume_date = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `,
    )
    .run(today, req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 404, message: "药品不存在", data: null });
  }

  res.json({ code: 0, message: "药品已恢复", data: null });
});

router.get("/:id/indications", (req, res) => {
  const indications = db
    .prepare("SELECT * FROM drug_indications WHERE drug_id = ?")
    .all(req.params.id);
  res.json({ code: 0, message: "success", data: indications });
});

router.post("/:id/indications", (req, res) => {
  const { disease_code, disease_name, icd_code, description } = req.body;
  const result = db
    .prepare(
      `
    INSERT INTO drug_indications (drug_id, disease_code, disease_name, icd_code, description)
    VALUES (?, ?, ?, ?, ?)
  `,
    )
    .run(req.params.id, disease_code, disease_name, icd_code, description);

  res.json({
    code: 0,
    message: "添加成功",
    data: { id: result.lastInsertRowid },
  });
});

router.delete("/:id/indications/:indicationId", (req, res) => {
  const result = db
    .prepare("DELETE FROM drug_indications WHERE id = ? AND drug_id = ?")
    .run(req.params.indicationId, req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 404, message: "适应症不存在", data: null });
  }

  res.json({ code: 0, message: "删除成功", data: null });
});

router.get("/:id/institutions", (req, res) => {
  const institutions = db
    .prepare(
      `
    SELECT di.*, i.name as institution_name, i.code as institution_code, 
           i.type as institution_type, i.level as institution_level
    FROM drug_institutions di
    JOIN institutions i ON di.institution_id = i.id
    WHERE di.drug_id = ?
  `,
    )
    .all(req.params.id);

  res.json({ code: 0, message: "success", data: institutions });
});

router.post("/:id/institutions", (req, res) => {
  const { institution_id, start_date, end_date } = req.body;

  try {
    const result = db
      .prepare(
        `
      INSERT INTO drug_institutions (drug_id, institution_id, start_date, end_date)
      VALUES (?, ?, ?, ?)
    `,
      )
      .run(req.params.id, institution_id, start_date, end_date);

    res.json({
      code: 0,
      message: "添加成功",
      data: { id: result.lastInsertRowid },
    });
  } catch (err) {
    res.json({ code: 500, message: "添加失败：该机构可能已存在", data: null });
  }
});

router.delete("/:id/institutions/:instId", (req, res) => {
  const result = db
    .prepare("DELETE FROM drug_institutions WHERE id = ? AND drug_id = ?")
    .run(req.params.instId, req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 404, message: "机构关联不存在", data: null });
  }

  res.json({ code: 0, message: "删除成功", data: null });
});

module.exports = router;
