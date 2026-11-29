const mongoose = require("mongoose");
const { categoryTypePattern } = require("../utils/ledgerFields");

const expenseCategorySchema = new mongoose.Schema(
  {
    type: {
      type: String,
      match: categoryTypePattern,
      required: true,
      trim: true
    },

    category: {
      type: String,
      required: true,
      trim: true,
    }
  },
  {
    timestamps: true
  }
);

// Each ledger has its own category type key, so this also covers older categories.
expenseCategorySchema.index({ type: 1, category: 1 }, { unique: true });

module.exports = mongoose.model("ExpenseCategory", expenseCategorySchema);
