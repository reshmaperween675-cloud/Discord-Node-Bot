import { Router, type IRouter } from "express";
import geoip from "geoip-lite";
import { pool } from "@workspace/db";
import { requireOwnerDiscordOAuth } from "../../middlewares/requireAuth.js";

const router: IRouter = Router();
router.use(requireOwnerDiscordOAuth);

router.get("/verification/:userId", async (req, res): Promise<void> => {
  const userId = req.params.userId;
  const guildId = typeof req.query.guildId === "string" ? req.query.guildId : "";
  if (!/^\d{17,20}$/.test(userId) || !/^\d{17,20}$/.test(guildId)) {
    res.status(400).json({ error: "A valid user ID and server ID are required." });
    return;
  }

  try {
    const result = await pool.query<{
      user_id: string;
      guild_id: string;
      ip_address: string | null;
      verified_at: Date | null;
    }>(
      `SELECT user_id, guild_id, ip_address, verified_at
       FROM auth_backups
       WHERE user_id = $1 AND guild_id = $2
       LIMIT 1`,
      [userId, guildId],
    );
    const verification = result.rows[0];
    if (!verification) {
      res.status(404).json({ error: "Verification details were not found." });
      return;
    }

    const location = verification.ip_address ? geoip.lookup(verification.ip_address) : null;
    const country = location?.country
      ? new Intl.DisplayNames(["en"], { type: "region" }).of(location.country) ?? location.country
      : null;

    res.json({
      userId: verification.user_id,
      guildId: verification.guild_id,
      ipAddress: verification.ip_address,
      country,
      state: location?.region || null,
      verifiedAt: verification.verified_at,
    });
  } catch (err) {
    req.log.error({ err }, "Failed to get protected verification details");
    res.status(500).json({ error: "Failed to load verification details." });
  }
});

export default router;
