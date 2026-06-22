const express = require("express");
const cors = require("cors");
const db = require("./db");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  res.json({
    code: 0,
    message: "罕见病药品单独支付服务端系统",
    version: "1.0.0",
    endpoints: {
      drugs: "/api/drugs",
      institutions: "/api/institutions",
      patients: "/api/patients",
      applications: "/api/applications",
      settlements: "/api/settlements",
      statistics: "/api/statistics",
      policy_preview: "/api/policy-preview",
    },
  });
});

app.get("/api/health", (req, res) => {
  try {
    db.prepare("SELECT 1").get();
    res.json({
      code: 0,
      message: "服务正常",
      data: { status: "ok", db: "connected" },
    });
  } catch (err) {
    res.json({
      code: 500,
      message: "服务异常",
      data: { status: "error", error: err.message },
    });
  }
});

app.use("/api/drugs", require("./routes/drugs"));
app.use("/api/institutions", require("./routes/institutions"));
app.use("/api/patients", require("./routes/patients"));
app.use("/api/applications", require("./routes/applications"));
app.use("/api/settlements", require("./routes/settlements"));
app.use("/api/statistics", require("./routes/statistics"));
app.use("/api/policy-preview", require("./routes/policy-preview"));

app.use((err, req, res, next) => {
  console.error("Server Error:", err);
  res.status(500).json({
    code: 500,
    message: "服务器内部错误",
    error: err.message,
  });
});

app.use((req, res) => {
  res.status(404).json({
    code: 404,
    message: "接口不存在",
    path: req.path,
  });
});

app.listen(PORT, () => {
  console.log("=".repeat(60));
  console.log("  罕见病药品单独支付服务端系统");
  console.log("  Rare Drug Separate Payment System");
  console.log("=".repeat(60));
  console.log(`  服务地址: http://localhost:${PORT}`);
  console.log(`  API 路径: http://localhost:${PORT}/api`);
  console.log(`  健康检查: http://localhost:${PORT}/api/health`);
  console.log("=".repeat(60));
  console.log("  主要模块:");
  console.log("  · 药品管理     - /api/drugs");
  console.log("  · 机构管理     - /api/institutions");
  console.log("  · 患者管理     - /api/patients");
  console.log("  · 申请审核     - /api/applications");
  console.log("  · 购药结算     - /api/settlements");
  console.log("  · 统计分析     - /api/statistics");
  console.log("  · 政策调整预检 - /api/policy-preview");
  console.log("=".repeat(60));
});

module.exports = app;
