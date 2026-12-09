import type { Request, Response, NextFunction } from "express";
import { isConfiguredOwner } from "../lib/ownerIds.js";

export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  if (!req.session?.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  next();
}

export function requireOwnerDiscordOAuth(
  req: Request,
  res: Response,
  next: NextFunction,
): void {
  res.setHeader("Cache-Control", "private, no-store");
  if (!req.session?.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  if (req.session.authMethod !== "discord_oauth" || !isConfiguredOwner(req.session.userId)) {
    res.status(403).json({ error: "Discord OAuth as the configured Lowo owner is required." });
    return;
  }
  next();
}
