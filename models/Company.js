const mongoose = require("mongoose");
const { ledgerTypes, ledgerOpeningSchema } = require("../utils/ledgerFields");

const CompanySchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },
    companyName: { type: String },
    ledgerType: { type: String, enum: ledgerTypes, default: "other" },
    opening: ledgerOpeningSchema,
  },
  { timestamps: true },
);

module.exports = mongoose.model("Company", CompanySchema);
