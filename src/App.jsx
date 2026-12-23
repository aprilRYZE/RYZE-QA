import React, { useEffect, useState } from 'react';
import { supabase } from './supabase.js';
import Queue from './views/Queue.jsx';
import Audits from './views/Audits.jsx';
import Reports from './views/Reports.jsx';
import Settings from './views/Settings.jsx';
import Review from './views/Review.jsx';

function Login() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const submit = async (e) => {
    e.preventDefault();
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) setErr(error.message);
  };
  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <h1>RYZE QA</h1>
        <p className="muted">Sign in with the account your admin created for you.</p>
        <input placeholder="Email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <p className="err">{err}</p>}
        <button className="btn primary">Sign in</button>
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
  if (!profile.active) return <p className="pad">Your account is disabled. Ask an admin.</p>;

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
