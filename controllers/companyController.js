const Company = require("../models/Company");
const Income = require("../models/Income");
const Expense = require("../models/Expense");
const User = require("../models/User");
const { isObjectIdOrHexString } = require("mongoose");
const { ledgerTypes } = require("../utils/ledgerFields");
const { isLegacyWorkspace } = require("../utils/workspaceAccess");

const legacyLedger = (user) => ({
  _id: user._id,
  companyName: user.legacyLedger?.name || user.fullName,
  ledgerType: user.legacyLedger?.type || "other",
  opening: user.legacyLedger?.opening ?? null,
  legacy: true,
});

const readLedgerDetails = ({ companyName, ledgerType, opening }) => ({
  companyName: typeof companyName === "string" ? companyName.trim() : "",
  ledgerType,
  ...(opening !== undefined && { opening }),
});

const validOpening = (opening) => {
  if (opening == null) return true;
  const { date, balance } = opening;
  if (typeof date !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(date) ||
      !Number.isFinite(balance) || Math.abs(balance) > Number.MAX_SAFE_INTEGER) return false;

  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
};

const invalidOpeningResponse = (res) => res.status(400).json({
  code: "INVALID_LEDGER_OPENING",
  message: "A valid opening date and balance are required",
});

exports.addCompany = async (req, res) => {
  const userId = req.user.id;
  try {
    const details = readLedgerDetails({ ledgerType: "other", ...req.body });
    if (!details.companyName || !ledgerTypes.includes(details.ledgerType)) {
      return res.status(400).json({ message: "A ledger name and valid type are required" });
    }
    if (!validOpening(details.opening)) return invalidOpeningResponse(res);
    const newCompany = new Company({
      userId,
      ...details,
    });
    await newCompany.save();
    res.status(200).json(newCompany);
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Server Error" });
  }
};

exports.getAllCompany = async (req, res) => {
  const userId = req.user.id;
  try {
    const companies = await Company.find({ userId }).sort({ createdAt: 1, _id: 1 });
    if (req.query.includeLegacy !== "1") return res.status(200).json(companies);

    const legacyFilter = { userId, workspaceId: userId };
    const hasLegacy = req.user.legacyLedger?.name || (await Promise.all([
      Income.exists(legacyFilter),
      Expense.exists(legacyFilter),
    ])).some(Boolean);
    return res.status(200).json(hasLegacy ? [legacyLedger(req.user), ...companies] : companies);
  } catch (error) {
    console.log(error);
    res.status(500).json({ message: "Server Error" });
  }
};

exports.updateCompany = async (req, res) => {
  const userId = req.user.id;
  const workspaceId = req.params.id;
  const details = readLedgerDetails(req.body ?? {});
  if (!isObjectIdOrHexString(workspaceId) || !details.companyName || !ledgerTypes.includes(details.ledgerType)) {
    return res.status(400).json({ message: "A valid ledger ID, name and type are required" });
  }
  if (!validOpening(details.opening)) return invalidOpeningResponse(res);

  try {
    if (isLegacyWorkspace(userId, workspaceId)) {
      const user = await User.findByIdAndUpdate(userId, {
        $set: {
          "legacyLedger.name": details.companyName,
          "legacyLedger.type": details.ledgerType,
          ...(details.opening !== undefined && { "legacyLedger.opening": details.opening }),
        },
      }, { returnDocument: "after", runValidators: true }).select("fullName legacyLedger");
      if (!user) return res.status(404).json({ message: "Ledger not found" });
      return res.status(200).json(legacyLedger(user));
    }

    const company = await Company.findOneAndUpdate({ _id: workspaceId, userId }, {
      $set: details,
    }, { returnDocument: "after", runValidators: true });
    if (!company) return res.status(404).json({ message: "Ledger not found" });
    return res.status(200).json(company);
  } catch (error) {
    console.log(error);
    return res.status(500).json({ message: "Server Error" });
  }
};
