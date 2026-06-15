const { isValidObjectId } = require("mongoose");
const Company = require("../models/Company");
const WhatsAppLink = require("../models/WhatsAppLink");
const WhatsAppMessageLog = require("../models/WhatsAppMessageLog");
const {
  ensureWorkspace,
  normalizePhone,
  processIncomingMessage,
} = require("../services/whatsappAgentService");

const getMetaTextMessages = (payload = {}) => {
  const items = [];
  const entries = Array.isArray(payload.entry) ? payload.entry : [];

  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const change of changes) {
      const value = change?.value || {};
      const messages = Array.isArray(value.messages) ? value.messages : [];

      for (const message of messages) {
        const textBody = message?.text?.body?.toString().trim();
        if (!textBody) continue;

        items.push({
          from: normalizePhone(message.from || ""),
          text: textBody,
          externalMessageId: (message.id || "").toString().trim(),
        });
      }
    }
  }

  return items;
};

const sendMetaTextMessage = async ({ to, text }) => {
  const token = process.env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID;
  const apiVersion = process.env.WHATSAPP_API_VERSION || "v21.0";

  if (!token || !phoneNumberId) {
    throw new Error("Missing WHATSAPP_ACCESS_TOKEN or WHATSAPP_PHONE_NUMBER_ID");
  }

  const response = await fetch(
    `https://graph.facebook.com/${apiVersion}/${phoneNumberId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to,
        type: "text",
        text: { body: text },
      }),
    },
  );

  if (!response.ok) {
    const errorBody = await response.text();
    throw new Error(`Meta send failed: ${response.status} ${errorBody}`);
  }
};

exports.verifyWebhook = async (req, res) => {
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (!process.env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(400).send("Verify token not configured");
  }

  if (mode === "subscribe" && token === process.env.WHATSAPP_VERIFY_TOKEN) {
    return res.status(200).send(challenge);
  }

  return res.status(403).send("Forbidden");
};

exports.linkMyWhatsapp = async (req, res) => {
  try {
    const userId = req.user.id;
    const { phoneNumber, workspaceId } = req.body;

    if (!phoneNumber) {
      return res.status(400).json({ message: "phoneNumber is required" });
    }

    const normalizedPhone = normalizePhone(phoneNumber);

    let resolvedWorkspaceId = workspaceId;
    if (resolvedWorkspaceId && !isValidObjectId(resolvedWorkspaceId)) {
      return res.status(400).json({ message: "Invalid workspaceId" });
    }

    if (resolvedWorkspaceId) {
      const workspace = await Company.findOne({ _id: resolvedWorkspaceId, userId });
      if (!workspace) {
        return res.status(404).json({ message: "Workspace not found" });
      }
    } else {
      resolvedWorkspaceId = await ensureWorkspace(userId, null);
    }

    const phoneTaken = await WhatsAppLink.findOne({
      phoneNumber: normalizedPhone,
      userId: { $ne: userId },
    });

    if (phoneTaken) {
      return res.status(409).json({ message: "Phone number already linked to another user" });
    }

    const linked = await WhatsAppLink.findOneAndUpdate(
      { userId },
      {
        userId,
        phoneNumber: normalizedPhone,
        workspaceId: resolvedWorkspaceId,
        isActive: true,
      },
      { upsert: true, returnDocument: "after", setDefaultsOnInsert: true },
    );

    return res.status(200).json(linked);
  } catch (error) {
    console.log(error);
    return res.status(500).json({ message: "Server Error" });
  }
};

exports.getMyWhatsappLink = async (req, res) => {
  try {
    const userId = req.user.id;
    const linked = await WhatsAppLink.findOne({ userId }).populate("workspaceId", "companyName");
    return res.status(200).json(linked || null);
  } catch (error) {
    console.log(error);
    return res.status(500).json({ message: "Server Error" });
  }
};

exports.handleIncomingWhatsapp = async (req, res) => {
  try {
    const inboundMessages = getMetaTextMessages(req.body);

    if (!inboundMessages.length) {
      return res.sendStatus(200);
    }

    for (const message of inboundMessages) {
      const { from, text, externalMessageId } = message;

      if (!from || !text || !externalMessageId) {
        continue;
      }

      const alreadyLogged = await WhatsAppMessageLog.findOne({ externalMessageId });
      if (alreadyLogged) {
        continue;
      }

      const link = await WhatsAppLink.findOne({ phoneNumber: from, isActive: true });

      if (!link) {
        await WhatsAppMessageLog.create({
          provider: "meta",
          externalMessageId,
          from,
          rawText: text,
          status: "ignored",
          meta: { reason: "link_not_found" },
        });

        await sendMetaTextMessage({
          to: from,
          text: "This number is not linked yet. Please login in app and link your WhatsApp number.",
        });

        continue;
      }

      try {
        const result = await processIncomingMessage({
          text,
          userId: link.userId,
          workspaceId: link.workspaceId,
        });

        await WhatsAppMessageLog.create({
          provider: "meta",
          externalMessageId,
          from,
          rawText: text,
          status: "processed",
          meta: {
            intent: result.intent,
            userId: link.userId,
            workspaceId: link.workspaceId,
          },
        });

        await sendMetaTextMessage({ to: from, text: result.reply });
      } catch (innerError) {
        await WhatsAppMessageLog.create({
          provider: "meta",
          externalMessageId,
          from,
          rawText: text,
          status: "error",
          meta: { error: innerError.message },
        });

        await sendMetaTextMessage({ to: from, text: "Server error. Please try again." });
      }
    }

    return res.sendStatus(200);
  } catch (error) {
    console.log(error);
    return res.sendStatus(200);
  }
};

