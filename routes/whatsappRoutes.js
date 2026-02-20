const express = require("express");
const { protect } = require("../middleware/authMiddleware");
const {
  verifyWebhook,
  handleIncomingWhatsapp,
  linkMyWhatsapp,
  getMyWhatsappLink,
} = require("../controllers/whatsappController");

const router = express.Router();

router.get("/webhook", verifyWebhook);
router.post("/webhook", handleIncomingWhatsapp);
router.post("/link", protect, linkMyWhatsapp);
router.get("/link/me", protect, getMyWhatsappLink);

module.exports = router;
