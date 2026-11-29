const Income = require("../models/Income");
const Expense = require("../models/Expense");
const IncomeCategory = require("../models/IncomeCategory");
const ExpenseCategory = require("../models/ExpenseCategories");
const { ledgerCategoryType, legacyCategoryTypes } = require("./ledgerFields");

const asCategoryId = (field) => ({ $convert: { input: `$${field}`, to: "objectId", onError: null, onNull: null } });
const dhakaDate = (format) => ({
  $dateToString: {
    format,
    date: { $convert: { input: "$date", to: "date", onError: null, onNull: null } },
    timezone: "Asia/Dhaka",
  },
});

const lookupCategory = (Category, localField, as, workspaceId) => ({
  $lookup: {
    from: Category.collection.name,
    localField,
    foreignField: "_id",
    as,
    pipeline: [
      { $match: { type: { $in: [ledgerCategoryType(workspaceId), ...legacyCategoryTypes] } } },
      { $project: { _id: 0, category: 1 } },
    ],
  },
});

const readCategoryName = (field) => ({ $ifNull: [{ $arrayElemAt: [`$${field}.category`, 0] }, null] });

const accountingScope = (scope, opening) => opening
  ? { ...scope, $expr: { $gte: [dhakaDate("%Y-%m-%d"), opening.date] } }
  : scope;

const totalsByMonthAndCategory = (Transaction, Category, categoryField, scope) => Transaction.aggregate([
  { $match: scope },
  {
    $group: {
      _id: { month: dhakaDate("%Y-%m"), categoryId: asCategoryId(categoryField) },
      total: { $sum: "$amount" },
    },
  },
  lookupCategory(Category, "_id.categoryId", "categories", scope.workspaceId),
  {
    $group: {
      _id: { month: "$_id.month", category: readCategoryName("categories") },
      total: { $sum: "$total" },
    },
  },
  { $sort: { total: -1, "_id.category": 1 } },
]);

const getLedgerTotals = async (scope, opening) => {
  const [incomeByCategory, expenseByCategory] = await Promise.all([
    totalsByMonthAndCategory(Income, IncomeCategory, "incomeTypeId", scope),
    totalsByMonthAndCategory(Expense, ExpenseCategory, "expenseTypeId", scope),
  ]);
  const totalIncome = incomeByCategory.reduce((sum, { total }) => sum + total, 0);
  const totalExpenses = expenseByCategory.reduce((sum, { total }) => sum + total, 0);
  const monthlyTotals = new Map();
  for (const [totals, totalField, categoriesField] of [
    [incomeByCategory, "totalIncome", "incomeCategories"],
    [expenseByCategory, "totalExpenses", "expenseCategories"],
  ]) {
    for (const { _id: { month, category }, total } of totals) {
      if (!month) continue;
      const entry = monthlyTotals.get(month) ?? {
        month, totalIncome: 0, totalExpenses: 0, incomeCategories: [], expenseCategories: [],
      };
      entry[totalField] += total;
      entry[categoriesField].push({ category, total });
      monthlyTotals.set(month, entry);
    }
  }

  return {
    opening,
    totalIncome,
    totalExpenses,
    totalBalance: (opening?.balance ?? 0) + (totalIncome - totalExpenses),
    monthlyTotals: [...monthlyTotals.values()].sort((first, second) => second.month.localeCompare(first.month)),
  };
};

module.exports = { accountingScope, getLedgerTotals };
