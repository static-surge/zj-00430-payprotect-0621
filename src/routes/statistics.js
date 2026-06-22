const express = require("express");
const router = express.Router();
const db = require("../db");
const dayjs = require("dayjs");

router.get("/overview", (req, res) => {
  const { start_date, end_date, drug_id, insurance_area } = req.query;

  const startDate = start_date || dayjs().startOf("year").format("YYYY-MM-DD");
  const endDate = end_date || dayjs().endOf("year").format("YYYY-MM-DD");

  let whereClause = "WHERE 1=1";
  const params = [];

  if (drug_id) {
    whereClause += " AND s.drug_id = ?";
    params.push(drug_id);
  }

  if (startDate) {
    whereClause += " AND s.settle_date >= ?";
    params.push(startDate);
  }

  if (endDate) {
    whereClause += " AND s.settle_date <= ?";
    params.push(endDate);
  }

  const settlementStats = db
    .prepare(
      `
    SELECT 
      COUNT(DISTINCT s.patient_id) as patient_count,
      COUNT(s.id) as settle_count,
      COALESCE(SUM(s.total_amount), 0) as total_amount,
      COALESCE(SUM(s.insurance_pay), 0) as insurance_pay,
      COALESCE(SUM(s.self_pay), 0) as self_pay,
      COALESCE(SUM(s.occupy_chronic_amount), 0) as chronic_occupied,
      COALESCE(SUM(s.deductible_amount), 0) as total_deductible
    FROM separate_payment_settlements s
    WHERE s.is_settled = 1 AND s.settle_type = 'normal'
    ${drug_id ? " AND s.drug_id = ?" : ""}
    AND s.settle_date BETWEEN ? AND ?
  `,
    )
    .get(...(drug_id ? [drug_id] : []), startDate, endDate);

  const applicationStats = db
    .prepare(
      `
    SELECT 
      COUNT(*) as total_applications,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending_count,
      SUM(CASE WHEN status = 'approved' THEN 1 ELSE 0 END) as approved_count,
      SUM(CASE WHEN status = 'rejected' THEN 1 ELSE 0 END) as rejected_count,
      SUM(CASE WHEN status = 'revoked' THEN 1 ELSE 0 END) as revoked_count
    FROM separate_payment_applications
    WHERE apply_date BETWEEN ? AND ?
    ${drug_id ? " AND drug_id = ?" : ""}
  `,
    )
    .get(startDate, endDate, ...(drug_id ? [drug_id] : []));

  const activePatients = db
    .prepare(
      `
    SELECT COUNT(DISTINCT patient_id) as count
    FROM separate_payment_applications
    WHERE status = 'approved'
    AND (effective_end_date IS NULL OR effective_end_date >= ?)
    ${drug_id ? " AND drug_id = ?" : ""}
  `,
    )
    .get(endDate, ...(drug_id ? [drug_id] : [])).count;

  const drugStats = db
    .prepare(
      `
    SELECT 
      d.id, d.drug_name, d.drug_code,
      COUNT(DISTINCT s.patient_id) as patient_count,
      COUNT(s.id) as settle_count,
      COALESCE(SUM(s.total_amount), 0) as total_amount,
      COALESCE(SUM(s.insurance_pay), 0) as insurance_pay
    FROM drugs d
    LEFT JOIN separate_payment_settlements s ON d.id = s.drug_id 
      AND s.is_settled = 1 AND s.settle_type = 'normal'
      AND s.settle_date BETWEEN ? AND ?
    GROUP BY d.id
    ORDER BY insurance_pay DESC
  `,
    )
    .all(startDate, endDate);

  res.json({
    code: 0,
    message: "success",
    data: {
      period: { start_date: startDate, end_date: endDate },
      settlement: {
        patient_count: settlementStats.patient_count,
        settle_count: settlementStats.settle_count,
        total_amount: settlementStats.total_amount,
        insurance_pay: settlementStats.insurance_pay,
        self_pay: settlementStats.self_pay,
        chronic_occupied: settlementStats.chronic_occupied,
        total_deductible: settlementStats.total_deductible,
        average_per_patient:
          settlementStats.patient_count > 0
            ? parseFloat(
                (
                  settlementStats.insurance_pay / settlementStats.patient_count
                ).toFixed(2),
              )
            : 0,
      },
      applications: {
        total: applicationStats.total_applications,
        pending: applicationStats.pending_count,
        approved: applicationStats.approved_count,
        rejected: applicationStats.rejected_count,
        revoked: applicationStats.revoked_count,
        approve_rate:
          applicationStats.total_applications > 0
            ? parseFloat(
                (
                  (applicationStats.approved_count /
                    applicationStats.total_applications) *
                  100
                ).toFixed(2),
              )
            : 0,
      },
      active_patients: activePatients,
      by_drug: drugStats,
    },
  });
});

