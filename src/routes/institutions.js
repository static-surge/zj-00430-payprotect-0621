const express = require("express");
const router = express.Router();
const db = require("../db");

router.get("/", (req, res) => {
  const { page = 1, pageSize = 10, keyword, type, status } = req.query;
  const offset = (page - 1) * pageSize;

  let whereClause = "WHERE 1=1";
  const params = [];

  if (keyword) {
    whereClause += " AND (name LIKE ? OR code LIKE ?)";
    params.push(`%${keyword}%`, `%${keyword}%`);
  }

  if (type) {
    whereClause += " AND type = ?";
    params.push(type);
  }

  if (status) {
    whereClause += " AND status = ?";
    params.push(status);
  }

  const total = db
    .prepare(`SELECT COUNT(*) as count FROM institutions ${whereClause}`)
    .get(...params).count;

  const institutions = db
    .prepare(
      `
    SELECT * FROM institutions ${whereClause}
    ORDER BY created_at DESC LIMIT ? OFFSET ?
  `,
    )
    .all(...params, parseInt(pageSize), parseInt(offset));

  res.json({
    code: 0,
    message: "success",
    data: {
      list: institutions,
      total,
      page: parseInt(page),
      pageSize: parseInt(pageSize),
    },
  });
});

router.get("/:id", (req, res) => {
  const institution = db
    .prepare("SELECT * FROM institutions WHERE id = ?")
    .get(req.params.id);

  if (!institution) {
    return res.json({ code: 404, message: "机构不存在", data: null });
  }

  res.json({ code: 0, message: "success", data: institution });
});

router.post("/", (req, res) => {
  const { code, name, type, level, address, phone } = req.body;

  try {
    const result = db
      .prepare(
        `
      INSERT INTO institutions (code, name, type, level, address, phone)
      VALUES (?, ?, ?, ?, ?, ?)
    `,
      )
      .run(code, name, type, level, address, phone);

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
  const { name, type, level, address, phone, status } = req.body;

  const result = db
    .prepare(
      `
    UPDATE institutions SET 
      name = ?, type = ?, level = ?, address = ?, phone = ?, status = ?,
      updated_at = CURRENT_TIMESTAMP
    WHERE id = ?
  `,
    )
    .run(name, type, level, address, phone, status, req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 404, message: "机构不存在", data: null });
  }

  res.json({ code: 0, message: "更新成功", data: null });
});

router.delete("/:id", (req, res) => {
  const result = db
    .prepare("DELETE FROM institutions WHERE id = ?")
    .run(req.params.id);

  if (result.changes === 0) {
    return res.json({ code: 404, message: "机构不存在", data: null });
  }

  res.json({ code: 0, message: "删除成功", data: null });
});

module.exports = router;
