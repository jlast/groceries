"use client";

import { useState } from "react";
import { Share2 } from "lucide-react";

export function HouseholdInvite() {
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function createLink() {
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/invitations", { method: "POST" });
      const { token, error } = await response.json();
      if (!response.ok) throw new Error(error);
      setLink(`${location.origin}/#join=${encodeURIComponent(token)}`);
      setMessage("");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "De uitnodiging kon niet worden gemaakt.");
    } finally { setBusy(false); }
  }

  return <div className="household-invite">
    {!link && <button type="button" className="button" onClick={createLink} disabled={busy}><Share2 size={16} />{busy ? "Uitnodiging maken…" : "Iemand uitnodigen"}</button>}
    {link && <>
      <label>Uitnodigingslink<input value={link} readOnly onFocus={event => event.currentTarget.select()} /></label>
      <div className="invite-actions">
        {typeof navigator.share === "function" && <button type="button" className="button primary" onClick={async () => {
          try { await navigator.share({ title: "Uitnodiging voor Weektable", url: link }); }
          catch (failure) { if (!(failure instanceof Error && failure.name === "AbortError")) setError("Delen lukte niet. Kopieer de link en deel die zelf."); }
        }}>Deel link</button>}
        <button type="button" className="button" onClick={async () => {
          try { await navigator.clipboard.writeText(link); setMessage("Link gekopieerd."); }
          catch { setError("Selecteer en kopieer de link uit het tekstveld."); }
        }}>Kopieer link</button>
      </div>
      <p className="form-note">De link is 24 uur geldig en kan één keer worden gebruikt.</p>
    </>}
    {message && <p role="status">{message}</p>}
    {error && <p className="error" role="alert">{error}</p>}
  </div>;
}
