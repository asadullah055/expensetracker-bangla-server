const { connection, isObjectIdOrHexString } = require("mongoose");
const Company = require("../models/Company");
const User = require("../models/User");

const isLegacyWorkspace = (userId, workspaceId) =>
  isObjectIdOrHexString(workspaceId) && String(workspaceId).toLowerCase() === String(userId).toLowerCase();

const canUseWorkspace = async (userId, workspaceId) =>
  isObjectIdOrHexString(workspaceId) && (
    isLegacyWorkspace(userId, workspaceId) || Boolean(await Company.exists({ _id: workspaceId, userId }))
  );

const ledgerNotFound = () => Object.assign(new Error("Ledger not found"), { code: "LEDGER_NOT_FOUND", status: 404 });

const withLedgerWrite = async (userId, workspaceId, write) => {
  if (!isObjectIdOrHexString(workspaceId)) throw ledgerNotFound();

  const legacy = isLegacyWorkspace(userId, workspaceId);
  const Model = legacy ? User : Company;
  const filter = legacy ? { _id: userId } : { _id: workspaceId, userId };

  return connection.transaction(async (session) => {
    // Serialize category changes with writes that attach a category to a transaction.
    const ledger = await Model.updateOne(filter, { $inc: { __v: 1 } }, { session, timestamps: false });
    if (!ledger.matchedCount) throw ledgerNotFound();
    return write(session);
  });
};

module.exports = { isLegacyWorkspace, canUseWorkspace, withLedgerWrite };
