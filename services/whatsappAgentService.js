const OpenAI = require("openai");
const { Types } = require("mongoose");
const Company = require("../models/Company");
const Expense = require("../models/Expense");
const Income = require("../models/Income");
const ExpenseCategory = require("../models/ExpenseCategories");
const IncomeCategory = require("../models/IncomeCategory");

const openaiClient = process.env.OPENAI_API_KEY
  ? new OpenAI({ apiKey: process.env.OPENAI_API_KEY })
  : null;

const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";

const AGENT_SYSTEM_PROMPT = [
  "You are a finance assistant for a WhatsApp expense tracker.",
  "Analyze user text and output STRICT JSON only.",
  "Schema:",
  "{",
  '  "intent": "add_expense|add_income|monthly_expense_summary|monthly_income_summary|monthly_balance_summary|help|unknown",',
  '  "amount": number|null,',
  '  "category": string|null,',
  '  "date": "YYYY-MM-DD"|null,',
  '  "reply": string,',
  '  "confidence": number',
  "}",
  "Rules:",
  "- Pick best intent from message.",
  "- If user asks monthly total expense, use monthly_expense_summary.",
  "- If user asks monthly total income, use monthly_income_summary.",
  "- If user asks monthly balance/net, use monthly_balance_summary.",
  "- For add intents, extract amount and category if possible.",
  "- Keep reply short and practical.",
  "- Confidence between 0 and 1.",
  "- Output only JSON, no markdown.",
].join("\n");

const ensureWorkspace = async (userId, workspaceId) => {
  if (workspaceId && Types.ObjectId.isValid(workspaceId)) {
    const existing = await Company.findOne({ _id: workspaceId, userId });
    if (existing) return existing._id;
  }

  const firstCompany = await Company.findOne({ userId }).sort({ createdAt: 1 });
  if (!firstCompany) {
    throw new Error("No workspace found. Please create a company/workspace first.");
  }

  return firstCompany._id;
};

const normalizePhone = (value = "") =>
  value
    .toString()
    .replace(/^whatsapp:/i, "")
    .replace(/[^0-9]/g, "")
    .trim();

const parseAmount = (text) => {
  const match = text.match(/(\d+(?:[.,]\d+)?)/);
  if (!match) return null;
  return Number.parseFloat(match[1].replace(/,/g, ""));
};

const trimSymbols = (value = "") =>
  value
    .replace(/^[^\p{L}\p{N}]+/u, "")
    .replace(/[^\p{L}\p{N}]+$/u, "")
    .trim();

const escapeRegex = (value = "") => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const categoryFromText = (text, amountMatch) => {
  if (!amountMatch) return "General";
  const beforeAmount = text.slice(0, amountMatch.index).trim();

  const cleaned = beforeAmount
    .replace(
      /^(add\s+)?(expense|income|khoroch|ay|inkam|spent|earn(ed)?|received?|\u0996\u09B0\u099A|\u0986\u09DF|\u0987\u09A8\u0995\u09BE\u09AE)\s*/i,
      "",
    )
    .trim();

  const category = trimSymbols(cleaned);
  return category || "General";
};

const detectIntent = (rawText) => {
  const text = rawText.toLowerCase().trim();

  const asksThisMonth =
    /\b(this\s+month|monthly|month)\b/i.test(text) ||
    /\u098F\u0987\s*\u09AE\u09BE\u09B8|\u09AE\u09BE\u09B8\u09BF\u0995/.test(text);
  const asksExpense =
    /\b(expense|spent|khoroch)\b/i.test(text) || /\u0996\u09B0\u099A/.test(text);
  const asksIncome =
    /\b(income|earned|salary|received|ay|inkam)\b/i.test(text) ||
    /\u0986\u09DF|\u0987\u09A8\u0995\u09BE\u09AE/.test(text);
  const asksBalance =
    /\b(balance|net)\b/i.test(text) ||
    /\u09AC\u09CD\u09AF\u09BE\u09B2\u09C7\u09A8\u09CD\u09B8|\u09A8\u09BF\u099F/.test(text);

  if (asksThisMonth && asksBalance) return "monthly_balance_summary";
  if (asksThisMonth && asksExpense) return "monthly_expense_summary";
  if (asksThisMonth && asksIncome) return "monthly_income_summary";

  if (text.startsWith("help")) return "help";
  if (asksExpense) return "add_expense";
  if (asksIncome) return "add_income";

  return "unknown";
};

