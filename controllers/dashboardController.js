const Income = require("../models/Income");
const Expense = require("../models/Expense");
const Company = require("../models/Company");
const { isValidObjectId, Types } = require("mongoose");
const { isLegacyWorkspace } = require("../utils/workspaceAccess");
const { accountingScope, getLedgerTotals } = require("../utils/ledgerTotals");

exports.getDashboardData = async (req, res) => {
  try {
    const userId = req.user.id;
    const { workspaceId } = req.query;

    if (!workspaceId || !isValidObjectId(workspaceId)) {
      return res.status(400).json({ message: "Valid workspaceId is required" });
    }

    const userIdObj = new Types.ObjectId(userId);
    const workspaceIdObj = new Types.ObjectId(workspaceId);
    const withCategoryName = (txn, type) => {
      const obj = txn.toObject();
      const category =
        type === "income"
          ? obj.incomeTypeId?.category || null
          : obj.expenseTypeId?.category || null;

      return {
        _id: obj._id,
        userId: obj.userId,
        workspaceId: obj.workspaceId,
        amount: obj.amount,
        category,
        type,
        date: obj.date,
        createdAt: obj.createdAt,
        updatedAt: obj.updatedAt,
        incomeTypeId: obj.incomeTypeId,
        expenseTypeId: obj.expenseTypeId,
        __v: obj.__v,
      };
    };

    const ledger = isLegacyWorkspace(userId, workspaceId)
      ? req.user.legacyLedger
      : await Company.findOne({ _id: workspaceIdObj, userId: userIdObj }).select("opening").lean();
    const opening = ledger?.opening ?? null;
    const scope = accountingScope({ userId: userIdObj, workspaceId: workspaceIdObj }, opening);
    const totals = await getLedgerTotals(scope, opening);

    // get income transactions in the last 60 days
    const last60DaysIncomeTransactions = await Income.find({
      ...scope,
      date: { $gte: new Date(Date.now() - 60 * 24 * 60 * 60 * 1000) },
    })
      .populate("incomeTypeId", "category type")
      .sort({ date: -1 });

    // get total income and expense for the last 60 days
    const incomeLast60Days = last60DaysIncomeTransactions.reduce(
      (sum, transaction) => sum + transaction.amount,
      0,
    );

    // get expense transactions in the last 60 days
    const last30DaysExpenseTransactions = await Expense.find({
      ...scope,
      date: { $gte: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    })
      .populate("expenseTypeId", "category type")
      .sort({ date: -1 });

    // get total expense for the last 30 days
    const expensesLast30Days = last30DaysExpenseTransactions.reduce(
      (sum, transaction) => sum + transaction.amount,
      0,
    );

    const recentSort = { createdAt: -1, _id: -1 };
    const lastTransactions = [
      ...(await Income.find(scope)
        .populate("incomeTypeId", "category type")
        .sort(recentSort)
        .limit(5)).map((txn) => withCategoryName(txn, "income")),

      ...(await Expense.find(scope)
        .populate("expenseTypeId", "category type")
        .sort(recentSort)
        .limit(5)).map((txn) => withCategoryName(txn, "expense")),
    ].sort((a, b) =>
      (b.createdAt ?? 0) - (a.createdAt ?? 0) ||
      String(b._id).localeCompare(String(a._id)),
    );

    const last60DaysIncomeWithCategory = last60DaysIncomeTransactions.map((txn) =>
      withCategoryName(txn, "income"),
    );

    const last30DaysExpenseWithCategory = last30DaysExpenseTransactions.map((txn) =>
      withCategoryName(txn, "expense"),
    );

    // Final Response
    res.json({
      ...totals,
      last30DaysExpenses: {
        total: expensesLast30Days,
        transactions: last30DaysExpenseWithCategory,
      },

      last60DaysIncome: {
        total: incomeLast60Days,
        transactions: last60DaysIncomeWithCategory,
      },

      recentTransactions: lastTransactions,
    });
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Server Error" });
  }
};
