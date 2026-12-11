"use client";
import { useState } from "react";
import { ArrowRight, Leaf, LockKeyhole } from "lucide-react";
export default function Login({ localInvite }: { localInvite: boolean }) {
  const [register, setRegister] = useState(false), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError("");
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/auth", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mode: register ? "register" : "login", name: form.get("name"), password: form.get("password"), invite: form.get("invite") || "" }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error); location.reload();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not sign in."); } finally { setBusy(false); }
  }
  return <main className="login-page"><div className="login-story"><a className="brand" href="/"><span className="brand-icon"><Leaf size={22} /></span>weektable<span className="brand-dot">.</span></a><div><span className="eyebrow">A PLACE FOR YOUR EVERYDAY</span><h1>Good weeks<br />start at<br /><em>your table.</em></h1><p>Less “what’s for dinner?”<br />More time for everything else.</p></div><span className="story-footer">MEALS · RECIPES · GROCERIES · TOGETHER</span></div><section className="login-card"><span className="little-icon"><LockKeyhole size={23} /></span><h2>{register ? "Make yourself at home." : "Welcome to the table."}</h2><p>{register ? "Join your household with your own account." : "Your household’s week, all in one place."}</p><form onSubmit={submit}><label>Your name<input name="name" autoComplete="username" maxLength={60} required /></label><label>Password<input name="password" type="password" minLength={10} maxLength={128} autoComplete={register ? "new-password" : "current-password"} required /></label>{register && <label>Household invite code<input name="invite" required autoComplete="off" />{localInvite && <small>Local development code: <code>welcome-home</code></small>}</label>}{error && <p className="error" role="alert">{error}</p>}<button className="button primary" disabled={busy}>{busy ? "One moment…" : register ? "Join household" : "Sign in"}<ArrowRight size={17} /></button></form><button className="text-button" onClick={() => { setRegister(!register); setError(""); }}>{register ? "Already have an account? Sign in" : "First time here? Join your household"}</button></section></main>;
}
