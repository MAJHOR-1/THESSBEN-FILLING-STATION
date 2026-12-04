import React, { createContext, useContext, useEffect, useState } from 'react';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = localStorage.getItem('thessben_token');
    if (!token) { setLoading(false); return; }
    fetch('/api/auth/me', { headers: { Authorization: `Bearer ${token}` } })
      .then(async response => response.ok ? response.json() : Promise.reject())
      .then(setUser)
      .catch(() => localStorage.removeItem('thessben_token'))
      .finally(() => setLoading(false));
  }, []);

  const authenticate = async (path, payload) => {
    const response = await fetch(path, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Authentication failed');
    localStorage.setItem('thessben_token', data.token);
    setUser(data.user);
    return data.user;
  };

  const login = payload => authenticate('/api/auth/login', payload);
  const register = payload => authenticate('/api/auth/register', payload);
  const logout = () => { localStorage.removeItem('thessben_token'); setUser(null); };

  return <AuthContext.Provider value={{ user, loading, login, register, logout }}>{children}</AuthContext.Provider>;
}

export function useAuth() { return useContext(AuthContext); }
