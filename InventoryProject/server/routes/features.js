import express from "express";
import { requireRole } from "../middleware/authMiddleware.js";
import { getFeatureConfig, setFeatureConfig, SWITCHABLE_FEATURES, SUB_FEATURES } from "../services/featureService.js";
import { logAudit } from "../utils/auditHelper.js";
import { verifyActingOwner } from "../services/posOperationsService.js";

const router = express.Router(); // mounted behind requireAuth

router.get("/", async (req, res, next) => {
  try {
    const { disabled, hidden } = await getFeatureConfig();
    const body = {
      disabled,
      hidden: hidden[req.user?.role] || [],
      switchable: [...SWITCHABLE_FEATURES, ...Object.keys(SUB_FEATURES)],
      subFeatures: SUB_FEATURES,
    };
    if (req.user?.role === "Owner") body.hiddenByRole = hidden;
    res.json(body);
  } catch (err) { next(err); }
});

router.put("/", requireRole("Owner"), async (req, res, next) => {
  try {
    // Re-enter PIN or password on every save: this page can change what the whole shop can use.
    await verifyActingOwner(req.user, { pin: req.body?.confirm_pin, password: req.body?.confirm_password });
    const cfg = await setFeatureConfig({ disabled: req.body?.disabled, hidden: req.body?.hidden });
    void logAudit("FEATURE_SWITCHES_UPDATED", req.user?.id ?? null, cfg);
    res.json(cfg);
  } catch (err) { next(err); }
});

export default router;
