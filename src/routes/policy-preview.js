const express = require("express");
const router = express.Router();
const db = require("../db");
const dayjs = require("dayjs");

function getAffectedNewApplications(drugId, proposedChanges, today) {
  const {
    start_date: newStartDate,
    end_date: newEndDate,
    payment_ratio: newPaymentRatio,
    max_amount_per_year: newMaxAmount,
    institution_ids: newInstitutionIds,
  } = proposedChanges;

  let whereClause = `
    WHERE a.drug_id = ? 
      AND a.status = 'pending'
  `;
  const params = [drugId];

  if (newStartDate && newStartDate > today) {
    whereClause += " AND a.apply_date < ?";
    params.push(newStartDate);
  }

  if (newEndDate && newEndDate < today) {
    whereClause += " AND a.apply_date > ?";
    params.push(newEndDate);
  }

  const applications = db
    .prepare(
      `
    SELECT a.*, p.name as patient_name, p.id_card, p.insurance_type,
           d.drug_name, d.drug_code, d.spec, d.payment_ratio as current_payment_ratio,
           d.max_amount_per_year as current_max_amount,
           diag.disease_name, diag.disease_code
    FROM separate_payment_applications a
    LEFT JOIN patients p ON a.patient_id = p.id
    LEFT JOIN drugs d ON a.drug_id = d.id
    LEFT JOIN patient_diagnoses diag ON a.diagnosis_id = diag.id
    ${whereClause}
    ORDER BY a.apply_date DESC
  `,
    )
    .all(...params);

  const results = applications.map((app) => {
    const impacts = [];

    if (newStartDate && newStartDate > app.apply_date) {
      impacts.push({
        type: "start_date",
        severity: "high",
        message: `申请日期(${app.apply_date})早于新政策生效日期(${newStartDate})，需重新审核`,
      });
    }

    if (newEndDate && newEndDate < today) {
      impacts.push({
        type: "end_date",
        severity: "high",
        message: `新政策截止日期(${newEndDate})已过期，该申请将无法通过`,
      });
    }

    if (newPaymentRatio !== undefined && newPaymentRatio !== null) {
      impacts.push({
        type: "payment_ratio",
        severity: "medium",
        message: `待遇比例将从 ${(app.current_payment_ratio * 100).toFixed(1)}% 调整为 ${(newPaymentRatio * 100).toFixed(1)}%`,
      });
    }

    if (newMaxAmount !== undefined && newMaxAmount !== null) {
      impacts.push({
        type: "max_amount",
        severity: "medium",
        message: `年度限额将从 ${app.current_max_amount?.toFixed(2) || "无"} 调整为 ${newMaxAmount.toFixed(2)} 元`,
      });
    }

    if (newInstitutionIds && Array.isArray(newInstitutionIds)) {
      impacts.push({
        type: "institution",
        severity: "medium",
        message: `适用机构将调整为 ${newInstitutionIds.length} 家定点机构`,
      });
    }

    return {
      ...app,
      impacts,
      impact_summary: {
        high: impacts.filter((i) => i.severity === "high").length,
        medium: impacts.filter((i) => i.severity === "medium").length,
        low: impacts.filter((i) => i.severity === "low").length,
      },
    };
  });

  return {
    count: results.length,
    list: results,
  };
}

