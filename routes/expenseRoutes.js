const express = require("express");

const { protect } = require("../middleware/authMiddleware");
const {
  addExpense,
  getAllExpense,
  downloadExpenseExcel,
  updateExpense,
  deleteExpense,
} = require("../controllers/expanseController");
const router = express.Router();
router.post("/add", protect, addExpense);
router.get("/get", protect, getAllExpense);
router.get("/downloadexcel", protect, downloadExpenseExcel);
router.put("/:id", protect, updateExpense);
router.delete("/:id", protect, deleteExpense);

module.exports = router;