router.get("/reject-reasons", (req, res) => {
  const { start_date, end_date, drug_id } = req.query;

  const startDate = start_date || dayjs().startOf("year").format("YYYY-MM-DD");
  const endDate = end_date || dayjs().endOf("year").format("YYYY-MM-DD");

  let whereClause = "WHERE status = 'rejected' AND apply_date BETWEEN ? AND ?";
  const params = [startDate, endDate];

  if (drug_id) {
    whereClause += " AND drug_id = ?";
    params.push(drug_id);
  }

  const rejectReasons = db
    .prepare(
      `
    SELECT 
      reject_reason as reason,
      COUNT(*) as count,
      GROUP_CONCAT(id) as application_ids
    FROM separate_payment_applications
    ${whereClause}
    GROUP BY reject_reason
    ORDER BY count DESC
  `,
    )
    .all(...params);

  const totalRejected = rejectReasons.reduce((sum, r) => sum + r.count, 0);

  const categorizedReasons = rejectReasons.map((r) => {
    let category = "其他原因";
    const reason = r.reason || "";

    if (reason.includes("材料") || reason.includes("缺少")) {
      category = "材料不齐全";
    } else if (
      reason.includes("诊断") ||
      reason.includes("病种") ||
      reason.includes("适应症")
    ) {
      category = "诊断不符";
    } else if (
      reason.includes("参保") ||
      reason.includes("保险") ||
      reason.includes("资格")
    ) {
      category = "参保资格问题";
    } else if (reason.includes("处方")) {
      category = "处方问题";
    } else if (reason.includes("限额") || reason.includes("额度")) {
      category = "超出限额";
    }

    return {
      reason: r.reason,
      category,
      count: r.count,
      percentage:
        totalRejected > 0
          ? parseFloat(((r.count / totalRejected) * 100).toFixed(2))
          : 0,
    };
  });

  const categoryStats = {};
  categorizedReasons.forEach((r) => {
    if (!categoryStats[r.category]) {
      categoryStats[r.category] = { count: 0, percentage: 0 };
    }
    categoryStats[r.category].count += r.count;
  });

  Object.keys(categoryStats).forEach((cat) => {
    categoryStats[cat].percentage =
      totalRejected > 0
        ? parseFloat(
            ((categoryStats[cat].count / totalRejected) * 100).toFixed(2),
          )
        : 0;
  });

  res.json({
    code: 0,
    message: "success",
    data: {
      total_rejected: totalRejected,
      by_category: categoryStats,
      by_reason: categorizedReasons,
    },
  });
});