function getAffectedExpiringQualifications(drugId, proposedChanges, today) {
  const {
    start_date: newStartDate,
    end_date: newEndDate,
    payment_ratio: newPaymentRatio,
    max_amount_per_year: newMaxAmount,
    institution_ids: newInstitutionIds,
  } = proposedChanges;

  const warningPeriod = 30;
  const warningDate = dayjs(today).add(warningPeriod, "day").format("YYYY-MM-DD");

  let whereClause = `
    WHERE a.drug_id = ? 
      AND a.status = 'approved'
      AND a.effective_end_date IS NOT NULL
      AND a.effective_end_date >= ?
      AND a.effective_end_date <= ?
  `;
  const params = [drugId, today, warningDate];

  const qualifications = db
    .prepare(
      `
    SELECT a.*, p.name as patient_name, p.id_card, p.insurance_type,
           d.drug_name, d.drug_code, d.spec, d.payment_ratio as current_payment_ratio,
           d.max_amount_per_year as current_max_amount,
           diag.disease_name, diag.disease_code,
           COUNT(s.id) as settlement_count,
           COALESCE(SUM(s.total_amount), 0) as total_settled_amount,
           COALESCE(SUM(s.insurance_pay), 0) as total_insurance_pay
    FROM separate_payment_applications a
    LEFT JOIN patients p ON a.patient_id = p.id
    LEFT JOIN drugs d ON a.drug_id = d.id
    LEFT JOIN patient_diagnoses diag ON a.diagnosis_id = diag.id
    LEFT JOIN separate_payment_settlements s ON a.id = s.application_id AND s.is_settled = 1
    ${whereClause}
    GROUP BY a.id
    ORDER BY a.effective_end_date ASC
  `,
    )
    .all(...params);

  const results = qualifications.map((qual) => {
    const impacts = [];
    const daysRemaining = dayjs(qual.effective_end_date).diff(dayjs(today), "day");

    if (newEndDate && newEndDate < qual.effective_end_date) {
      impacts.push({
        type: "end_date",
        severity: "high",
        message: `资格截止日期(${qual.effective_end_date})晚于新政策截止日期(${newEndDate})，待遇将提前终止`,
      });
    }

    if (newStartDate && newStartDate > qual.effective_start_date) {
      impacts.push({
        type: "start_date",
        severity: "medium",
        message: `新政策生效日期(${newStartDate})晚于资格生效日期(${qual.effective_start_date})，可能影响续期`,
      });
    }

    if (newPaymentRatio !== undefined && newPaymentRatio !== null) {
      impacts.push({
        type: "payment_ratio",
        severity: "medium",
        message: `续期后待遇比例将从 ${(qual.current_payment_ratio * 100).toFixed(1)}% 调整为 ${(newPaymentRatio * 100).toFixed(1)}%`,
      });
    }

    if (newMaxAmount !== undefined && newMaxAmount !== null) {
      impacts.push({
        type: "max_amount",
        severity: "medium",
        message: `续期后年度限额将从 ${qual.current_max_amount?.toFixed(2) || "无"} 调整为 ${newMaxAmount.toFixed(2)} 元`,
      });
    }

    if (newInstitutionIds && Array.isArray(newInstitutionIds)) {
      impacts.push({
        type: "institution",
        severity: "medium",
        message: `续期后适用机构将调整为 ${newInstitutionIds.length} 家定点机构`,
      });
    }

    return {
      ...qual,
      days_remaining: daysRemaining,
      impacts,
      impact_summary: {
        high: impacts.filter((i) => i.severity === "high").length,
        medium: impacts.filter((i) => i.severity === "medium").length,
        low: impacts.filter((i) => i.severity === "low").length,
      },
    };
  });

  return {
    count: results.length,
    warning_period_days: warningPeriod,
    list: results,
  };
}

