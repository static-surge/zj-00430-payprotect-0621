const Database = require("better-sqlite3");
const path = require("path");
const fs = require("fs");

const dbDir = path.join(__dirname, "..", "..", "data");
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}

const dbPath = path.join(dbDir, "rare_drug.db");
const db = new Database(dbPath);

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

const initSQL = `
CREATE TABLE IF NOT EXISTS institutions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('hospital', 'pharmacy')),
  level TEXT,
  address TEXT,
  phone TEXT,
  status TEXT DEFAULT 'active' CHECK(status IN ('active', 'inactive')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS drugs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drug_code TEXT UNIQUE NOT NULL,
  drug_name TEXT NOT NULL,
  generic_name TEXT,
  spec TEXT,
  manufacturer TEXT,
  category TEXT DEFAULT 'rare_disease',
  start_date DATE NOT NULL,
  end_date DATE,
  is_active INTEGER DEFAULT 1,
  suspension_reason TEXT,
  suspension_date DATE,
  resume_date DATE,
  max_amount_per_year DECIMAL(12,2),
  max_times_per_year INTEGER,
  payment_ratio DECIMAL(5,4),
  deductible DECIMAL(12,2),
  occupy_chronic_limit INTEGER DEFAULT 0,
  chronic_limit_ratio DECIMAL(5,4) DEFAULT 1.0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS drug_indications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drug_id INTEGER NOT NULL,
  disease_code TEXT NOT NULL,
  disease_name TEXT NOT NULL,
  icd_code TEXT,
  description TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (drug_id) REFERENCES drugs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS drug_institutions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drug_id INTEGER NOT NULL,
  institution_id INTEGER NOT NULL,
  start_date DATE,
  end_date DATE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (drug_id) REFERENCES drugs(id) ON DELETE CASCADE,
  FOREIGN KEY (institution_id) REFERENCES institutions(id) ON DELETE CASCADE,
  UNIQUE(drug_id, institution_id)
);

CREATE TABLE IF NOT EXISTS drug_review_materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drug_id INTEGER NOT NULL,
  material_name TEXT NOT NULL,
  material_type TEXT,
  is_required INTEGER DEFAULT 1,
  description TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (drug_id) REFERENCES drugs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS drug_benefit_rules (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  drug_id INTEGER NOT NULL,
  rule_name TEXT NOT NULL,
  rule_type TEXT NOT NULL CHECK(rule_type IN ('payment', 'limit', 'condition')),
  rule_content TEXT NOT NULL,
  priority INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (drug_id) REFERENCES drugs(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  id_card TEXT UNIQUE NOT NULL,
  name TEXT NOT NULL,
  gender TEXT CHECK(gender IN ('male', 'female')),
  birth_date DATE,
  phone TEXT,
  insurance_type TEXT NOT NULL,
  insurance_status TEXT DEFAULT 'insured' CHECK(insurance_status IN ('insured', 'suspended', 'terminated')),
  insurance_area TEXT,
  chronic_diseases TEXT,
  chronic_limit_total DECIMAL(12,2),
  chronic_limit_used DECIMAL(12,2) DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS patient_diagnoses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL,
  disease_code TEXT NOT NULL,
  disease_name TEXT NOT NULL,
  icd_code TEXT,
  diagnosis_date DATE,
  diagnosis_hospital TEXT,
  diagnosis_doctor TEXT,
  is_confirmed INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS prescriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prescription_no TEXT UNIQUE NOT NULL,
  patient_id INTEGER NOT NULL,
  drug_id INTEGER NOT NULL,
  institution_id INTEGER,
  doctor_name TEXT,
  dosage TEXT,
  frequency TEXT,
  quantity INTEGER,
  unit TEXT,
  prescription_date DATE,
  expire_date DATE,
  status TEXT DEFAULT 'valid' CHECK(status IN ('valid', 'used', 'expired', 'revoked')),
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (patient_id) REFERENCES patients(id),
  FOREIGN KEY (drug_id) REFERENCES drugs(id),
  FOREIGN KEY (institution_id) REFERENCES institutions(id)
);

CREATE TABLE IF NOT EXISTS reimbursement_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_no TEXT UNIQUE NOT NULL,
  patient_id INTEGER NOT NULL,
  drug_id INTEGER,
  institution_id INTEGER,
  total_amount DECIMAL(12,2) NOT NULL,
  insurance_pay DECIMAL(12,2) DEFAULT 0,
  self_pay DECIMAL(12,2) DEFAULT 0,
  payment_type TEXT DEFAULT 'normal' CHECK(payment_type IN ('normal', 'chronic', 'separate', 'other')),
  settle_date DATE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (patient_id) REFERENCES patients(id),
  FOREIGN KEY (drug_id) REFERENCES drugs(id),
  FOREIGN KEY (institution_id) REFERENCES institutions(id)
);

CREATE TABLE IF NOT EXISTS separate_payment_applications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  apply_no TEXT UNIQUE NOT NULL,
  patient_id INTEGER NOT NULL,
  drug_id INTEGER NOT NULL,
  prescription_id INTEGER,
  diagnosis_id INTEGER,
  apply_date DATE NOT NULL,
  status TEXT DEFAULT 'pending' CHECK(status IN ('pending', 'approved', 'rejected', 'expired', 'revoked')),
  approve_date DATE,
  reject_reason TEXT,
  reviewer TEXT,
  review_opinion TEXT,
  effective_start_date DATE,
  effective_end_date DATE,
  materials_submitted TEXT,
  is_occupy_chronic_limit INTEGER DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (patient_id) REFERENCES patients(id),
  FOREIGN KEY (drug_id) REFERENCES drugs(id),
  FOREIGN KEY (prescription_id) REFERENCES prescriptions(id),
  FOREIGN KEY (diagnosis_id) REFERENCES patient_diagnoses(id)
);

CREATE TABLE IF NOT EXISTS separate_payment_settlements (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  settle_no TEXT UNIQUE NOT NULL,
  application_id INTEGER NOT NULL,
  patient_id INTEGER NOT NULL,
  drug_id INTEGER NOT NULL,
  institution_id INTEGER,
  prescription_id INTEGER,
  settle_date DATE NOT NULL,
  drug_spec TEXT,
  quantity DECIMAL(10,2) NOT NULL,
  unit_price DECIMAL(12,2) NOT NULL,
  total_amount DECIMAL(12,2) NOT NULL,
  deductible_amount DECIMAL(12,2) DEFAULT 0,
  payment_base DECIMAL(12,2) DEFAULT 0,
  insurance_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
  self_pay DECIMAL(12,2) NOT NULL DEFAULT 0,
  payment_ratio DECIMAL(5,4),
  occupy_chronic_amount DECIMAL(12,2) DEFAULT 0,
  is_settled INTEGER DEFAULT 1,
  settle_type TEXT DEFAULT 'normal' CHECK(settle_type IN ('normal', 'refund', 'adjust')),
  original_settle_id INTEGER,
  remark TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (application_id) REFERENCES separate_payment_applications(id),
  FOREIGN KEY (patient_id) REFERENCES patients(id),
  FOREIGN KEY (drug_id) REFERENCES drugs(id),
  FOREIGN KEY (institution_id) REFERENCES institutions(id),
  FOREIGN KEY (prescription_id) REFERENCES prescriptions(id),
  FOREIGN KEY (original_settle_id) REFERENCES separate_payment_settlements(id)
);

CREATE TABLE IF NOT EXISTS annual_benefit_summary (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL,
  drug_id INTEGER NOT NULL,
  year INTEGER NOT NULL,
  total_amount DECIMAL(12,2) DEFAULT 0,
  insurance_pay DECIMAL(12,2) DEFAULT 0,
  self_pay DECIMAL(12,2) DEFAULT 0,
  deductible_used DECIMAL(12,2) DEFAULT 0,
  settle_count INTEGER DEFAULT 0,
  chronic_occupied_amount DECIMAL(12,2) DEFAULT 0,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(patient_id, drug_id, year),
  FOREIGN KEY (patient_id) REFERENCES patients(id),
  FOREIGN KEY (drug_id) REFERENCES drugs(id)
);

CREATE INDEX IF NOT EXISTS idx_drugs_active ON drugs(is_active, start_date, end_date);
CREATE INDEX IF NOT EXISTS idx_drug_indications_drug ON drug_indications(drug_id);
CREATE INDEX IF NOT EXISTS idx_drug_institutions_drug ON drug_institutions(drug_id);
CREATE INDEX IF NOT EXISTS idx_applications_patient ON separate_payment_applications(patient_id);
CREATE INDEX IF NOT EXISTS idx_applications_status ON separate_payment_applications(status);
CREATE INDEX IF NOT EXISTS idx_settlements_application ON separate_payment_settlements(application_id);
CREATE INDEX IF NOT EXISTS idx_settlements_patient ON separate_payment_settlements(patient_id);
CREATE INDEX IF NOT EXISTS idx_settlements_date ON separate_payment_settlements(settle_date);
CREATE INDEX IF NOT EXISTS idx_reimbursement_patient ON reimbursement_records(patient_id);
`;

db.exec(initSQL);

console.log("数据库初始化完成");
console.log("数据库路径:", dbPath);

module.exports = db;