router.get("/by-institution", (req, res) => {
  const { start_date, end_date, type, drug_id } = req.query;

  const startDate = start_date || dayjs().startOf("year").format("YYYY-MM-DD");
  const endDate = end_date || dayjs().endOf("year").format("YYYY-MM-DD");

  let drugCondition = "";
  const params = [startDate, endDate];

  if (drug_id) {
    drugCondition = " AND s.drug_id = ?";
    params.push(drug_id);
  }

  if (type) {
    drugCondition += " AND i.type = ?";
    params.push(type);
  }

  const institutionStats = db
    .prepare(
      `
    SELECT 
      i.id, i.code, i.name, i.type, i.level,
      COUNT(DISTINCT s.patient_id) as patient_count,
      COUNT(s.id) as settle_count,
      COALESCE(SUM(s.total_amount), 0) as total_amount,
      COALESCE(SUM(s.insurance_pay), 0) as insurance_pay,
      COALESCE(SUM(s.self_pay), 0) as self_pay,
      COALESCE(SUM(s.occupy_chronic_amount), 0) as chronic_occupied
    FROM institutions i
    LEFT JOIN separate_payment_settlements s ON i.id = s.institution_id 
      AND s.is_settled = 1 AND s.settle_type = 'normal'
      AND s.settle_date BETWEEN ? AND ?
      ${drugCondition}
    WHERE i.status = 'active'
    GROUP BY i.id
    HAVING settle_count > 0 OR patient_count > 0
    ORDER BY insurance_pay DESC
  `,
    )
    .all(...params);

  const avgSettle =
    institutionStats.length > 0
      ? institutionStats.reduce((sum, i) => sum + i.settle_count, 0) /
        institutionStats.length
      : 0;

  const avgAmount =
    institutionStats.length > 0
      ? institutionStats.reduce((sum, i) => sum + i.insurance_pay, 0) /
        institutionStats.length
      : 0;

  const withDiff = institutionStats.map((inst) => ({
    ...inst,
    settle_count_diff: parseFloat((inst.settle_count - avgSettle).toFixed(2)),
    insurance_pay_diff: parseFloat((inst.insurance_pay - avgAmount).toFixed(2)),
    settle_count_diff_pct:
      avgSettle > 0
        ? parseFloat(
            (((inst.settle_count - avgSettle) / avgSettle) * 100).toFixed(2),
          )
        : 0,
    insurance_pay_diff_pct:
      avgAmount > 0
        ? parseFloat(
            (((inst.insurance_pay - avgAmount) / avgAmount) * 100).toFixed(2),
          )
        : 0,
  }));

  res.json({
    code: 0,
    message: "success",
    data: {
      institutions: withDiff,
      averages: {
        avg_settle_count: parseFloat(avgSettle.toFixed(2)),
        avg_insurance_pay: parseFloat(avgAmount.toFixed(2)),
      },
      total_institutions: withDiff.length,
    },
  });
});

router.get("/by-month", (req, res) => {
  const { year, drug_id } = req.query;

  const targetYear = year || dayjs().year();
  const startDate = dayjs()
    .year(targetYear)
    .startOf("year")
    .format("YYYY-MM-DD");
  const endDate = dayjs().year(targetYear).endOf("year").format("YYYY-MM-DD");

  let drugCondition = "";
  const params = [startDate, endDate];

  if (drug_id) {
    drugCondition = " AND s.drug_id = ?";
    params.push(drug_id);
  }

  const monthlyStats = db
    .prepare(
      `
    SELECT 
      strftime('%Y-%m', s.settle_date) as month,
      COUNT(DISTINCT s.patient_id) as patient_count,
      COUNT(s.id) as settle_count,
      COALESCE(SUM(s.total_amount), 0) as total_amount,
      COALESCE(SUM(s.insurance_pay), 0) as insurance_pay,
      COALESCE(SUM(s.self_pay), 0) as self_pay
    FROM separate_payment_settlements s
    WHERE s.is_settled = 1 AND s.settle_type = 'normal'
    AND s.settle_date BETWEEN ? AND ?
    ${drugCondition}
    GROUP BY strftime('%Y-%m', s.settle_date)
    ORDER BY month
  `,
    )
    .all(...params);

  const months = [];
  for (let i = 1; i <= 12; i++) {
    const monthKey = `${targetYear}-${String(i).padStart(2, "0")}`;
    const found = monthlyStats.find((m) => m.month === monthKey);
    months.push({
      month: monthKey,
      patient_count: found ? found.patient_count : 0,
      settle_count: found ? found.settle_count : 0,
      total_amount: found ? found.total_amount : 0,
      insurance_pay: found ? found.insurance_pay : 0,
      self_pay: found ? found.self_pay : 0,
    });
  }

  const yearlyTotal = {
    patient_count: months[months.length - 1]
      ? months.reduce((max, m) => Math.max(max, m.patient_count), 0)
      : 0,
    settle_count: months.reduce((sum, m) => sum + m.settle_count, 0),
    total_amount: months.reduce((sum, m) => sum + m.total_amount, 0),
    insurance_pay: months.reduce((sum, m) => sum + m.insurance_pay, 0),
    self_pay: months.reduce((sum, m) => sum + m.self_pay, 0),
  };

  res.json({
    code: 0,
    message: "success",
    data: {
      year: targetYear,
      monthly: months,
      yearly_total: yearlyTotal,
    },
  });
});

