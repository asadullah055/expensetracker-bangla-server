const { isObjectIdOrHexString, Types } = require("mongoose");
const LedgerCategoryAlias = require("../models/LedgerCategoryAlias");
const { ledgerCategoryType, legacyCategoryTypes } = require("./ledgerFields");
const { canUseWorkspace, withLedgerWrite } = require("./workspaceAccess");

const requestError = (status, code, message, details = {}) =>
  Object.assign(new Error(message), { status, code, details });

const readName = (body) => typeof body?.category === "string" ? body.category.trim() : "";
const aliasScope = (Category, workspaceId) => ({ categoryModel: Category.modelName, workspaceId });
const aliasId = (Category, workspaceId, sourceId) =>
  [Category.modelName, workspaceId, sourceId].map(String).join(":").toLowerCase();

const referencedLegacyCategories = async (Transaction, field, userId, workspaceId, session = null) => {
  const rows = await Transaction.aggregate([
    { $match: { userId: new Types.ObjectId(userId), workspaceId: new Types.ObjectId(workspaceId) } },
    { $group: { _id: `$${field}` } },
  ]).session(session);
  return { _id: { $in: rows.map(({ _id }) => _id) }, type: { $in: legacyCategoryTypes } };
};

const ledgerCategoryFilter = async (Transaction, field, userId, workspaceId, session = null) => ({
  $or: [
    { type: ledgerCategoryType(workspaceId) },
    await referencedLegacyCategories(Transaction, field, userId, workspaceId, session),
  ],
});

const withCategoryWrite = async (userId, workspaceId, write) => {
  await LedgerCategoryAlias.init();
  return withLedgerWrite(userId, workspaceId, write);
};

const resolveCategoryForWrite = async (Category, categoryId, workspaceId, session) => {
  if (!isObjectIdOrHexString(categoryId)) {
    throw requestError(400, "CATEGORY_UNAVAILABLE", "Category unavailable in this ledger");
  }
  const alias = await LedgerCategoryAlias.findById(aliasId(Category, workspaceId, categoryId)).session(session);
  const category = await Category.findOne({
    _id: alias?.targetId ?? categoryId,
    type: { $in: [ledgerCategoryType(workspaceId), ...legacyCategoryTypes] },
  }).session(session);
  if (!category) throw requestError(400, "CATEGORY_UNAVAILABLE", "Category unavailable in this ledger");
  return category;
};

const moveCategory = async (Category, Transaction, source, targetId, filter, field, session) => {
  const scope = aliasScope(Category, filter.workspaceId);
  const result = await Transaction.updateMany(
    filter, { $set: { [field]: targetId } }, { session, timestamps: false },
  );
  await LedgerCategoryAlias.updateMany({
    ...scope,
    targetId: source._id,
  }, { $set: { targetId } }, { session });
  await LedgerCategoryAlias.updateOne({
    _id: aliasId(Category, filter.workspaceId, source._id),
  }, {
    $set: { ...scope, targetId },
  }, { upsert: true, session, runValidators: true });

  return result.modifiedCount;
};

const checkNameAvailable = async (Category, filter, category, session, excludeId) => {
  const filterByName = { ...filter, category };
  if (excludeId) filterByName._id = { $ne: excludeId };
  if (await Category.exists(filterByName).session(session)) {
    throw requestError(409, "CATEGORY_NAME_EXISTS", "Category already exists in this ledger");
  }
};

const sendCategoryError = (res, error) => {
  if (error.code === 11000) {
    return res.status(409).json({ code: "CATEGORY_NAME_EXISTS", message: "Category already exists in this ledger" });
  }
  if (error.status) return res.status(error.status).json({ code: error.code, message: error.message, ...error.details });
  console.error(error);
  return res.status(500).json({ message: "Server Error" });
};

