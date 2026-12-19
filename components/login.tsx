"use client";
import { useEffect, useState } from "react";
import { ArrowRight, Leaf, LockKeyhole } from "lucide-react";
export default function Login({ localInvite }: { localInvite: boolean }) {
  const [register, setRegister] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const [inviteLink, setInviteLink] = useState("");
  useEffect(() => {
    const token = new URLSearchParams(location.hash.slice(1)).get("join");
    if (token && /^link_[A-Za-z0-9_-]{43}$/.test(token)) {
      setInviteLink(token);
      setRegister(true);
    }
  }, []);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: register ? "register" : "login", name: form.get("name"), password: form.get("password"), invite: form.get("invite") || "", inviteLink: register ? inviteLink || undefined : undefined }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error); if (inviteLink) history.replaceState(null, "", location.pathname + location.search); location.reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Inloggen is niet gelukt."); } finally { setBusy(false); }
  }
  return <main className="login-page"><div className="login-story"><a className="brand" href="/"><span className="brand-icon"><Leaf size={22} /></span>weektable<span className="brand-dot">.</span></a><div><span className="eyebrow">RUIMTE VOOR ELKE DAG</span><h1>Een fijne week<br />begint aan<br /><em>jouw tafel.</em></h1><p>Minder ‘wat eten we vandaag?’<br />Meer tijd voor al het andere.</p></div><span className="story-footer">MAALTIJDEN · RECEPTEN · BOODSCHAPPEN · SAMEN</span></div><section className="login-card"><span className="little-icon"><LockKeyhole size={23} /></span><h2>{register ? "Voel je thuis." : "Welkom aan tafel."}</h2><p>{register ? "Sluit je met je eigen account aan bij je huishouden." : "De week van je huishouden, op één plek."}</p><form onSubmit={submit}><label>Je naam<input name="name" autoComplete="username" maxLength={60} required /></label><label>Wachtwoord<input name="password" type="password" minLength={10} maxLength={128} autoComplete={register ? "new-password" : "current-password"} required /></label>{register && !inviteLink && <label>Uitnodigingscode<input name="invite" required autoComplete="off" />{localInvite && <small>Lokale ontwikkelcode: <code>welcome-home</code></small>}</label>}{error && <p className="error" role="alert">{error}</p>}<button className="button primary" disabled={busy}>{busy ? "Even geduld…" : register ? "Aansluiten bij huishouden" : "Inloggen"}<ArrowRight size={17} /></button></form><button className="text-button" onClick={() => { setRegister(!register); setError(""); }}>{register ? "Heb je al een account? Log in" : "Nieuw hier? Sluit je aan bij je huishouden"}</button></section></main>;
}