function getAffectedHistoricalPatients(drugId, proposedChanges, today) {
  const {
    start_date: newStartDate,
    end_date: newEndDate,
    payment_ratio: newPaymentRatio,
    max_amount_per_year: newMaxAmount,
    institution_ids: newInstitutionIds,
  } = proposedChanges;

  let whereClause = `
    WHERE a.drug_id = ? 
      AND a.status = 'approved'
      AND a.effective_end_date >= ?
  `;
  const params = [drugId, today];

  if (newEndDate && newEndDate > today) {
    whereClause += " AND a.effective_start_date <= ?";
    params.push(newEndDate);
  }

  const patients = db
    .prepare(
      `
    SELECT DISTINCT
      p.id as patient_id, p.name as patient_name, p.id_card, p.insurance_type, p.insurance_status,
      d.drug_name, d.drug_code, d.spec,
      a.id as application_id, a.apply_no, a.effective_start_date, a.effective_end_date,
      d.payment_ratio as approval_payment_ratio,
      diag.disease_name, diag.disease_code,
      COUNT(s.id) as settlement_count,
      COALESCE(SUM(s.total_amount), 0) as total_settled_amount,
      COALESCE(SUM(s.insurance_pay), 0) as total_insurance_pay,
      COALESCE(SUM(s.self_pay), 0) as total_self_pay,
      ab.total_amount as year_total_amount,
      ab.insurance_pay as year_insurance_pay,
      d.max_amount_per_year as current_max_amount
    FROM separate_payment_applications a
    LEFT JOIN patients p ON a.patient_id = p.id
    LEFT JOIN drugs d ON a.drug_id = d.id
    LEFT JOIN patient_diagnoses diag ON a.diagnosis_id = diag.id
    LEFT JOIN separate_payment_settlements s ON a.id = s.application_id AND s.is_settled = 1 AND s.settle_type = 'normal'
    LEFT JOIN annual_benefit_summary ab ON a.patient_id = ab.patient_id AND a.drug_id = ab.drug_id AND ab.year = ?
    ${whereClause}
    GROUP BY a.id
    ORDER BY a.effective_end_date DESC
  `,
    )
    .all(dayjs(today).year(), ...params);

  const results = patients.map((patient) => {
    const impacts = [];
    const canUseHistorical = true;

    if (newEndDate && newEndDate < patient.effective_end_date) {
      impacts.push({
        type: "end_date",
        severity: "high",
        message: `患者资格截止日期(${patient.effective_end_date})晚于新政策截止日期(${newEndDate})，但在 ${patient.effective_end_date} 前仍可按历史资格结算`,
      });
    }

    if (newPaymentRatio !== undefined && newPaymentRatio !== null) {
      const oldRatio = (patient.approval_payment_ratio * 100).toFixed(1);
      const newRatio = (newPaymentRatio * 100).toFixed(1);
      impacts.push({
        type: "payment_ratio",
        severity: "info",
        message: `待遇比例调整(${oldRatio}% → ${newRatio}%)不影响历史资格，该患者在资格期内仍按 ${oldRatio}% 结算`,
      });
    }

    if (newMaxAmount !== undefined && newMaxAmount !== null) {
      const currentUsed = patient.year_total_amount || 0;
      const oldLimit = patient.current_max_amount?.toFixed(2) || "无";
      const newLimit = newMaxAmount.toFixed(2);
      impacts.push({
        type: "max_amount",
        severity: "info",
        message: `年度限额调整(${oldLimit} → ${newLimit}元)不影响历史资格，该患者本年度已使用 ${currentUsed.toFixed(2)} 元`,
      });
    }

    if (newInstitutionIds && Array.isArray(newInstitutionIds)) {
      impacts.push({
        type: "institution",
        severity: "info",
        message: `适用机构调整不影响历史资格，该患者在资格期内仍可在原定点机构结算`,
      });
    }

    if (newStartDate && newStartDate > today) {
      impacts.push({
        type: "start_date",
        severity: "info",
        message: `新政策 ${newStartDate} 生效前，仍按原政策执行`,
      });
    }

    return {
      ...patient,
      can_use_historical: canUseHistorical,
      historical_end_date: patient.effective_end_date,
      impacts,
      impact_summary: {
        high: impacts.filter((i) => i.severity === "high").length,
        medium: impacts.filter((i) => i.severity === "medium").length,
        low: impacts.filter((i) => i.severity === "low").length,
        info: impacts.filter((i) => i.severity === "info").length,
      },
    };
  });

  return {
    count: results.length,
    list: results,
  };
}