router.get("/by-drug", (req, res) => {
  const { start_date, end_date } = req.query;

  const startDate = start_date || dayjs().startOf("year").format("YYYY-MM-DD");
  const endDate = end_date || dayjs().endOf("year").format("YYYY-MM-DD");

  const drugStats = db
    .prepare(
      `
    SELECT 
      d.id, d.drug_name, d.drug_code, d.spec, d.manufacturer,
      d.payment_ratio, d.max_amount_per_year, d.occupy_chronic_limit,
      COUNT(DISTINCT a.patient_id) as applicant_count,
      COUNT(DISTINCT CASE WHEN a.status = 'approved' THEN a.patient_id END) as approved_patient_count,
      COUNT(DISTINCT CASE WHEN a.status = 'rejected' THEN a.patient_id END) as rejected_patient_count,
      COUNT(DISTINCT s.patient_id) as treated_patient_count,
      COALESCE(COUNT(s.id), 0) as settle_count,
      COALESCE(SUM(s.total_amount), 0) as total_amount,
      COALESCE(SUM(s.insurance_pay), 0) as insurance_pay,
      COALESCE(SUM(s.self_pay), 0) as self_pay
    FROM drugs d
    LEFT JOIN separate_payment_applications a ON d.id = a.drug_id 
      AND a.apply_date BETWEEN ? AND ?
    LEFT JOIN separate_payment_settlements s ON d.id = s.drug_id 
      AND s.is_settled = 1 AND s.settle_type = 'normal'
      AND s.settle_date BETWEEN ? AND ?
    GROUP BY d.id
    ORDER BY insurance_pay DESC
  `,
    )
    .all(startDate, endDate, startDate, endDate);

  res.json({
    code: 0,
    message: "success",
    data: drugStats,
  });
});

router.get("/chronic-limit-usage", (req, res) => {
  const { start_date, end_date, drug_id } = req.query;

  const startDate = start_date || dayjs().startOf("year").format("YYYY-MM-DD");
  const endDate = end_date || dayjs().endOf("year").format("YYYY-MM-DD");

  let drugCondition = "";
  const params = [startDate, endDate];

  if (drug_id) {
    drugCondition = " AND s.drug_id = ?";
    params.push(drug_id);
  }

  const chronicStats = db
    .prepare(
      `
    SELECT 
      COUNT(DISTINCT s.patient_id) as patient_count,
      COALESCE(SUM(s.occupy_chronic_amount), 0) as total_chronic_occupied,
      AVG(p.chronic_limit_total) as avg_chronic_limit,
      COALESCE(SUM(s.occupy_chronic_amount), 0) / NULLIF(COUNT(DISTINCT s.patient_id), 0) as avg_per_patient
    FROM separate_payment_settlements s
    JOIN patients p ON s.patient_id = p.id
    WHERE s.is_settled = 1 AND s.settle_type = 'normal'
    AND s.occupy_chronic_amount > 0
    AND s.settle_date BETWEEN ? AND ?
    ${drugCondition}
  `,
    )
    .get(...params);

  const topPatients = db
    .prepare(
      `
    SELECT 
      p.id, p.name, p.id_card,
      COALESCE(SUM(s.occupy_chronic_amount), 0) as chronic_occupied,
      p.chronic_limit_total,
      p.chronic_limit_used,
      (p.chronic_limit_used * 100.0 / NULLIF(p.chronic_limit_total, 0)) as usage_percentage
    FROM separate_payment_settlements s
    JOIN patients p ON s.patient_id = p.id
    WHERE s.is_settled = 1 AND s.settle_type = 'normal'
    AND s.occupy_chronic_amount > 0
    AND s.settle_date BETWEEN ? AND ?
    ${drugCondition}
    GROUP BY p.id
    ORDER BY usage_percentage DESC
    LIMIT 20
  `,
    )
    .all(...params);

  res.json({
    code: 0,
    message: "success",
    data: {
      summary: {
        patient_count: chronicStats.patient_count,
        total_chronic_occupied: chronicStats.total_chronic_occupied,
        avg_chronic_limit: chronicStats.avg_chronic_limit,
        avg_per_patient: chronicStats.avg_per_patient
          ? parseFloat(chronicStats.avg_per_patient.toFixed(2))
          : 0,
      },
      top_patients: topPatients,
    },
  });
});

module.exports = router;
