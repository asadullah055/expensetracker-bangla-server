const mongoose = require("mongoose");

const whatsappMessageLogSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      default: "twilio",
      trim: true,
    },
    externalMessageId: {
      type: String,
      required: true,
      unique: true,
      trim: true,
    },
    from: {
      type: String,
      required: true,
      trim: true,
    },
    rawText: {
      type: String,
      required: true,
    },
    direction: {
      type: String,
      enum: ["inbound", "outbound"],
      default: "inbound",
    },
    status: {
      type: String,
      enum: ["processed", "ignored", "error"],
      default: "processed",
    },
    meta: {
      type: Object,
      default: {},
    },
  },
  { timestamps: true },
);

module.exports = mongoose.model("WhatsAppMessageLog", whatsappMessageLogSchema);
