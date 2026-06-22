const db = require("../db");
const dayjs = require("dayjs");

const RULE_VERSION = "1.0.0";

const eligibilityRules = {
  validatePatient(patientId) {
    const errors = [];
    const warnings = [];

    const patient = db.prepare("SELECT * FROM patients WHERE id = ?").get(patientId);
    if (!patient) {
      errors.push("患者不存在");
      return { valid: false, errors, warnings, patient: null };
    }

    if (patient.insurance_status !== "insured") {
      errors.push("患者参保状态异常：" + patient.insurance_status);
    }

    return { valid: errors.length === 0, errors, warnings, patient };
  },

  validateDrug(drugId, checkDate = null) {
    const errors = [];
    const warnings = [];
    const today = checkDate || dayjs().format("YYYY-MM-DD");

    const drug = db.prepare("SELECT * FROM drugs WHERE id = ?").get(drugId);
    if (!drug) {
      errors.push("药品不存在");
      return { valid: false, errors, warnings, drug: null };
    }

    if (!drug.is_active) {
      errors.push("药品已暂停使用，原因：" + (drug.suspension_reason || "未知"));
    }
    if (drug.start_date && drug.start_date > today) {
      errors.push("药品单独支付尚未生效，生效日期：" + drug.start_date);
    }
    if (drug.end_date && drug.end_date < today) {
      errors.push("药品单独支付已过期，截止日期：" + drug.end_date);
    }

    return { valid: errors.length === 0, errors, warnings, drug };
  },

  validateDiagnosis(patientId, diagnosisId, drugId) {
    const errors = [];
    const warnings = [];

    if (!diagnosisId) {
      errors.push("缺少诊断信息");
      return { valid: false, errors, warnings, diagnosis: null };
    }

    const diagnosis = db
      .prepare("SELECT * FROM patient_diagnoses WHERE id = ? AND patient_id = ?")
      .get(diagnosisId, patientId);

    if (!diagnosis) {
      errors.push("诊断记录不存在");
      return { valid: false, errors, warnings, diagnosis: null };
    }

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

    return { valid: errors.length === 0, errors, warnings, diagnosis };
  },

  validatePrescription(patientId, prescriptionId, drugId) {
    const errors = [];
    const warnings = [];
    const today = dayjs().format("YYYY-MM-DD");

    if (!prescriptionId) {
      return { valid: true, errors, warnings, prescription: null };
    }

    const prescription = db
      .prepare("SELECT * FROM prescriptions WHERE id = ? AND patient_id = ?")
      .get(prescriptionId, patientId);

    if (!prescription) {
      errors.push("处方不存在");
      return { valid: false, errors, warnings, prescription: null };
    }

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

    return { valid: errors.length === 0, errors, warnings, prescription };
  },

  checkExistingQualification(patientId, drugId, checkDate = null) {
    const warnings = [];
    const today = checkDate || dayjs().format("YYYY-MM-DD");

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

    return { warnings, existing: existingApproved };
  },

  checkHistoricalReimbursement(patientId, drugId) {
    const warnings = [];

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

    return { warnings, historyCount: historyRecords.cnt };
  },

  checkDrugInstitution(drugId, institutionId) {
    const warnings = [];

    if (!institutionId) {
      return { warnings, isQualified: true };
    }

    const drugInst = db
      .prepare(
        "SELECT * FROM drug_institutions WHERE drug_id = ? AND institution_id = ?",
      )
      .get(drugId, institutionId);

    if (!drugInst) {
      warnings.push("机构不在该药品定点机构范围内");
      return { warnings, isQualified: false };
    }

    return { warnings, isQualified: true };
  },

  validateApplication(patientId, drugId, diagnosisId, prescriptionId) {
    const result = {
      valid: false,
      errors: [],
      warnings: [],
      patient: null,
      drug: null,
      diagnosis: null,
      prescription: null,
    };

    const patientResult = this.validatePatient(patientId);
    result.errors.push(...patientResult.errors);
    result.warnings.push(...patientResult.warnings);
    result.patient = patientResult.patient;

    if (patientResult.valid && patientResult.patient) {
      const drugResult = this.validateDrug(drugId);
      result.errors.push(...drugResult.errors);
      result.warnings.push(...drugResult.warnings);
      result.drug = drugResult.drug;

      if (drugResult.valid && drugResult.drug) {
        const diagnosisResult = this.validateDiagnosis(patientId, diagnosisId, drugId);
        result.errors.push(...diagnosisResult.errors);
        result.warnings.push(...diagnosisResult.warnings);
        result.diagnosis = diagnosisResult.diagnosis;

        const prescriptionResult = this.validatePrescription(patientId, prescriptionId, drugId);
        result.errors.push(...prescriptionResult.errors);
        result.warnings.push(...prescriptionResult.warnings);
        result.prescription = prescriptionResult.prescription;

        const qualificationResult = this.checkExistingQualification(patientId, drugId);
        result.warnings.push(...qualificationResult.warnings);

        const historyResult = this.checkHistoricalReimbursement(patientId, drugId);
        result.warnings.push(...historyResult.warnings);

        const yearLimitResult = limitRules.checkYearLimitApproaching(patientId, drugId, result.drug);
        result.warnings.push(...yearLimitResult.warnings);
      }
    }

    result.valid = result.errors.length === 0;
    return result;
  },
};

