const ExpenseCategory = require("../models/ExpenseCategories");
const Expense = require("../models/Expense");
const { categoryController } = require("../utils/ledgerCategories");

const { add, list, edit, remove } = categoryController(ExpenseCategory, Expense, "expenseTypeId");

module.exports = {
  addExpenseCategory: add,
  getAllExpenseCategory: list,
  getExpenseCategoriesByType: list,
  editExpenseCategory: edit,
  removeExpenseCategory: remove,
};