const getOrCreateCategory = async ({ kind, categoryName }) => {
  const CategoryModel = kind === "expense" ? ExpenseCategory : IncomeCategory;

  const exact = await CategoryModel.findOne({
    category: { $regex: `^${escapeRegex(categoryName)}$`, $options: "i" },
  });

  if (exact) return exact._id;

  const created = await CategoryModel.create({
    type: "Personal",
    category: categoryName,
  });

  return created._id;
};

const monthRange = () => {
  const now = new Date();
  const start = new Date(now.getFullYear(), now.getMonth(), 1);
  const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);

  return {
    start,
    end,
    label: now.toLocaleString("en-US", { month: "short", year: "numeric" }),
  };
};

const formatMoney = (amount) => `BDT ${Number(amount || 0).toLocaleString("en-US")}`;

const helpMessage =
  "Commands:\n1) expense Grocery 850\n2) income Salary 50000\n3) this month expense\n4) this month income\n5) this month balance";

const normalizeActionDate = (dateValue) => {
  if (!dateValue || typeof dateValue !== "string") return new Date();
  const parsed = new Date(dateValue);
  if (Number.isNaN(parsed.getTime())) return new Date();
  return parsed;
};

const safeParseJsonObject = (rawText = "") => {
  try {
    return JSON.parse(rawText);
  } catch (error) {
    const start = rawText.indexOf("{");
    const end = rawText.lastIndexOf("}");
    if (start === -1 || end === -1 || end <= start) return null;

    try {
      return JSON.parse(rawText.slice(start, end + 1));
    } catch (innerError) {
      return null;
    }
  }
};

const analyzeMessageWithOpenAI = async (text) => {
  if (!openaiClient || !text?.trim()) return null;

  try {
    const response = await openaiClient.responses.create({
      model: OPENAI_MODEL,
      input: [
        { role: "system", content: AGENT_SYSTEM_PROMPT },
        {
          role: "user",
          content: `Today is ${new Date().toISOString().slice(0, 10)}. User message: ${text}`,
        },
      ],
      max_output_tokens: 300,
    });

    const rawOutput = (response.output_text || "").trim();
    const parsed = safeParseJsonObject(rawOutput);
    if (!parsed || typeof parsed !== "object") return null;

    return {
      intent: typeof parsed.intent === "string" ? parsed.intent : "unknown",
      amount:
        typeof parsed.amount === "number"
          ? parsed.amount
          : typeof parsed.amount === "string"
            ? Number.parseFloat(parsed.amount)
            : null,
      category: typeof parsed.category === "string" ? parsed.category.trim() : null,
      date: typeof parsed.date === "string" ? parsed.date : null,
      reply: typeof parsed.reply === "string" ? parsed.reply.trim() : "",
      confidence: typeof parsed.confidence === "number" ? parsed.confidence : 0,
    };
  } catch (error) {
    return null;
  }
};

const handleAddTransaction = async ({
  kind,
  text,
  userId,
  workspaceId,
  aiAmount,
  aiCategory,
  aiDate,
}) => {
  const amountMatch = text.match(/(\d+(?:[.,]\d+)?)/);
  const amount = aiAmount ?? parseAmount(text);

  if (!amount || Number.isNaN(amount) || amount <= 0) {
    return { reply: "Could not read amount. Example: expense Grocery 850" };
  }

  const categoryName =
    (aiCategory && trimSymbols(aiCategory)) || categoryFromText(text, amountMatch);
  const categoryId = await getOrCreateCategory({ kind, categoryName });
  const actionDate = normalizeActionDate(aiDate);

  if (kind === "expense") {
    await Expense.create({
      userId,
      workspaceId,
      expenseTypeId: categoryId,
      amount,
      date: actionDate,
    });

    return { reply: `Expense added: ${categoryName} - ${formatMoney(amount)}` };
  }

  await Income.create({
    userId,
    workspaceId,
    incomeTypeId: categoryId,
    amount,
    date: actionDate,
  });

  return { reply: `Income added: ${categoryName} - ${formatMoney(amount)}` };
};

