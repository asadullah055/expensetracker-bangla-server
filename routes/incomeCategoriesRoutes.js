const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const {
  addIncomeCategory,
  getAllIncomeCategory,
  getIncomeCategoriesByType,
  editIncomeCategory,
  removeIncomeCategory,
} = require("../controllers/incomeCategoryController");



const router = express.Router();
router.post("/add", protect, addIncomeCategory);
router.get("/get", protect, getAllIncomeCategory);
router.get("/get/:type", protect, getIncomeCategoriesByType);
router.put("/:id", protect, editIncomeCategory);
router.delete("/:id", protect, removeIncomeCategory);

module.exports = router;
