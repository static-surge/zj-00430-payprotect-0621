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

const tableExists = db
  .prepare(
    "SELECT name FROM sqlite_master WHERE type='table' AND name='annual_benefit_summary'",
  )
  .get();

if (tableExists) {
  const cols = db
    .prepare("PRAGMA table_info(annual_benefit_summary)")
    .all()
    .map((c) => c.name);

  if (!cols.includes("deductible_used")) {
    db.exec(
      `ALTER TABLE annual_benefit_summary ADD COLUMN deductible_used DECIMAL(12,2) DEFAULT 0;`,
    );
    console.log(
      "[DB Migration] 已添加 deductible_used 字段至 annual_benefit_summary",
    );
  }
}

module.exports = db;