const categoryController = (Category, Transaction, field) => {
  const add = async (req, res) => {
    const { workspaceId, type } = req.body ?? {};
    const category = readName(req.body);
    if (!category) return res.status(400).json({ message: "Category is required" });

    try {
      if (workspaceId !== undefined) {
        const created = await withCategoryWrite(req.user.id, workspaceId, async (session) => {
          const filter = await ledgerCategoryFilter(Transaction, field, req.user.id, workspaceId, session);
          await checkNameAvailable(Category, filter, category, session);
          return new Category({ type: ledgerCategoryType(workspaceId), category }).save({ session });
        });
        return res.status(200).json(created);
      }
      if (!legacyCategoryTypes.includes(type)) return res.status(400).json({ message: "Ledger is required" });
      const created = await Category.create({ type, category });
      return res.status(200).json(created);
    } catch (error) {
      return sendCategoryError(res, error);
    }
  };

  const list = async (req, res) => {
    const { workspaceId } = req.query;
    const { type } = req.params;
    try {
      let filter = { type: { $in: legacyCategoryTypes } };
      if (workspaceId !== undefined) {
        if (!await canUseWorkspace(req.user.id, workspaceId)) {
          return res.status(404).json({ message: "Ledger not found" });
        }
        filter = await ledgerCategoryFilter(Transaction, field, req.user.id, workspaceId);
      } else if (type) {
        if (!legacyCategoryTypes.includes(type)) return res.status(400).json({ message: "Invalid category type" });
        filter = { type };
      }

      const categories = await Category.find(filter).sort({ createdAt: -1 });
      return res.status(200).json(categories);
    } catch (error) {
      return sendCategoryError(res, error);
    }
  };

  const edit = async (req, res) => {
    const { id } = req.params;
    const { workspaceId } = req.body ?? {};
    const { id: userId } = req.user;
    const category = readName(req.body);
    if (!isObjectIdOrHexString(id) || !category) {
      return res.status(400).json({ message: "Category ID and name are required" });
    }

    try {
      const updated = await withCategoryWrite(userId, workspaceId, async (session) => {
        const filter = await ledgerCategoryFilter(Transaction, field, userId, workspaceId, session);
        const source = await Category.findOne({ ...filter, _id: id }).session(session);
        if (!source) throw requestError(404, "CATEGORY_UNAVAILABLE", "Category unavailable in this ledger");
        if (source.category === category) return source;

        await checkNameAvailable(Category, filter, category, session, id);
        const type = ledgerCategoryType(workspaceId);
        if (source.type === type) {
          source.category = category;
          return source.save({ session });
        }

        // Copy an older shared category into this ledger before changing its name.
        const replacement = await new Category({ type, category }).save({ session });
        await moveCategory(Category, Transaction, source, replacement._id, { userId, workspaceId, [field]: id }, field, session);
        return replacement;
      });
      return res.status(200).json(updated);
    } catch (error) {
      return sendCategoryError(res, error);
    }
  };

  const remove = async (req, res) => {
    const { id } = req.params;
    const { workspaceId, mergeIntoId } = req.body ?? {};
    const { id: userId } = req.user;
    if (!isObjectIdOrHexString(id) || (mergeIntoId !== undefined &&
        (!isObjectIdOrHexString(mergeIntoId) || String(id).toLowerCase() === String(mergeIntoId).toLowerCase()))) {
      return res.status(400).json({ code: "INVALID_MERGE_TARGET", message: "Select a different category to merge" });
    }

    try {
      const result = await withCategoryWrite(userId, workspaceId, async (session) => {
        const filter = await ledgerCategoryFilter(Transaction, field, userId, workspaceId, session);
        const source = await Category.findOne({ ...filter, _id: id }).session(session);
        if (!source) throw requestError(404, "CATEGORY_UNAVAILABLE", "Category unavailable in this ledger");

        const transactions = { userId, workspaceId, [field]: id };
        const usageCount = await Transaction.countDocuments(transactions).session(session);
        if (usageCount && !mergeIntoId) {
          throw requestError(409, "CATEGORY_IN_USE", "Select a category to merge these transactions into", { usageCount });
        }

        let movedCount = 0;
        if (mergeIntoId) {
          const target = await Category.findOne({ ...filter, _id: mergeIntoId }).session(session);
          if (!target) throw requestError(400, "INVALID_MERGE_TARGET", "Merge target unavailable in this ledger");
          movedCount = await moveCategory(Category, Transaction, source, target._id, transactions, field, session);
        } else {
          await LedgerCategoryAlias.deleteMany({
            ...aliasScope(Category, workspaceId), targetId: source._id,
          }, { session });
        }

        if (source.type === ledgerCategoryType(workspaceId)) {
          await Category.deleteOne({ _id: source._id }, { session });
        }
        return { movedCount };
      });
      return res.status(200).json(result);
    } catch (error) {
      return sendCategoryError(res, error);
    }
  };

  return { add, list, edit, remove };
};

module.exports = {
  categoryController,
  resolveCategoryForWrite,
  withCategoryWrite,
};
