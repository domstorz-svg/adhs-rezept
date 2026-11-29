import { useEffect, useState } from 'react';
import { api, ApiError, post } from './api';

type Step = 'password' | 'MFA' | 'MFA_SETUP';

export function Login({ onDone, notice }: { onDone: () => void; notice?: string | null }) {
  const [step, setStep] = useState<Step>('password');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [setup, setSetup] = useState<{ qr: string; secret: string } | null>(null);
  const [accounts, setAccounts] = useState<{ email: string; display_name: string; role: string }[]>([]);
  const [demoCode, setDemoCode] = useState<string | null>(null);

  useEffect(() => { api('/demo-accounts').then(setAccounts).catch(() => {}); }, []);
  useEffect(() => {
    if (step === 'MFA_SETUP' && !setup) post('/auth/mfa/setup').then(setSetup).catch((e: ApiError) => setErr(e.message));
  }, [step, setup]);

  const submitPw = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try {
      const r = await post<{ next: Step }>('/auth/login', { email, password });
      setStep(r.next); setCode('');
    } catch (e) { setErr((e as ApiError).message); } finally { setBusy(false); }
  };
  const submitCode = async (e: React.FormEvent) => {
    e.preventDefault(); setErr(null); setBusy(true);
    try { await post('/auth/mfa/verify', { code }); onDone(); }
    catch (e) {
      const ae = e as ApiError; setErr(ae.message);
      if (ae.message.includes('neu anmelden')) { setStep('password'); setSetup(null); }
    } finally { setBusy(false); }
  };
  const showDemoCode = async () => {
    try { const r = await api<{ code: string }>('/auth/demo-code'); setDemoCode(r.code); setCode(r.code); } catch (e) { setErr((e as ApiError).message); }
  };

  return (
    <div className="login-wrap">
      <div className="login">
        <div>
          <h1>Praxis-Cockpit</h1>
          <p className="sub">{step === 'password' ? 'Anmeldung für Ärztinnen, MPA und Praxisleitung.' : step === 'MFA' ? 'Zweiter Schritt: Code aus deiner Authenticator-App.' : 'Einmalig: Zwei-Faktor einrichten.'}</p>
        </div>
        {notice && step === 'password' && <div className="alert">{notice}</div>}

        {step === 'password' && (
          <form onSubmit={submitPw}>
            <label>E-Mail<input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
            <label>Passwort<input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn go center" disabled={busy}>Weiter</button>
          </form>
        )}

        {step !== 'password' && (
          <form onSubmit={submitCode}>
            {step === 'MFA_SETUP' && setup && (
              <>
                <p className="hint" style={{ margin: 0 }}>Scanne den QR-Code mit einer Authenticator-App (z. B. Microsoft Authenticator, Google Authenticator, 1Password) und gib den 6-stelligen Code ein.</p>
                <img className="qr" src={setup.qr} width={220} height={220} alt="QR-Code für die Authenticator-App" />
                <details><summary className="hint">Code nicht scannbar? Schlüssel anzeigen</summary><div className="secret">{setup.secret}</div></details>
              </>
            )}
            <label>6-stelliger Code
              <input className="code-input" inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))} autoFocus required />
            </label>
            {err && <p className="err" role="alert">{err}</p>}
            <button className="btn go center" disabled={busy || code.length !== 6}>Anmelden</button>
            <button type="button" className="linkbtn" onClick={showDemoCode}>Demo: Code ohne App anzeigen{demoCode ? ` (${demoCode})` : ''}</button>
          </form>
        )}

        {step === 'password' && accounts.length > 0 && (
          <div className="demo-accounts">
            <span>Demo-Konten (Passwort <b className="mono">Demo-Praxis-2026</b>):</span>
            {accounts.map((a) => (
              <button key={a.email} type="button" onClick={() => { setEmail(a.email); setPassword('Demo-Praxis-2026'); }}>
                {a.display_name}<span>{a.role === 'ARZT' ? 'Ärztin/Arzt' : a.role === 'MPA' ? 'MPA' : a.role === 'LEITUNG' ? 'Praxisleitung' : 'Admin'}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
