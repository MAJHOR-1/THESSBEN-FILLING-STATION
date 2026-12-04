import React, { useState } from 'react';
import { useAuth } from './AuthContext.jsx';

export function AuthGate({ children }) {
  const { user, loading } = useAuth();
  if (loading) return <div className="auth-page"><p>Loading…</p></div>;
  return user ? children : <AuthPages />;
}

function AuthPages() {
  const [mode, setMode] = useState('login');
  const { login, register } = useAuth();
  const [form, setForm] = useState({ full_name: '', phone: '', email: '', password: '', role: 'customer' });
  const [error, setError] = useState('');

  const submit = async event => {
    event.preventEvent?.();
    event.preventDefault();
    setError('');
    try { mode === 'login' ? await login({ email: form.email, password: form.password }) : await register(form); }
    catch (e) { setError(e.message); }
  };
  const set = key => event => setForm({ ...form, [key]: event.target.value });

  return <div className="auth-page"><form className="card auth-card" onSubmit={submit}>
    <div className="brand auth-brand"><div><b>THESSBEN</b><small>FILLING STATION</small></div></div>
    <h1>{mode === 'login' ? 'Sign in' : 'Create account'}</h1>
    {mode === 'register' && <><label>Full name</label><input value={form.full_name} onChange={set('full_name')} required /><label>Phone</label><input value={form.phone} onChange={set('phone')} /><label>Role</label><select value={form.role} onChange={set('role')}><option value="customer">Customer</option><option value="attendant">Attendant</option><option value="manager">Manager</option></select></>}
    <label>Email</label><input type="email" value={form.email} onChange={set('email')} required />
    <label>Password</label><input type="password" minLength="8" value={form.password} onChange={set('password')} required />
    {error && <div className="result danger"><b>ERROR</b><span>{error}</span></div>}
    <button className="primary" type="submit">{mode === 'login' ? 'Sign in' : 'Register'}</button>
    <button type="button" className="auth-switch" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>{mode === 'login' ? 'Create an account' : 'Already have an account?'}</button>
  </form></div>;
}
