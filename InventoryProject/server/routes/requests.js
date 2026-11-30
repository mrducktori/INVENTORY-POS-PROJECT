import express from "express";
import * as requestsService from "../services/requestsService.js";
import { requireRole } from "../middleware/authMiddleware.js";

import { validateTextLength } from "../utils/validationHelper.js";

const router = express.Router();
// Staff/Custom only ever see their own requests; Owner/Admin see all.
const checkDetails = (d) => {
  if (d == null) return {};
  if (typeof d !== "object" || JSON.stringify(d).length > 5000) {
    throw Object.assign(new Error("Details must be an object under 5000 characters."), { status: 400 });
  }
  return d;
};
const isReviewer = (req) => ["Owner", "Admin"].includes(req.user.role);
router.use(requireRole("Owner", "Admin", "Staff", "Custom"));

router.post("/", async (req, res) => {
  try {
    const request = await requestsService.createRequest({
      type: validateTextLength(req.body?.type, { label: "Type", max: 50 }),
      details: checkDetails(req.body?.details),
      requested_by: req.user.id
    });
    res.status(201).json(request);
  } catch (err) {
    res.status(err.status || 500).json({ error: err.message });
  }
});

router.get("/", async (req, res) => {
  try {
    const filters = {
      status: req.query.status,
      type: req.query.type,
      requested_by: isReviewer(req) ? req.query.requested_by : req.user.id
    };

    const requests = await requestsService.getRequests(filters);
    res.json(requests);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/pending", requireRole("Owner", "Admin"), async (req, res) => {
  try {
    const pending = await requestsService.getPendingRequests();
    res.json(pending);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.get("/stats", requireRole("Owner", "Admin"), async (req, res) => {
  try {
    const stats = await requestsService.getRequestStats();
    res.json(stats);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.put("/:id/status", requireRole("Owner", "Admin"), async (req, res) => {
  try {
    const { status } = req.body;
    const request = await requestsService.updateRequestStatus(req.params.id, status, req.user.id);
    res.json(request);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
