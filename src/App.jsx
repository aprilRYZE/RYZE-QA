import React, { useEffect, useState } from 'react';
import { supabase } from './supabase.js';
import Queue from './views/Queue.jsx';
import Audits from './views/Audits.jsx';
import Reports from './views/Reports.jsx';
import Settings from './views/Settings.jsx';
import Review from './views/Review.jsx';
import { Avatar, Icons } from './ui.jsx';

function Login() {
  const [mode, setMode] = useState('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [info, setInfo] = useState('');
  const [busy, setBusy] = useState(false);

  const switchTo = (m) => { setMode(m); setErr(''); setInfo(''); };

  const submit = async (e) => {
    e.preventDefault();
    setErr(''); setInfo(''); setBusy(true);
    if (mode === 'signin' || mode === 'admin') {
      const { data, error } = await supabase.auth.signInWithPassword({ email, password });
      if (error) setErr(error.message);
      else if (mode === 'admin') {
        // Admin sign-in only lets admins through; the role itself is enforced by the database.
        const { data: p } = await supabase.from('profiles').select('role,active').eq('id', data.user.id).single();
        if (!p || p.role !== 'admin' || !p.active) {
          await supabase.auth.signOut();
          setErr('This account is not an admin. Use the regular sign-in instead.');
        }
      }
    } else {
      if (!name.trim()) { setBusy(false); return setErr('Please enter your name.'); }
      if (password.length < 8) { setBusy(false); return setErr('Password must be at least 8 characters.'); }
      const { data, error } = await supabase.auth.signUp({
        email, password,
        options: { data: { full_name: name.trim() }, emailRedirectTo: window.location.origin },
      });
      if (error) setErr(error.message);
      else if (data.session) setInfo('Account created.');
      else setInfo('Account created. You can sign in now; an admin may need to approve your access first.');
    }
    setBusy(false);
  };

  return (
    <div className="login">
      <form onSubmit={submit} className="card">
        <div className="brand">RYZE<span> QA</span></div>
        <p className="muted">{mode === 'signin' ? 'Sign in to continue.' : mode === 'admin' ? 'Admin sign in.' : 'Create your account.'}</p>
        {mode === 'signup' && <input placeholder="Full name" value={name} onChange={(e) => setName(e.target.value)} />}
        <input placeholder="Work email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} />
        <input placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        {err && <p className="err">{err}</p>}
        {info && <p className="okText">{info}</p>}
        <button className="btn primary" disabled={busy}>{mode === 'signup' ? 'Create account' : mode === 'admin' ? 'Sign in as admin' : 'Sign in'}</button>
        <div className="row between small">
          {mode !== 'signin' && <button type="button" className="link" onClick={() => switchTo('signin')}>Sign in</button>}
          {mode !== 'signup' && <button type="button" className="link" onClick={() => switchTo('signup')}>Create an account</button>}
          {mode !== 'admin' && <button type="button" className="link" onClick={() => switchTo('admin')}>Admin sign in</button>}
        </div>
      </form>
    </div>
  );
}

export default function App() {
  const [session, setSession] = useState(undefined);
  const [profile, setProfile] = useState(null);
  const [tab, setTab] = useState('queue');
  const [openId, setOpenId] = useState(null);
  const [profileErr, setProfileErr] = useState(null);
  const [pendingCount, setPendingCount] = useState(0);
  const [profileTried, setProfileTried] = useState(false);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setProfile(null); setProfileErr(null); setProfileTried(false); return; }
    setProfileTried(false);
    supabase.from('profiles').select('*').eq('id', session.user.id).single().then(({ data, error }) => {
      setProfile(data);
      setProfileErr(error ? error.message : null);
      setProfileTried(true);
    });
  }, [session]);

  useEffect(() => {
    if (!profile?.active) return;
    supabase.from('audits').select('id', { count: 'exact', head: true })
      .eq('assigned_qa', profile.id).eq('review_status', 'pending')
      .then(({ count }) => setPendingCount(count || 0));
  }, [profile, tab, openId]);

  if (session === undefined) return <p className="pad">Loading…</p>;
  if (!session) return <Login />;
  if (!profile && !profileTried) return <p className="pad">Loading profile…</p>;
  if (!profile) {
    return (
      <div className="login">
        <div className="card" style={{ maxWidth: 560 }}>
          <h1>Account not set up</h1>
          <p>You are signed in as <b>{session.user.email}</b>, but there is no profile record for this account yet.</p>
          <p className="muted small">Database message: {profileErr || 'no row found'}</p>
          <p>Ask an admin to check the account in Supabase. If you are the first admin, run the profile SQL from the setup instructions, or run <code>supabase/schema.sql</code> first if the database is new.</p>
          <button className="btn" onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </div>
    );
  }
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
    ['queue', 'My Reviews', Icons.inbox],
    ['audits', 'All Audits', Icons.list],
    ['reports', 'Reports', Icons.chart],
    ...(isAdmin ? [['settings', 'Settings', Icons.gear]] : []),
  ];

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="logo"><b>RYZE</b><span>QA</span></div>
        <nav className="nav">
          {tabs.map(([k, label, Icon]) => (
            <button key={k} className={tab === k && !openId ? 'on' : ''} onClick={() => { setTab(k); setOpenId(null); }}>
              <Icon /> {label}
              {k === 'queue' && pendingCount > 0 && <span className="count">{pendingCount}</span>}
            </button>
          ))}
        </nav>
        <div className="user">
          <Avatar name={profile.full_name} />
          <div className="who"><b>{profile.full_name}</b><span>{profile.role}</span></div>
          <button onClick={() => supabase.auth.signOut()}>Sign out</button>
        </div>
      </aside>
      <main className="content">
        {openId ? (
          <Review id={openId} profile={profile} onBack={() => setOpenId(null)} onOpen={setOpenId} />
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
    </div>
  );
}
