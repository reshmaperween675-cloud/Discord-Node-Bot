import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

interface VerificationDetails {
  userId: string;
  guildId: string;
  ipAddress: string | null;
  country: string | null;
  state: string | null;
  verifiedAt: string | null;
}

export default function VerificationDetailsPage() {
  const params = new URLSearchParams(window.location.search);
  const userId = params.get("userId") ?? "";
  const guildId = params.get("guildId") ?? "";
  const returnTo = `${window.location.pathname}${window.location.search}`;
  const [details, setDetails] = useState<VerificationDetails | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [needsOAuth, setNeedsOAuth] = useState(false);

  useEffect(() => {
    if (!/^\d{17,20}$/.test(userId) || !/^\d{17,20}$/.test(guildId)) {
      setError("This verification link is invalid.");
      setLoading(false);
      return;
    }

    const controller = new AbortController();
    fetch(
      `/api/dashboard/verification/${encodeURIComponent(userId)}?guildId=${encodeURIComponent(guildId)}`,
      { credentials: "include", cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        if (response.status === 401 || response.status === 403) {
          setNeedsOAuth(true);
          throw new Error("Sign in with the configured Lowo owner Discord account to view these details.");
        }
        if (!response.ok) {
          const body = await response.json().catch(() => ({}));
          throw new Error((body as { error?: string }).error ?? "Could not load verification details.");
        }
        return response.json() as Promise<VerificationDetails>;
      })
      .then(setDetails)
      .catch((cause: unknown) => {
        if (cause instanceof DOMException && cause.name === "AbortError") return;
        setError(cause instanceof Error ? cause.message : "Could not load verification details.");
      })
      .finally(() => setLoading(false));

    return () => controller.abort();
  }, [guildId, userId]);

  function startDiscordOAuth() {
    window.location.href = `/api/dashboard/auth/oauth/start?returnTo=${encodeURIComponent(returnTo)}`;
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 p-6">
      <header>
        <h1 className="text-2xl font-semibold">Verification details</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Private security details. Approximate location is based on the stored IP and may be inaccurate.
        </p>
      </header>

      {loading && <p className="text-sm text-muted-foreground">Loading verification details…</p>}
      {!loading && error && (
        <section className="space-y-4 rounded-lg border border-border p-5">
          <p className="text-sm text-destructive">{error}</p>
          {needsOAuth && (
            <Button onClick={startDiscordOAuth}>Continue with Discord</Button>
          )}
        </section>
      )}
      {!loading && details && (
        <dl className="grid gap-4 rounded-lg border border-border p-5 sm:grid-cols-2">
          <div>
            <dt className="text-xs uppercase text-muted-foreground">Discord user ID</dt>
            <dd className="mt-1 break-all font-mono text-sm">{details.userId}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-muted-foreground">Verified at</dt>
            <dd className="mt-1 text-sm">
              {details.verifiedAt ? new Date(details.verifiedAt).toLocaleString() : "Unavailable"}
            </dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-muted-foreground">IP address</dt>
            <dd className="mt-1 break-all font-mono text-sm">{details.ipAddress ?? "Unavailable"}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-muted-foreground">Country</dt>
            <dd className="mt-1 text-sm">{details.country ?? "Unavailable"}</dd>
          </div>
          <div>
            <dt className="text-xs uppercase text-muted-foreground">State / region</dt>
            <dd className="mt-1 text-sm">{details.state ?? "Unavailable"}</dd>
          </div>
        </dl>
      )}
    </div>
  );
}
