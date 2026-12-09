import { Router, type IRouter } from "express";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { isConfiguredOwner, isOwner } from "../../lib/ownerIds.js";
import { logger } from "../../lib/logger.js";

const router: IRouter = Router();
const DISCORD_API = "https://discord.com/api/v10";

function dashboardOAuthRedirectUri(): string | null {
  const uri = process.env.DASHBOARD_OAUTH_REDIRECT_URI;
  return uri && URL.canParse(uri) ? uri : null;
}

function safeDashboardReturnTo(value: unknown): string {
  if (typeof value !== "string" || !/^\/dashboard(?:\/|$)/.test(value)) {
    return "/dashboard";
  }
  try {
    const url = new URL(value, "https://dashboard.invalid");
    if (url.origin !== "https://dashboard.invalid") return "/dashboard";
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return "/dashboard";
  }
}

// POST /api/dashboard/auth/login
// Body: { discordId: string, password: string }
router.post("/login", async (req, res): Promise<void> => {
  const { discordId, password } = req.body as {
    discordId?: string;
    password?: string;
  };

  const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD;
  if (!DASHBOARD_PASSWORD) {
    res.status(500).json({ error: "DASHBOARD_PASSWORD is not configured on the server." });
    return;
  }

  if (!discordId || !password) {
    res.status(400).json({ error: "Discord ID and password are required." });
    return;
  }

  const id = discordId.trim();

  // Both checks must pass — wrong ID or wrong password gives the same generic error
  // so an attacker can't tell which field was wrong.
  if (!isOwner(id) || password !== DASHBOARD_PASSWORD) {
    logger.warn({ discordId: id }, "Failed dashboard login attempt");
    res.status(401).json({ error: "Invalid credentials." });
    return;
  }

  // Store auth data in session.
  req.session.userId = id;
  req.session.username = id;
  req.session.globalName = null;
  req.session.avatar = null;
  req.session.accessLevel = "Lowo Owner";
  req.session.authMethod = "password";

  // Explicitly save so the cookie is written before we respond.
  // If the store fails (e.g. Postgres unreachable) we still return 200 —
  // the session lives in memory for this server lifetime.
  req.session.save((saveErr) => {
    if (saveErr) {
      logger.warn({ saveErr }, "Session save to store failed — session is memory-only");
    }
    logger.info({ discordId: id }, "Successful dashboard login");
    res.json({ ok: true });
  });
});

router.get("/oauth/start", (req, res): void => {
  const clientId = process.env.DISCORD_CLIENT_ID;
  const redirectUri = dashboardOAuthRedirectUri();
  if (!clientId || !redirectUri) {
    res.status(500).send("Dashboard Discord OAuth is not configured.");
    return;
  }

  const state = randomBytes(32).toString("base64url");
  req.session.dashboardOAuthState = state;
  req.session.dashboardOAuthReturnTo = safeDashboardReturnTo(req.query.returnTo);
  req.session.save((saveErr) => {
    if (saveErr) {
      logger.error({ err: saveErr }, "Could not persist dashboard OAuth state");
      res.status(500).send("Could not start Discord login.");
      return;
    }

    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: "identify",
      state,
    });
    res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
  });
});

router.get("/oauth/callback", async (req, res): Promise<void> => {
  const code = typeof req.query.code === "string" ? req.query.code : "";
  const state = typeof req.query.state === "string" ? req.query.state : "";
  const expectedState = req.session.dashboardOAuthState;
  const returnTo = safeDashboardReturnTo(req.session.dashboardOAuthReturnTo);
  delete req.session.dashboardOAuthState;
  delete req.session.dashboardOAuthReturnTo;

  if (
    !code ||
    !state ||
    !expectedState ||
    state.length !== expectedState.length ||
    !timingSafeEqual(Buffer.from(state), Buffer.from(expectedState))
  ) {
    res.status(400).send("Discord login expired or could not be verified. Please try again.");
    return;
  }

  const clientId = process.env.DISCORD_CLIENT_ID;
  const clientSecret = process.env.DISCORD_CLIENT_SECRET;
  const redirectUri = dashboardOAuthRedirectUri();
  if (!clientId || !clientSecret || !redirectUri) {
    res.status(500).send("Dashboard Discord OAuth is not configured.");
    return;
  }

  try {
    const tokenResponse = await fetch(`${DISCORD_API}/oauth2/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }),
    });
    if (!tokenResponse.ok) {
      res.status(401).send("Discord login failed. Please try again.");
      return;
    }

    const tokenData = await tokenResponse.json() as { access_token?: string };
    if (!tokenData.access_token) {
      res.status(401).send("Discord login failed. Please try again.");
      return;
    }

    const userResponse = await fetch(`${DISCORD_API}/users/@me`, {
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (!userResponse.ok) {
      res.status(401).send("Could not verify your Discord account. Please try again.");
      return;
    }

    const user = await userResponse.json() as {
      id: string;
      username: string;
      global_name?: string | null;
      avatar?: string | null;
    };
    if (!isConfiguredOwner(user.id)) {
      res.status(403).send("This page is restricted to the configured Lowo owner.");
      return;
    }

    await new Promise<void>((resolve, reject) => {
      req.session.regenerate((err) => err ? reject(err) : resolve());
    });
    req.session.userId = user.id;
    req.session.username = user.username;
    req.session.globalName = user.global_name ?? null;
    req.session.avatar = user.avatar
      ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png`
      : null;
    req.session.accessLevel = "Lowo Owner";
    req.session.authMethod = "discord_oauth";
    await new Promise<void>((resolve, reject) => {
      req.session.save((err) => err ? reject(err) : resolve());
    });
    res.redirect(returnTo);
  } catch (err) {
    logger.error({ err }, "Dashboard Discord OAuth callback failed");
    res.status(500).send("Discord login failed. Please try again.");
  }
});

// GET /api/dashboard/auth/me — return current session user
router.get("/me", (req, res): void => {
  if (!req.session?.userId) {
    res.status(401).json({ error: "Not authenticated" });
    return;
  }
  res.json({
    id: req.session.userId,
    username: req.session.username,
    globalName: req.session.globalName ?? null,
    avatar: req.session.avatar ?? null,
    accessLevel: req.session.accessLevel ?? "Lowo Owner",
    authMethod: req.session.authMethod ?? null,
    permissions: "FULL CONTROL",
  });
});

// POST /api/dashboard/auth/logout
router.post("/logout", (req, res): void => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid");
    res.json({ ok: true, message: "Logged out" });
  });
});

export default router;
