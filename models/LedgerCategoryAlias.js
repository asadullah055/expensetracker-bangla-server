const { Schema, model } = require("mongoose");

const ledgerCategoryAliasSchema = new Schema({
  _id: { type: String, required: true },
  workspaceId: { type: Schema.Types.ObjectId, required: true },
  categoryModel: { type: String, required: true },
  targetId: { type: Schema.Types.ObjectId, required: true },
});

ledgerCategoryAliasSchema.index({ workspaceId: 1, categoryModel: 1, targetId: 1 });

module.exports = model("LedgerCategoryAlias", ledgerCategoryAliasSchema);
