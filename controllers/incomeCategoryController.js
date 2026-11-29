const IncomeCategory = require("../models/IncomeCategory");
const Income = require("../models/Income");
const { categoryController } = require("../utils/ledgerCategories");

const { add, list, edit, remove } = categoryController(IncomeCategory, Income, "incomeTypeId");

module.exports = {
  addIncomeCategory: add,
  getAllIncomeCategory: list,
  getIncomeCategoriesByType: list,
  editIncomeCategory: edit,
  removeIncomeCategory: remove,
};
