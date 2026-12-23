import React from 'react';
import { createRoot } from 'react-dom/client';
import './styles.css';

const root = createRoot(document.getElementById('root'));

// Show a readable message instead of a blank page if the build is missing its Supabase settings.
if (!import.meta.env.VITE_SUPABASE_URL || !import.meta.env.VITE_SUPABASE_ANON_KEY) {
  root.render(
    <div className="login">
      <div className="card" style={{ maxWidth: 520 }}>
        <h1>Setup needed</h1>
        <p>This site was built without its Supabase settings.</p>
        <p>In Netlify → Site configuration → Environment variables, add <b>VITE_SUPABASE_URL</b> and <b>VITE_SUPABASE_ANON_KEY</b>, then choose <b>Deploys → Trigger deploy → Clear cache and deploy site</b>.</p>
      </div>
    </div>,
  );
} else {
  import('./App.jsx').then(({ default: App }) => root.render(<App />));
}
