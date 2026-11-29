const { Schema } = require("mongoose");

const ledgerTypes = ["mosque", "madrasa", "cemetery", "other"];
const legacyCategoryTypes = ["Personal", "Company"];
const categoryTypePattern = /^(?:Personal|Company|Ledger:[a-f0-9]{24})$/;
const ledgerCategoryType = (workspaceId) => `Ledger:${String(workspaceId).toLowerCase()}`;

const ledgerOpeningSchema = new Schema({
  date: { type: String, required: true },
  balance: { type: Number, required: true },
}, { _id: false });

module.exports = { ledgerTypes, legacyCategoryTypes, categoryTypePattern, ledgerCategoryType, ledgerOpeningSchema };