function getProtectedSettlements(drugId, proposedChanges, today) {
  const {
    start_date: newStartDate,
    end_date: newEndDate,
    payment_ratio: newPaymentRatio,
    max_amount_per_year: newMaxAmount,
    institution_ids: newInstitutionIds,
  } = proposedChanges;

  let whereClause = `
    WHERE s.drug_id = ? 
      AND s.is_settled = 1
      AND s.settle_type = 'normal'
  `;
  const params = [drugId];

  if (newEndDate) {
    whereClause += " AND s.settle_date <= ?";
    params.push(newEndDate);
  }

  const settlements = db
    .prepare(
      `
    SELECT s.*, p.name as patient_name, p.id_card,
           d.drug_name, d.drug_code, d.spec,
           i.name as institution_name, i.code as institution_code,
           a.apply_no, a.effective_start_date, a.effective_end_date,
           a.status as application_status
    FROM separate_payment_settlements s
    LEFT JOIN patients p ON s.patient_id = p.id
    LEFT JOIN drugs d ON s.drug_id = d.id
    LEFT JOIN institutions i ON s.institution_id = i.id
    LEFT JOIN separate_payment_applications a ON s.application_id = a.id
    ${whereClause}
    ORDER BY s.settle_date DESC
  `,
    )
    .all(...params);

  const results = settlements.map((settle) => {
    const protections = [];

    protections.push({
      type: "legal_protection",
      severity: "high",
      message: "该结算记录已完成，受医保政策保护，不得冲销或调整",
    });

    if (newEndDate && settle.settle_date <= newEndDate) {
      protections.push({
        type: "policy_protection",
        severity: "high",
        message: `结算日期(${settle.settle_date})在新政策截止日期(${newEndDate})前，按原政策执行，不受调整影响`,
      });
    }

    if (newStartDate && settle.settle_date < newStartDate) {
      protections.push({
        type: "policy_protection",
        severity: "high",
        message: `结算日期(${settle.settle_date})在新政策生效日期(${newStartDate})前，按原政策执行，不受调整影响`,
      });
    }

    if (newPaymentRatio !== undefined && newPaymentRatio !== null) {
      protections.push({
        type: "payment_ratio",
        severity: "info",
        message: `待遇比例调整不影响已结算记录，该记录按 ${(settle.payment_ratio * 100).toFixed(1)}% 比例已完成支付`,
      });
    }

    if (newMaxAmount !== undefined && newMaxAmount !== null) {
      protections.push({
        type: "max_amount",
        severity: "info",
        message: `年度限额调整不影响已结算记录，该记录费用 ${settle.total_amount.toFixed(2)} 元已计入原年度限额`,
      });
    }

    if (newInstitutionIds && Array.isArray(newInstitutionIds)) {
      protections.push({
        type: "institution",
        severity: "info",
        message: `适用机构调整不影响已结算记录，该记录在 ${settle.institution_name} 完成结算，不受影响`,
      });
    }

    return {
      ...settle,
      is_protected: true,
      cannot_be_reversed: true,
      protections,
      protection_summary: {
        high: protections.filter((p) => p.severity === "high").length,
        medium: protections.filter((p) => p.severity === "medium").length,
        info: protections.filter((p) => p.severity === "info").length,
      },
    };
  });

  const totalAmount = results.reduce((sum, s) => sum + s.total_amount, 0);
  const totalInsurancePay = results.reduce((sum, s) => sum + s.insurance_pay, 0);
  const totalSelfPay = results.reduce((sum, s) => sum + s.self_pay, 0);

  return {
    count: results.length,
    summary: {
      total_amount: parseFloat(totalAmount.toFixed(2)),
      total_insurance_pay: parseFloat(totalInsurancePay.toFixed(2)),
      total_self_pay: parseFloat(totalSelfPay.toFixed(2)),
    },
    list: results,
  };
}

