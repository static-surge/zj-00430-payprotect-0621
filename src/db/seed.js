const db = require("./index");
const dayjs = require("dayjs");

function seed() {
  const stmt = db.transaction(() => {
    db.exec(`DELETE FROM separate_payment_settlements;
            DELETE FROM annual_benefit_summary;
            DELETE FROM separate_payment_applications;
            DELETE FROM reimbursement_records;
            DELETE FROM prescriptions;
            DELETE FROM patient_diagnoses;
            DELETE FROM patients;
            DELETE FROM drug_benefit_rules;
            DELETE FROM drug_review_materials;
            DELETE FROM drug_institutions;
            DELETE FROM drug_indications;
            DELETE FROM drugs;
            DELETE FROM institutions;
            DELETE FROM sqlite_sequence;`);

    const insertInstitution = db.prepare(`
      INSERT INTO institutions (code, name, type, level, address, phone, status)
      VALUES (?, ?, ?, ?, ?, ?, 'active')
    `);

    insertInstitution.run(
      "H001",
      "浙江大学医学院附属第一医院",
      "hospital",
      "三级甲等",
      "杭州市庆春路79号",
      "0571-87236114",
    );
    insertInstitution.run(
      "H002",
      "浙江大学医学院附属第二医院",
      "hospital",
      "三级甲等",
      "杭州市解放路88号",
      "0571-87783777",
    );
    insertInstitution.run(
      "H003",
      "浙江省人民医院",
      "hospital",
      "三级甲等",
      "杭州市上塘路158号",
      "0571-85893333",
    );
    insertInstitution.run(
      "P001",
      "杭州美罗汇健康大药房",
      "pharmacy",
      "DTP药房",
      "杭州市建国北路603号",
      "0571-87295566",
    );
    insertInstitution.run(
      "P002",
      "益丰大药房（杭州旗舰店）",
      "pharmacy",
      "DTP药房",
      "杭州市延安路508号",
      "0571-85068899",
    );
    insertInstitution.run(
      "P003",
      "国药控股药房（杭州店）",
      "pharmacy",
      "DTP药房",
      "杭州市文三路453号",
      "0571-88862233",
    );

    const insertDrug = db.prepare(`
      INSERT INTO drugs (drug_code, drug_name, generic_name, spec, manufacturer, 
                        start_date, end_date, is_active, max_amount_per_year, 
                        max_times_per_year, payment_ratio, deductible, 
                        occupy_chronic_limit, chronic_limit_ratio)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `);

    const drug1Id = insertDrug.run(
      "DR001",
      "诺西那生钠注射液",
      "Nusinersen",
      "5ml:12mg",
      "百健（Biogen）",
      dayjs().subtract(1, "year").format("YYYY-MM-DD"),
      dayjs().add(2, "year").format("YYYY-MM-DD"),
      300000.0,
      12,
      0.8,
      0,
      0,
      1.0,
    ).lastInsertRowid;

    const drug2Id = insertDrug.run(
      "DR002",
      "利司扑兰口服溶液用散",
      "Risdiplam",
      "60mg/瓶",
      "罗氏（Roche）",
      dayjs().subtract(6, "month").format("YYYY-MM-DD"),
      dayjs().add(3, "year").format("YYYY-MM-DD"),
      450000.0,
      12,
      0.75,
      2000,
      1,
      0.5,
    ).lastInsertRowid;

    const drug3Id = insertDrug.run(
      "DR003",
      "阿加糖酶β注射液",
      "Agalsidase beta",
      "35mg/瓶",
      "赛诺菲（Sanofi）",
      dayjs().subtract(2, "year").format("YYYY-MM-DD"),
      dayjs().add(1, "year").format("YYYY-MM-DD"),
      500000.0,
      24,
      0.7,
      5000,
      1,
      1.0,
    ).lastInsertRowid;

    const drug4Id = insertDrug.run(
      "DR004",
      "依洛硫酸酯酶α注射液",
      "Elosulfase alfa",
      "5mg/5ml",
      "拜玛琳（BioMarin）",
      dayjs().subtract(3, "month").format("YYYY-MM-DD"),
      dayjs().add(2, "year").format("YYYY-MM-DD"),
      600000.0,
      52,
      0.65,
      10000,
      0,
      1.0,
    ).lastInsertRowid;

    const insertIndication = db.prepare(`
      INSERT INTO drug_indications (drug_id, disease_code, disease_name, icd_code, description)
      VALUES (?, ?, ?, ?, ?)
    `);

    insertIndication.run(
      drug1Id,
      "DIS001",
      "脊髓性肌萎缩症（SMA）",
      "G12.100",
      "5q脊髓性肌萎缩症",
    );
    insertIndication.run(
      drug2Id,
      "DIS001",
      "脊髓性肌萎缩症（SMA）",
      "G12.100",
      "2月龄及以上SMA患者",
    );
    insertIndication.run(
      drug3Id,
      "DIS002",
      "法布雷病（Fabry病）",
      "E75.201",
      "α-半乳糖苷酶A缺乏症",
    );
    insertIndication.run(
      drug4Id,
      "DIS003",
      "黏多糖贮积症IVA型",
      "E76.201",
      "Morquio A综合征",
    );

    const insertDrugInstitution = db.prepare(`
      INSERT INTO drug_institutions (drug_id, institution_id, start_date, end_date)
      VALUES (?, ?, ?, ?)
    `);

    const startDate = dayjs().subtract(1, "year").format("YYYY-MM-DD");
    const endDate = dayjs().add(2, "year").format("YYYY-MM-DD");

    insertDrugInstitution.run(drug1Id, 1, startDate, endDate);
    insertDrugInstitution.run(drug1Id, 2, startDate, endDate);
    insertDrugInstitution.run(drug1Id, 4, startDate, endDate);
    insertDrugInstitution.run(drug2Id, 1, startDate, endDate);
    insertDrugInstitution.run(drug2Id, 3, startDate, endDate);
    insertDrugInstitution.run(drug2Id, 5, startDate, endDate);
    insertDrugInstitution.run(drug3Id, 2, startDate, endDate);
    insertDrugInstitution.run(drug3Id, 6, startDate, endDate);
    insertDrugInstitution.run(drug4Id, 1, startDate, endDate);
    insertDrugInstitution.run(drug4Id, 4, startDate, endDate);

    const insertReviewMaterial = db.prepare(`
      INSERT INTO drug_review_materials (drug_id, material_name, material_type, is_required, description)
      VALUES (?, ?, ?, ?, ?)
    `);

    insertReviewMaterial.run(
      drug1Id,
      "基因检测报告",
      "diagnosis",
      1,
      "SMN1基因外显子7纯合缺失检测报告",
    );
    insertReviewMaterial.run(
      drug1Id,
      "临床诊断证明",
      "diagnosis",
      1,
      "三级医院神经内科临床诊断证明",
    );
    insertReviewMaterial.run(
      drug1Id,
      "处方单",
      "prescription",
      1,
      "具备资质医师开具的处方",
    );
    insertReviewMaterial.run(
      drug1Id,
      "身份证复印件",
      "identity",
      1,
      "患者本人身份证",
    );
    insertReviewMaterial.run(
      drug1Id,
      "社保卡复印件",
      "insurance",
      1,
      "有效社会保障卡",
    );
    insertReviewMaterial.run(
      drug2Id,
      "基因检测报告",
      "diagnosis",
      1,
      "SMN1基因致病性变异检测报告",
    );
    insertReviewMaterial.run(
      drug2Id,
      "临床诊断证明",
      "diagnosis",
      1,
      "三级医院神经内科诊断证明",
    );
    insertReviewMaterial.run(
      drug2Id,
      "处方单",
      "prescription",
      1,
      "具备资质医师处方",
    );
    insertReviewMaterial.run(drug2Id, "身份证", "identity", 1, "患者身份证明");
    insertReviewMaterial.run(drug2Id, "社保卡", "insurance", 1, "参保凭证");
    insertReviewMaterial.run(
      drug3Id,
      "酶活性检测报告",
      "diagnosis",
      1,
      "α-半乳糖苷酶A活性检测报告",
    );
    insertReviewMaterial.run(
      drug3Id,
      "基因检测报告",
      "diagnosis",
      1,
      "GLA基因检测报告",
    );
    insertReviewMaterial.run(
      drug3Id,
      "临床诊断证明",
      "diagnosis",
      1,
      "三级医院诊断证明",
    );
    insertReviewMaterial.run(
      drug4Id,
      "尿GAG检测报告",
      "diagnosis",
      1,
      "尿糖胺聚糖检测报告",
    );
    insertReviewMaterial.run(
      drug4Id,
      "酶活性检测报告",
      "diagnosis",
      1,
      "半乳糖胺-6-硫酸酯酶活性检测",
    );
    insertReviewMaterial.run(
      drug4Id,
      "临床诊断证明",
      "diagnosis",
      1,
      "三级医院诊断证明",
    );

    const insertBenefitRule = db.prepare(`
      INSERT INTO drug_benefit_rules (drug_id, rule_name, rule_type, rule_content, priority)
      VALUES (?, ?, ?, ?, ?)
    `);

    insertBenefitRule.run(
      drug1Id,
      "基本支付规则",
      "payment",
      "基金支付比例80%，个人自付20%",
      1,
    );
    insertBenefitRule.run(
      drug1Id,
      "年度限额",
      "limit",
      "年度最高支付限额30万元",
      2,
    );
    insertBenefitRule.run(
      drug1Id,
      "用药频次",
      "condition",
      "每4个月给药一次，每年不超过4次",
      3,
    );
    insertBenefitRule.run(
      drug2Id,
      "基本支付规则",
      "payment",
      "基金支付比例75%，先自付2000元起付线",
      1,
    );
    insertBenefitRule.run(
      drug2Id,
      "年度限额",
      "limit",
      "年度最高支付限额45万元",
      2,
    );
    insertBenefitRule.run(
      drug2Id,
      "慢性病限额占用",
      "condition",
      "占用普通慢性病限额的50%计入",
      3,
    );
    insertBenefitRule.run(
      drug3Id,
      "基本支付规则",
      "payment",
      "基金支付比例70%，起付线5000元",
      1,
    );
    insertBenefitRule.run(
      drug3Id,
      "年度限额",
      "limit",
      "年度最高支付限额50万元",
      2,
    );
    insertBenefitRule.run(
      drug3Id,
      "慢性病限额占用",
      "condition",
      "全额计入普通慢性病限额",
      3,
    );
    insertBenefitRule.run(
      drug4Id,
      "基本支付规则",
      "payment",
      "基金支付比例65%，起付线10000元",
      1,
    );
    insertBenefitRule.run(
      drug4Id,
      "年度限额",
      "limit",
      "年度最高支付限额60万元",
      2,
    );
    insertBenefitRule.run(
      drug4Id,
      "不占慢病限额",
      "condition",
      "不占用普通慢性病限额",
      3,
    );

    const insertPatient = db.prepare(`
      INSERT INTO patients (id_card, name, gender, birth_date, phone, 
                           insurance_type, insurance_status, insurance_area, 
                           chronic_diseases, chronic_limit_total, chronic_limit_used)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const patient1Id = insertPatient.run(
      "330102199001011234",
      "张三",
      "male",
      "1990-01-01",
      "13800138001",
      "职工医保",
      "insured",
      "杭州市",
      "脊髓性肌萎缩症",
      20000.0,
      5000.0,
    ).lastInsertRowid;

    const patient2Id = insertPatient.run(
      "330103198505152345",
      "李四",
      "female",
      "1985-05-15",
      "13900139002",
      "居民医保",
      "insured",
      "杭州市",
      "法布雷病,高血压",
      15000.0,
      3000.0,
    ).lastInsertRowid;

    const patient3Id = insertPatient.run(
      "330104201508203456",
      "王五",
      "male",
      "2015-08-20",
      "13700137003",
      "居民医保",
      "insured",
      "杭州市",
      "脊髓性肌萎缩症",
      18000.0,
      0,
    ).lastInsertRowid;

    const patient4Id = insertPatient.run(
      "330105201003104567",
      "赵六",
      "female",
      "2010-03-10",
      "13600136004",
      "居民医保",
      "insured",
      "杭州市",
      "黏多糖贮积症",
      25000.0,
      2000.0,
    ).lastInsertRowid;

    const patient5Id = insertPatient.run(
      "330106197812015678",
      "钱七",
      "male",
      "1978-12-01",
      "13500135005",
      "职工医保",
      "suspended",
      "杭州市",
      "",
      30000.0,
      10000.0,
    ).lastInsertRowid;

    const insertDiagnosis = db.prepare(`
      INSERT INTO patient_diagnoses (patient_id, disease_code, disease_name, icd_code, 
                                     diagnosis_date, diagnosis_hospital, diagnosis_doctor, is_confirmed)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1)
    `);

    const diag1Id = insertDiagnosis.run(
      patient1Id,
      "DIS001",
      "脊髓性肌萎缩症（SMA）",
      "G12.100",
      "2023-03-15",
      "浙江大学医学院附属第一医院",
      "陈医生",
    ).lastInsertRowid;

    const diag2Id = insertDiagnosis.run(
      patient2Id,
      "DIS002",
      "法布雷病（Fabry病）",
      "E75.201",
      "2022-08-20",
      "浙江大学医学院附属第二医院",
      "李医生",
    ).lastInsertRowid;

    const diag3Id = insertDiagnosis.run(
      patient3Id,
      "DIS001",
      "脊髓性肌萎缩症（SMA）",
      "G12.100",
      "2023-11-10",
      "浙江大学医学院附属第一医院",
      "陈医生",
    ).lastInsertRowid;

    const diag4Id = insertDiagnosis.run(
      patient4Id,
      "DIS003",
      "黏多糖贮积症IVA型",
      "E76.201",
      "2024-01-05",
      "浙江大学医学院附属第一医院",
      "王医生",
    ).lastInsertRowid;

    const insertPrescription = db.prepare(`
      INSERT INTO prescriptions (prescription_no, patient_id, drug_id, institution_id, 
                                  doctor_name, dosage, frequency, quantity, unit, 
                                  prescription_date, expire_date, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'valid')
    `);

    const pres1Id = insertPrescription.run(
      "RX2024060001",
      patient1Id,
      drug1Id,
      1,
      "陈医生",
      "12mg/次",
      "每4个月一次",
      1,
      "支",
      dayjs().subtract(10, "day").format("YYYY-MM-DD"),
      dayjs().add(20, "day").format("YYYY-MM-DD"),
    ).lastInsertRowid;

    const pres2Id = insertPrescription.run(
      "RX2024060002",
      patient2Id,
      drug3Id,
      2,
      "李医生",
      "35mg/次",
      "每2周一次",
      1,
      "瓶",
      dayjs().subtract(5, "day").format("YYYY-MM-DD"),
      dayjs().add(25, "day").format("YYYY-MM-DD"),
    ).lastInsertRowid;

    const pres3Id = insertPrescription.run(
      "RX2024060003",
      patient3Id,
      drug2Id,
      1,
      "陈医生",
      "5mg/次",
      "每日一次",
      1,
      "瓶",
      dayjs().subtract(3, "day").format("YYYY-MM-DD"),
      dayjs().add(27, "day").format("YYYY-MM-DD"),
    ).lastInsertRowid;

    const pres4Id = insertPrescription.run(
      "RX2024060004",
      patient4Id,
      drug4Id,
      1,
      "王医生",
      "5mg/次",
      "每周一次",
      1,
      "瓶",
      dayjs().subtract(7, "day").format("YYYY-MM-DD"),
      dayjs().add(23, "day").format("YYYY-MM-DD"),
    ).lastInsertRowid;

    const insertReimbursement = db.prepare(`
      INSERT INTO reimbursement_records (record_no, patient_id, drug_id, institution_id,
                                         total_amount, insurance_pay, self_pay, payment_type, settle_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertReimbursement.run(
      "REIM202401001",
      patient1Id,
      drug1Id,
      1,
      69700.0,
      55760.0,
      13940.0,
      "separate",
      dayjs().subtract(5, "month").format("YYYY-MM-DD"),
    );
    insertReimbursement.run(
      "REIM202402001",
      patient1Id,
      drug1Id,
      1,
      69700.0,
      55760.0,
      13940.0,
      "separate",
      dayjs().subtract(4, "month").format("YYYY-MM-DD"),
    );
    insertReimbursement.run(
      "REIM202403001",
      patient2Id,
      drug3Id,
      2,
      12500.0,
      5250.0,
      7250.0,
      "chronic",
      dayjs().subtract(3, "month").format("YYYY-MM-DD"),
    );
    insertReimbursement.run(
      "REIM202404001",
      patient2Id,
      drug3Id,
      2,
      12500.0,
      5250.0,
      7250.0,
      "chronic",
      dayjs().subtract(2, "month").format("YYYY-MM-DD"),
    );
    insertReimbursement.run(
      "REIM202405001",
      patient5Id,
      null,
      3,
      500.0,
      350.0,
      150.0,
      "normal",
      dayjs().subtract(1, "month").format("YYYY-MM-DD"),
    );

    const insertApplication = db.prepare(`
      INSERT INTO separate_payment_applications (apply_no, patient_id, drug_id, 
        prescription_id, diagnosis_id, apply_date, status, approve_date, 
        reject_reason, reviewer, review_opinion, effective_start_date, 
        effective_end_date, materials_submitted, is_occupy_chronic_limit)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const apply1Id = insertApplication.run(
      "APP2024060001",
      patient1Id,
      drug1Id,
      pres1Id,
      diag1Id,
      dayjs().subtract(8, "day").format("YYYY-MM-DD"),
      "approved",
      dayjs().subtract(6, "day").format("YYYY-MM-DD"),
      null,
      "审核员A",
      "材料齐全，符合条件，同意单独支付待遇",
      dayjs().subtract(6, "day").format("YYYY-MM-DD"),
      dayjs().add(1, "year").subtract(6, "day").format("YYYY-MM-DD"),
      "基因检测报告,临床诊断证明,处方单,身份证复印件,社保卡复印件",
      0,
    ).lastInsertRowid;

    insertApplication.run(
      "APP2024060002",
      patient2Id,
      drug3Id,
      pres2Id,
      diag2Id,
      dayjs().subtract(4, "day").format("YYYY-MM-DD"),
      "approved",
      dayjs().subtract(2, "day").format("YYYY-MM-DD"),
      null,
      "审核员B",
      "材料齐全，符合法布雷病单独支付条件",
      dayjs().subtract(2, "day").format("YYYY-MM-DD"),
      dayjs().add(1, "year").subtract(2, "day").format("YYYY-MM-DD"),
      "酶活性检测报告,基因检测报告,临床诊断证明",
      1,
    ).lastInsertRowid;

    insertApplication.run(
      "APP2024060003",
      patient3Id,
      drug2Id,
      pres3Id,
      diag3Id,
      dayjs().subtract(2, "day").format("YYYY-MM-DD"),
      "pending",
      null,
      null,
      null,
      null,
      null,
      null,
      "基因检测报告,临床诊断证明,处方单,身份证,社保卡",
      1,
    ).lastInsertRowid;

    insertApplication.run(
      "APP2024060004",
      patient4Id,
      drug4Id,
      pres4Id,
      diag4Id,
      dayjs().subtract(5, "day").format("YYYY-MM-DD"),
      "rejected",
      dayjs().subtract(3, "day").format("YYYY-MM-DD"),
      "缺少尿GAG检测报告原件，需补充完整材料",
      "审核员A",
      "材料不完整，退回补充",
      null,
      null,
      "临床诊断证明,酶活性检测报告,身份证,社保卡",
      0,
    ).lastInsertRowid;

    insertApplication.run(
      "APP2024060005",
      patient1Id,
      drug2Id,
      null,
      diag1Id,
      dayjs().subtract(1, "day").format("YYYY-MM-DD"),
      "pending",
      null,
      null,
      null,
      null,
      null,
      null,
      "基因检测报告,临床诊断证明,身份证,社保卡",
      1,
    ).lastInsertRowid;

    const insertSettlement = db.prepare(`
      INSERT INTO separate_payment_settlements (settle_no, application_id, patient_id, 
        drug_id, institution_id, prescription_id, settle_date, drug_spec, quantity, 
        unit_price, total_amount, deductible_amount, payment_base, insurance_pay, 
        self_pay, payment_ratio, occupy_chronic_amount, is_settled, settle_type, remark)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 'normal', ?)
    `);

    const settle1Id = insertSettlement.run(
      "SET2024060001",
      apply1Id,
      patient1Id,
      drug1Id,
      4,
      pres1Id,
      dayjs().subtract(1, "day").format("YYYY-MM-DD"),
      "5ml:12mg",
      1,
      69700.0,
      69700.0,
      0,
      69700.0,
      55760.0,
      13940.0,
      0.8,
      0,
      "首次单独支付结算，不占慢病限额",
    ).lastInsertRowid;

    const insertAnnualSummary = db.prepare(`
      INSERT INTO annual_benefit_summary (patient_id, drug_id, year, 
        total_amount, insurance_pay, self_pay, deductible_used, settle_count, chronic_occupied_amount)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    insertAnnualSummary.run(
      patient1Id,
      drug1Id,
      dayjs().year(),
      69700.0,
      55760.0,
      13940.0,
      0,
      1,
      0,
    );
    insertAnnualSummary.run(
      patient2Id,
      drug3Id,
      dayjs().year(),
      25000.0,
      10500.0,
      14500.0,
      0,
      2,
      25000.0,
    );

    console.log("种子数据插入完成");
    console.log("  机构:", 6, "家");
    console.log("  药品:", 4, "种");
    console.log("  患者:", 5, "人");
    console.log("  申请:", 5, "条（2条已通过、2条待审核、1条已退回）");
    console.log("  结算记录:", 1, "条");
  });

  stmt();
}

seed();

module.exports = { seed };