const handleMonthlySummary = async ({ intent, userId, workspaceId }) => {
  const { start, end, label } = monthRange();

  const [expenseAgg, incomeAgg] = await Promise.all([
    Expense.aggregate([
      {
        $match: {
          userId: new Types.ObjectId(userId),
          workspaceId: new Types.ObjectId(workspaceId),
          date: { $gte: start, $lt: end },
        },
      },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
    Income.aggregate([
      {
        $match: {
          userId: new Types.ObjectId(userId),
          workspaceId: new Types.ObjectId(workspaceId),
          date: { $gte: start, $lt: end },
        },
      },
      { $group: { _id: null, total: { $sum: "$amount" } } },
    ]),
  ]);

  const expenseTotal = expenseAgg[0]?.total || 0;
  const incomeTotal = incomeAgg[0]?.total || 0;
  const balance = incomeTotal - expenseTotal;

  if (intent === "monthly_expense_summary") {
    return { reply: `${label} total expense: ${formatMoney(expenseTotal)}` };
  }

  if (intent === "monthly_income_summary") {
    return { reply: `${label} total income: ${formatMoney(incomeTotal)}` };
  }

  return {
    reply: `${label} summary\nIncome: ${formatMoney(incomeTotal)}\nExpense: ${formatMoney(expenseTotal)}\nBalance: ${formatMoney(balance)}`,
  };
};

const resolveIntent = async (text) => {
  const aiResult = await analyzeMessageWithOpenAI(text);
  const fallbackIntent = detectIntent(text || "");

  if (!aiResult) {
    return { intent: fallbackIntent, aiResult: null };
  }

  const confidence = Number(aiResult.confidence || 0);
  const usableIntent =
    confidence >= 0.45 && aiResult.intent && aiResult.intent !== "unknown"
      ? aiResult.intent
      : fallbackIntent;

  return { intent: usableIntent, aiResult };
};

const processIncomingMessage = async ({ text, userId, workspaceId }) => {
  const { intent, aiResult } = await resolveIntent(text || "");

  if (intent === "help") {
    return { intent, reply: aiResult?.reply || helpMessage };
  }

  if (intent === "add_expense") {
    const result = await handleAddTransaction({
      kind: "expense",
      text,
      userId,
      workspaceId,
      aiAmount: aiResult?.amount ?? null,
      aiCategory: aiResult?.category ?? null,
      aiDate: aiResult?.date ?? null,
    });

    return { intent, reply: aiResult?.reply || result.reply };
  }

  if (intent === "add_income") {
    const result = await handleAddTransaction({
      kind: "income",
      text,
      userId,
      workspaceId,
      aiAmount: aiResult?.amount ?? null,
      aiCategory: aiResult?.category ?? null,
      aiDate: aiResult?.date ?? null,
    });

    return { intent, reply: aiResult?.reply || result.reply };
  }

  if (
    intent === "monthly_expense_summary" ||
    intent === "monthly_income_summary" ||
    intent === "monthly_balance_summary"
  ) {
    const result = await handleMonthlySummary({ intent, userId, workspaceId });
    return { intent, reply: aiResult?.reply || result.reply };
  }

  return {
    intent: "unknown",
    reply: aiResult?.reply || `Could not understand your message.\n${helpMessage}`,
  };
};

module.exports = {
  AGENT_SYSTEM_PROMPT,
  ensureWorkspace,
  normalizePhone,
  processIncomingMessage,
};