router.post("/:drugId/preview", (req, res) => {
  const drugId = req.params.drugId;
  const proposedChanges = req.body;

  const drug = db.prepare("SELECT * FROM drugs WHERE id = ?").get(drugId);
  if (!drug) {
    return res.json({ code: 404, message: "药品不存在", data: null });
  }

  const today = dayjs().format("YYYY-MM-DD");

  const changeTypes = [];
  if (proposedChanges.start_date !== undefined) {
    changeTypes.push({
      field: "start_date",
      old_value: drug.start_date,
      new_value: proposedChanges.start_date,
      description: `生效日期从 ${drug.start_date} 调整为 ${proposedChanges.start_date}`,
    });
  }
  if (proposedChanges.end_date !== undefined) {
    changeTypes.push({
      field: "end_date",
      old_value: drug.end_date || "长期有效",
      new_value: proposedChanges.end_date || "长期有效",
      description: `截止日期从 ${drug.end_date || "长期有效"} 调整为 ${proposedChanges.end_date || "长期有效"}`,
    });
  }
  if (proposedChanges.payment_ratio !== undefined) {
    changeTypes.push({
      field: "payment_ratio",
      old_value: drug.payment_ratio,
      new_value: proposedChanges.payment_ratio,
      description: `待遇比例从 ${(drug.payment_ratio * 100).toFixed(1)}% 调整为 ${(proposedChanges.payment_ratio * 100).toFixed(1)}%`,
    });
  }
  if (proposedChanges.max_amount_per_year !== undefined) {
    changeTypes.push({
      field: "max_amount_per_year",
      old_value: drug.max_amount_per_year,
      new_value: proposedChanges.max_amount_per_year,
      description: `年度限额从 ${drug.max_amount_per_year?.toFixed(2) || "无"} 调整为 ${proposedChanges.max_amount_per_year?.toFixed(2) || "无"} 元`,
    });
  }
  if (proposedChanges.institution_ids !== undefined) {
    const currentInstitutions = db
      .prepare(
        "SELECT COUNT(*) as cnt FROM drug_institutions WHERE drug_id = ?",
      )
      .get(drugId).cnt;
    changeTypes.push({
      field: "institution_ids",
      old_value: `${currentInstitutions} 家机构`,
      new_value: `${proposedChanges.institution_ids.length} 家机构`,
      description: `适用机构从 ${currentInstitutions} 家调整为 ${proposedChanges.institution_ids.length} 家`,
    });
  }

  if (changeTypes.length === 0) {
    return res.json({
      code: 400,
      message: "请至少指定一项政策调整内容（起止日期、待遇比例、年度限额或适用机构）",
      data: null,
    });
  }

  const newApplications = getAffectedNewApplications(drugId, proposedChanges, today);
  const expiringQualifications = getAffectedExpiringQualifications(drugId, proposedChanges, today);
  const historicalPatients = getAffectedHistoricalPatients(drugId, proposedChanges, today);
  const protectedSettlements = getProtectedSettlements(drugId, proposedChanges, today);

  const totalImpacted =
    newApplications.count +
    expiringQualifications.count +
    historicalPatients.count +
    protectedSettlements.count;

  const summary = {
    total_impacted: totalImpacted,
    new_applications_count: newApplications.count,
    expiring_qualifications_count: expiringQualifications.count,
    historical_patients_count: historicalPatients.count,
    protected_settlements_count: protectedSettlements.count,
    protected_settlements_amount: protectedSettlements.summary.total_amount,
    protected_insurance_pay: protectedSettlements.summary.total_insurance_pay,
    change_types: changeTypes,
    preview_date: today,
    drug_info: {
      id: drug.id,
      drug_code: drug.drug_code,
      drug_name: drug.drug_name,
      spec: drug.spec,
      manufacturer: drug.manufacturer,
    },
  };

  const warnings = [];
  if (newApplications.count > 0) {
    warnings.push({
      level: "warning",
      message: `有 ${newApplications.count} 条待审核申请将受影响，建议在政策调整前完成审核或告知申请人`,
    });
  }
  if (expiringQualifications.count > 0) {
    warnings.push({
      level: "warning",
      message: `有 ${expiringQualifications.count} 名患者资格将在 ${expiringQualifications.warning_period_days} 天内到期，需提醒及时续期`,
    });
  }
  if (historicalPatients.count > 0) {
    warnings.push({
      level: "info",
      message: `有 ${historicalPatients.count} 名患者仍在资格期内，可继续按历史待遇结算至资格期满`,
    });
  }
  if (protectedSettlements.count > 0) {
    warnings.push({
      level: "info",
      message: `有 ${protectedSettlements.count} 条已结算记录受政策保护，总计医保支付 ${protectedSettlements.summary.total_insurance_pay.toFixed(2)} 元，不得冲销`,
    });
  }

  res.json({
    code: 0,
    message: "政策调整预检完成",
    data: {
      summary,
      warnings,
      affected_new_applications: newApplications,
      affected_expiring_qualifications: expiringQualifications,
      affected_historical_patients: historicalPatients,
      protected_settlements: protectedSettlements,
    },
  });
});

module.exports = router;
