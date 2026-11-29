const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const {
  addExpenseCategory,
  getAllExpenseCategory,
  getExpenseCategoriesByType,
  editExpenseCategory,
  removeExpenseCategory,
} = require("../controllers/expenseCategoryController");


const router = express.Router();
router.post("/add", protect, addExpenseCategory);
router.get("/get", protect, getAllExpenseCategory);
router.get("/get/:type", protect, getExpenseCategoriesByType);
router.put("/:id", protect, editExpenseCategory);
router.delete("/:id", protect, removeExpenseCategory);

module.exports = router;
