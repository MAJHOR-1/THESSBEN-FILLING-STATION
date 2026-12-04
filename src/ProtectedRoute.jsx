import React from 'react';
import { useAuth } from './AuthContext.jsx';

export function ProtectedRoute({ roles, children }) {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return null;
  if (roles && !roles.includes(user.role)) return <main className="auth-page"><section className="card auth-card"><h1>Access denied</h1><p>Your role cannot access this area.</p></section></main>;
  return children;
}