const benefitRules = {
  calculate(drug, totalAmount, yearStats, patientChronic) {
    const yearUsedAmount = yearStats?.total_amount || 0;
    const yearUsedCount = yearStats?.cnt || 0;
    const yearUsedDeductible = yearStats?.deductible_used || 0;
    const patientChronicLimit = patientChronic?.total || 0;
    const patientChronicUsed = patientChronic?.used || 0;

    const result = {
      total_amount: totalAmount,
      deductible_amount: 0,
      deductible_used_before: yearUsedDeductible,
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
      const usedDed = yearUsedDeductible;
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
  },
};

const limitRules = {
  getYearStats(applicationId, settleDate = null) {
    const date = settleDate || dayjs();
    const yearStart = dayjs(date).startOf("year").format("YYYY-MM-DD");
    const yearEnd = dayjs(date).endOf("year").format("YYYY-MM-DD");

    const stats = db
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
      .get(applicationId, yearStart, yearEnd);

    return stats;
  },

  checkYearLimitApproaching(patientId, drugId, drug) {
    const warnings = [];

    if (!drug?.max_amount_per_year) {
      return { warnings };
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
      yearSettlements.total_amount &&
      yearSettlements.total_amount >= drug.max_amount_per_year
    ) {
      warnings.push("本年度该药品费用已达年度限额");
    }

    return { warnings, yearSettlements };
  },

  getYearLimitInfo(application, yearStats, totalAmount = 0) {
    const drug = application;
    const yearUsedAmount = yearStats?.total_amount || 0;
    const yearUsedCount = yearStats?.cnt || 0;

    return {
      max_amount: drug.max_amount_per_year,
      max_times: drug.max_times_per_year,
      remaining_amount: Math.max(
        0,
        (drug.max_amount_per_year || Infinity) - yearUsedAmount - totalAmount,
      ),
      remaining_times: Math.max(
        0,
        (drug.max_times_per_year || Infinity) - yearUsedCount - 1,
      ),
    };
  },

  getDeductibleInfo(drug, yearStats) {
    const deductibleUsed = yearStats?.deductible_used || 0;
    const deductibleTotal = drug.deductible || 0;

    return {
      used: deductibleUsed,
      total: deductibleTotal,
      remaining_before: Math.max(0, deductibleTotal - deductibleUsed),
    };
  },

  updateAnnualSummary(patientId, drugId, year, benefit, isReverse = false) {
    const multiplier = isReverse ? -1 : 1;

    const existingSummary = db
      .prepare(
        "SELECT id FROM annual_benefit_summary WHERE patient_id = ? AND drug_id = ? AND year = ?",
      )
      .get(patientId, drugId, year);

    if (existingSummary) {
      db.prepare(
        `
        UPDATE annual_benefit_summary SET
          total_amount = total_amount + ?,
          insurance_pay = insurance_pay + ?,
          self_pay = self_pay + ?,
          deductible_used = MAX(0, deductible_used + ?),
          settle_count = settle_count + ?,
          chronic_occupied_amount = chronic_occupied_amount + ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(
        benefit.total_amount * multiplier,
        benefit.insurance_pay * multiplier,
        benefit.self_pay * multiplier,
        benefit.deductible_amount * multiplier,
        multiplier,
        benefit.occupy_chronic_amount * multiplier,
        existingSummary.id,
      );
    } else if (!isReverse) {
      db.prepare(
        `
        INSERT INTO annual_benefit_summary (
          patient_id, drug_id, year, total_amount, insurance_pay,
          self_pay, deductible_used, settle_count, chronic_occupied_amount
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
      `,
      ).run(
        patientId,
        drugId,
        year,
        benefit.total_amount,
        benefit.insurance_pay,
        benefit.self_pay,
        benefit.deductible_amount,
        benefit.occupy_chronic_amount,
      );
    }
  },

  updateChronicLimit(patientId, amount, isReverse = false) {
    if (!amount || amount === 0) return;

    const multiplier = isReverse ? -1 : 1;

    if (isReverse) {
      db.prepare(
        `
        UPDATE patients SET 
          chronic_limit_used = MAX(0, chronic_limit_used - ?),
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(amount, patientId);
    } else {
      db.prepare(
        `
        UPDATE patients SET 
          chronic_limit_used = chronic_limit_used + ?,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
      `,
      ).run(amount, patientId);
    }
  },
};

const settlementRules = {
  validateApplicationStatus(application, settleDate = null) {
    const errors = [];
    const warnings = [];
    const settleDt = settleDate || dayjs().format("YYYY-MM-DD");

    if (!application) {
      errors.push("申请记录不存在");
      return { valid: false, errors, warnings };
    }

    if (application.status !== "approved") {
      errors.push("申请状态不是已通过，当前状态：" + application.status);
    }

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

    if (application.insurance_status && application.insurance_status !== "insured") {
      warnings.push("患者参保状态：" + application.insurance_status);
    }

    return { valid: errors.length === 0, errors, warnings };
  },

  validateSettlement(applicationId, institutionId, settleDate) {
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

    const statusResult = this.validateApplicationStatus(application, settleDate);
    errors.push(...statusResult.errors);
    warnings.push(...statusResult.warnings);

    const drugResult = eligibilityRules.validateDrug(application.drug_id, settleDate);
    errors.push(...drugResult.errors);
    warnings.push(...drugResult.warnings);

    if (institutionId) {
      const instResult = eligibilityRules.checkDrugInstitution(application.drug_id, institutionId);
      warnings.push(...instResult.warnings);
    }

    return {
      valid: errors.length === 0,
      errors,
      warnings,
      application,
    };
  },

  calculate(applicationId, quantity, unitPrice, institutionId, settleDate) {
    const validation = this.validateSettlement(applicationId, institutionId, settleDate);

    if (!validation.valid) {
      return {
        valid: false,
        errors: validation.errors,
        warnings: validation.warnings,
        benefit: null,
        yearStats: null,
        yearLimit: null,
        deductible: null,
      };
    }

    const app = validation.application;
    const totalAmount = parseFloat((quantity * unitPrice).toFixed(2));

    const yearStats = limitRules.getYearStats(applicationId, settleDate);

    const benefit = benefitRules.calculate(
      app,
      totalAmount,
      yearStats,
      {
        total: app.chronic_limit_total || 0,
        used: app.chronic_limit_used || 0,
      },
    );

    const yearLimit = limitRules.getYearLimitInfo(app, yearStats, totalAmount);
    const deductible = limitRules.getDeductibleInfo(app, yearStats);

    return {
      valid: true,
      errors: [],
      warnings: [...validation.warnings, ...benefit.warnings],
      benefit,
      yearStats,
      yearLimit,
      deductible,
      application: app,
      total_amount: totalAmount,
    };
  },
};

const reversalRules = {
  validateOriginalSettlement(settlementId) {
    const errors = [];
    const warnings = [];

    const original = db
      .prepare(
        "SELECT * FROM separate_payment_settlements WHERE id = ? AND is_settled = 1",
      )
      .get(settlementId);

    if (!original) {
      errors.push("结算记录不存在或已冲销");
      return { valid: false, errors, warnings, original: null };
    }

    if (original.settle_type !== "normal") {
      errors.push("只有正常结算记录才能冲销");
      return { valid: false, errors, warnings, original: null };
    }

    return { valid: true, errors, warnings, original };
  },

  getProtectedSettlements(drugId, proposedChanges = {}, today = null) {
    const checkDate = today || dayjs().format("YYYY-MM-DD");
    const { end_date: newEndDate, start_date: newStartDate } = proposedChanges;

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

      if (proposedChanges.payment_ratio !== undefined && proposedChanges.payment_ratio !== null) {
        protections.push({
          type: "payment_ratio",
          severity: "info",
          message: `待遇比例调整不影响已结算记录，该记录按 ${(settle.payment_ratio * 100).toFixed(1)}% 比例已完成支付`,
        });
      }

      if (proposedChanges.max_amount_per_year !== undefined && proposedChanges.max_amount_per_year !== null) {
        protections.push({
          type: "max_amount",
          severity: "info",
          message: `年度限额调整不影响已结算记录，该记录费用 ${settle.total_amount.toFixed(2)} 元已计入原年度限额`,
        });
      }

      if (proposedChanges.institution_ids && Array.isArray(proposedChanges.institution_ids)) {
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
  },

  canBeReversed(settlementId) {
    const validation = this.validateOriginalSettlement(settlementId);
    return validation.valid;
  },

  createReversalData(original, refundDate, reason) {
    return {
      settle_type: "refund",
      original_settle_id: original.id,
      remark: "冲销：" + (reason || "政策调整") + "；原结算号：" + original.settle_no,
      quantity: -original.quantity,
      total_amount: -original.total_amount,
      deductible_amount: -original.deductible_amount,
      payment_base: -original.payment_base,
      insurance_pay: -original.insurance_pay,
      self_pay: -original.self_pay,
      occupy_chronic_amount: -original.occupy_chronic_amount,
      settle_date: refundDate,
    };
  },
};

module.exports = {
  RULE_VERSION,
  eligibilityRules,
  benefitRules,
  limitRules,
  settlementRules,
  reversalRules,
};
