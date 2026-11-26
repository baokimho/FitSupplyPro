import { useState } from "react";
import type { FormEvent } from "react";
import { ApiClient } from "./api";
import { Link, navigate } from "./navigation";
import { errorMessage } from "./types";
import { Empty, ErrorMessage } from "./ui";

export default function Auth({ client, mode, next, signedIn, currentUserId }: {
  client: ApiClient;
  mode: "login" | "register";
  next: string;
  signedIn: (next: string | null) => Promise<void>;
  currentUserId?: string;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [registeredUserId, setRegisteredUserId] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); if (busy) return;
    const data = new FormData(event.currentTarget);
    setBusy(true); setError("");
    try {
      const user = await client.authenticate(mode, { email: String(data.get("email")).trim(), password: String(data.get("password")), ...(mode === "register" ? { name: String(data.get("name")).trim() } : {}) });
      if (mode === "register") setRegisteredUserId(user.id);
      await signedIn(mode === "register" ? null : next);
    }
    catch (failure) { setError(errorMessage(failure)); }
    finally { setBusy(false); }
  }
  if (currentUserId) {
    return <section className="container page-section">
      {registeredUserId === currentUserId
        ? <Empty title="Account created successfully">
          <p id="registration-success" className="success-message">Your account is ready and you’re signed in.</p>
          <button type="button" className="button primary" aria-describedby="registration-success" autoFocus onClick={() => navigate(next, true)}>Continue</button>
        </Empty>
        : <Empty title="You’re already signed in.">
          <Link href="/account" className="button primary">Your account</Link>
          <Link href="/shop" className="text-link">Keep exploring</Link>
        </Empty>}
    </section>;
  }
  return <section className="container page-section auth-layout"><div className="auth-story"><p className="eyebrow">A LITTLE STRONGER. EVERY DAY.</p><h1>{mode === "login" ? "Good to have\nyou back." : "Your next chapter\nstarts here."}</h1><p>Keep your gear, orders and progress in one place.</p><img src="/images/bands.svg" alt="Resistance bands for your next training session" /></div><div className="panel auth-panel"><h2>{mode === "login" ? "Sign in" : "Create your account"}</h2><p className="muted">{mode === "login" ? "Pick up where you left off." : "A few details. A fresh start."}</p><form onSubmit={submit} className="stack"><fieldset disabled={busy}>{mode === "register" && <label className="field">Full name<input name="name" autoComplete="name" minLength={3} maxLength={100} required /></label>}<label className="field">Email address<input name="email" type="email" autoComplete="email" maxLength={254} required /></label><label className="field">Password<input name="password" type="password" autoComplete={mode === "login" ? "current-password" : "new-password"} minLength={mode === "register" ? 12 : 1} maxLength={128} required /></label>{mode === "register" && <p className="muted">Use at least 12 characters.</p>}<ErrorMessage>{error}</ErrorMessage><button className="button primary full-width" type="submit">{busy ? "Please wait…" : mode === "login" ? "Sign in" : "Create account"}</button></fieldset></form><p className="auth-switch">{mode === "login" ? "New here? " : "Already part of the lineup? "}<Link className="text-link" href={`/${mode === "login" ? "register" : "login"}?next=${encodeURIComponent(next)}`}>{mode === "login" ? "Create an account" : "Sign in"}</Link></p><Link className="text-link" href="/shop">Keep exploring equipment</Link></div></section>;
}
