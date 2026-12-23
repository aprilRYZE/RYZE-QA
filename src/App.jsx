import React, { useEffect, useState } from 'react';
import { supabase } from './supabase.js';
import Queue from './views/Queue.jsx';
import Audits from './views/Audits.jsx';
import Reports from './views/Reports.jsx';
import Settings from './views/Settings.jsx';
import Review from './views/Review.jsx';

function Login() {
  const [mode, setMode] = useState('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setErr(''); setInfo(''); setBusy(true);
    if (mode === 'signin') {
      const { error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setErr(error.message);
    } else {
      if (!name.trim()) { setBusy(false); return setErr('Please enter your name.'); }
      if (password.length < 8) { setBusy(false); return setErr('Password must be at least 8 characters.'); }
      const { data, error } = await supabase.auth.signUp({
        email, password,
        options: { data: { full_name: name.trim() }, emailRedirectTo: window.location.origin },
      });
      if (error) setErr(error.message);
      else if (data.session) setInfo('Account created.');
      else setInfo('Account created. Check your email and click the confirmation link, then sign in. An admin may also need to approve your access.');
    }
    setBusy(false);
  };

  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <h1>RYZE QA</h1>
        <p className="muted">{mode === 'signin' ? 'Sign in to continue.' : 'Create your account.'}</p>
        {mode === 'signup' && <input placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />}
        <input placeholder="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <p className="err">{err}</p>}
        {info && <p className="okText">{info}</p>}
        <button className="btn primary" disabled={busy}>{mode === 'signin' ? 'Sign in' : 'Create account'}</button>
        <button type="button" className="link" onClick={() => { setMode(mode === 'signin' ? 'signup' : 'signin'); setErr(''); setInfo(''); }}>
          {mode === 'signin' ? 'New here? Create an account' : 'Already have an account? Sign in'}
        </button>
      </form>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState('queue');
  const [openId, setOpenId] = useState(null);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return setProfile(null);
    supabase.from('profiles').select('*').eq('id', session.user.id).single().then(({ data }) => setProfile(data));
  }, [session]);

  if (session === undefined) return <p className="pad">Loading…</p>;
  if (!session) return <Login />;
  if (!profile) return <p className="pad">Loading profile…</p>;
  if (!profile.active) {
    return (
      <div className="login">
        <div className="card">
          <h1>Waiting for approval</h1>
          <p className="muted">Your account ({profile.email}) was created. An admin needs to approve it before you can see any tickets. Check back soon.</p>
          <button className="btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </div>
    );
  }

  const isAdmin = profile.role === 'admin';
  const tabs = [
    ['queue', 'My Reviews'],
    ['audits', 'All Audits'],
    ['reports', 'Reports'],
    ...(isAdmin ? [['settings', 'Settings']] : []),
  ];

  return (
    <>
      <header className="top">
        <b className="brand">RYZE QA</b>
        <nav>
          {tabs.map(([k, label]) => (
            <button key={k} className={tab === k ? 'on' : ''} onClick={() => { setTab(k); setOpenId(null); }}>{label}</button>
          ))}
        </nav>
        <span className="who">{profile.full_name} · {profile.role}
          <button className="link" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </span>
      </header>
      <main>
        {openId ? (
          <Review id={openId} profile={profile} onBack={() => setOpenId(null)} />
        ) : tab === 'queue' ? (
          <Queue profile={profile} onOpen={setOpenId} />
        ) : tab === 'audits' ? (
          <Audits onOpen={setOpenId} />
        ) : tab === 'reports' ? (
          <Reports onOpen={setOpenId} />
        ) : (
          <Settings />
        )}
      </main>
    </>
  );
}
