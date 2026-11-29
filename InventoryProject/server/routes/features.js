import express from "express";
import { requireRole } from "../middleware/authMiddleware.js";
import { getDisabledFeatures, setDisabledFeatures, SWITCHABLE_FEATURES } from "../services/featureService.js";
import { logAudit } from "../utils/auditHelper.js";

const router = express.Router(); // mounted behind requireAuth

router.get("/", async (req, res, next) => {
  try {
    res.json({ disabled: await getDisabledFeatures(), switchable: SWITCHABLE_FEATURES });
  } catch (err) { next(err); }
});

router.put("/", requireRole("Owner"), async (req, res, next) => {
  try {
    const disabled = await setDisabledFeatures(req.body?.disabled);
    void logAudit("FEATURE_SWITCHES_UPDATED", req.user?.id ?? null, { disabled });
    res.json({ disabled });
  } catch (err) { next(err); }
});

export default router;
