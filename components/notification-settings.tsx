"use client";
import { useEffect, useState } from "react";
import { defaultNotificationPreferences, notificationKinds, notificationLabels, type NotificationPreferences } from "@/lib/notification-schema";

export function NotificationSettings({ name }: { name: string }) {
  const [preferences, setPreferences] = useState<NotificationPreferences>(structuredClone(defaultNotificationPreferences));
  const [loading, setLoading] = useState(true), [busy, setBusy] = useState(false), [configured, setConfigured] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(""), [notice, setNotice] = useState(""), [deliveryError, setDeliveryError] = useState(false);
  useEffect(() => {
    let active = true;
    fetch("/api/notifications", { cache: "no-store" }).then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "E-mailvoorkeuren ophalen is niet gelukt.");
      if (active) { setPreferences(data.preferences); setConfigured(data.configured); setDeliveryError(data.delivery?.status === "failed"); setLoaded(true); }
    }).catch(error => { if (active) setError(error.message); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);
  return <section className="panel settings-section notification-settings" aria-label="Persoonlijke e-mailmeldingen">
    <div className="section-heading"><div><h2>E-mailmeldingen</h2><p>Alleen voor jou, {name}. Ieder gezinslid kiest zelf wat die ontvangt.</p></div></div>
    {loading ? <p role="status">E-mailvoorkeuren laden…</p> : loaded && <form className="stack-form" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError(""); setNotice("");
      try {
        const response = await fetch("/api/notifications", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(preferences) });
        const data = await response.json(); if (!response.ok) throw new Error(data.error || "Opslaan is niet gelukt.");
        setPreferences(data.preferences); setNotice("Je persoonlijke e-mailvoorkeuren zijn opgeslagen.");
      } catch (error) { setError(error instanceof Error ? error.message : "Opslaan is niet gelukt."); }
      finally { setBusy(false); }
    }}>
      <label>Jouw e-mailadres<input type="email" autoComplete="email" maxLength={254} required={preferences.enabled} value={preferences.email} onChange={event => setPreferences({ ...preferences, email: event.target.value.trim() })} /></label>
      <label className="checkbox-label"><input type="checkbox" checked={preferences.enabled} onChange={event => setPreferences({ ...preferences, enabled: event.target.checked })} />E-mailmeldingen ontvangen</label>
      <fieldset disabled={!preferences.enabled || busy}><legend>Welke momenten wil je ontvangen?</legend>
        {notificationKinds.map(kind => <label className="checkbox-label" key={kind}><input type="checkbox" checked={preferences.categories[kind]} onChange={event => setPreferences({ ...preferences, categories: { ...preferences.categories, [kind]: event.target.checked } })} />{notificationLabels[kind]}</label>)}
        <div className="form-grid"><label>Bestelherinnering vóór de bezorgdag<select disabled={!preferences.categories.order_reminder} value={preferences.reminderDaysBefore} onChange={event => setPreferences({ ...preferences, reminderDaysBefore: Number(event.target.value) })}>{[1, 2, 3, 4, 5, 6].map(days => <option value={days} key={days}>{days} {days === 1 ? "dag" : "dagen"} van tevoren</option>)}</select></label><label>Tijdstip bestelherinnering<input type="time" required disabled={!preferences.categories.order_reminder} value={preferences.reminderTime} onChange={event => setPreferences({ ...preferences, reminderTime: event.target.value })} /></label></div>
      </fieldset>
      <p className="form-note">Tijden gebruiken de tijdzone van je huishouden. Menu en Jumbo-lijst worden waar mogelijk in één mail samengevoegd. Elke mail bevat een afmeldlink zonder inloggen. De bestelherinnering weet niet of je al bij Jumbo hebt besteld.</p>
      {!configured && <p className="form-note">E-mailverzending is nog niet ingesteld op de server. Je kunt je voorkeuren alvast opslaan; er worden nog geen mails verstuurd.</p>}
      {deliveryError && <p className="error">De laatste e-mail kon niet worden verstuurd. Controleer je e-mailadres en de e-mailinstellingen van de server.</p>}
      {notice && <p role="status">{notice}</p>}
      <button className="button primary" disabled={busy}>{busy ? "Opslaan…" : "E-mailvoorkeuren opslaan"}</button>
    </form>}
    {error && <p className="error" role="alert">{error}</p>}
  </section>;
}
