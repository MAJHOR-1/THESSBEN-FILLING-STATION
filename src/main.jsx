import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import LoyaltyDashboard from './LoyaltyDashboard.jsx';
import CustomerOrders from './CustomerOrders.jsx';
import { AuthProvider, useAuth } from './AuthContext.jsx';
import { AuthGate } from './AuthPages.jsx';
import { BarChart3, ClipboardList, Droplets, Fuel, Gift, LogOut, Plus, ReceiptText, ShoppingCart, WalletCards } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import './styles.css';

const api = (url, options = {}) => {
  const token = localStorage.getItem('thessben_token');
  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
    ...(token ? { Authorization: `Bearer ${token}` } : { 'x-role': 'attendant,manager', 'x-user-id': 'attendant-1' })
  };
  return fetch(url, { ...options, headers }).then(async r => {
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Request failed');
    return d;
  });
};

const defaultViewForRole = role => (role === 'manager' ? 'manager' : role === 'customer' ? 'customer' : 'attendant');

function App() {
  const { user, logout } = useAuth();
  const [view, setView] = useState(() => defaultViewForRole(user?.role));
  const [shift, setShift] = useState(null);
  const [shiftCash, setShiftCash] = useState('500');
  const [code, setCode] = useState('');
  const [voucherResult, setVoucherResult] = useState(null);
  const [walkResult, setWalkResult] = useState(null);
  const [products, setProducts] = useState([]);
  const [walk, setWalk] = useState({ product_id: '', litres: '', payment_method: 'cash' });
  const [weekly, setWeekly] = useState([]);
  const [byProduct, setByProduct] = useState([]);
  const [restockAmount, setRestockAmount] = useState({});
  const [newProduct, setNewProduct] = useState({ name: '', price_per_litre: '', stock_litres: '', low_stock_threshold: '100' });
  const [managerResult, setManagerResult] = useState(null);

  useEffect(() => {
    setView(defaultViewForRole(user?.role));
  }, [user?.role]);

  const refresh = () => {
    api('/api/products').then(setProducts).catch(() => {});
    if (user?.role === 'attendant') {
      api('/api/shifts/current').then(setShift).catch(() => {});
    }
    if (user?.role === 'manager') {
      api('/api/reports/weekly').then(setWeekly).catch(() => {});
      api('/api/reports/by-product').then(setByProduct).catch(() => {});
    }
  };

  useEffect(refresh, [user?.id, user?.role]);

  if (window.location.pathname === '/loyalty.html') {
    return <LoyaltyDashboard api={api} />;
  }

  const start = async () => {
    try {
      setVoucherResult(null);
      setWalkResult(null);
      const started = await api('/api/shifts/start', {
        method: 'POST',
        body: JSON.stringify({ opening_cash: Number(shiftCash || 0) })
      });
      setShift(started);
      setVoucherResult({ ok: true, text: `Shift started (opening cash GHS ${Number(started.opening_cash).toFixed(2)})` });
    } catch (e) {
      setVoucherResult({ ok: false, text: e.message });
    }
  };

  const end = async () => {
    try {
      const s = await api('/api/shifts/end', {
        method: 'POST',
        body: JSON.stringify({ closing_cash: Number(shiftCash || 0) })
      });
      setShift(null);
      setVoucherResult({ ok: true, text: `Shift ended — closing cash GHS ${Number(s.closing_cash).toFixed(2)}` });
    } catch (e) {
      setVoucherResult({ ok: false, text: e.message });
    }
  };

  const redeem = async () => {
    try {
      await api('/api/vouchers/redeem', { method: 'POST', body: JSON.stringify({ code: code.trim() }) });
      setVoucherResult({ ok: true, text: 'Voucher redeemed successfully' });
      setCode('');
      refresh();
    } catch (e) {
      setVoucherResult({ ok: false, text: e.message });
    }
  };

  const selectedProduct = products.find(p => String(p.id) === String(walk.product_id));
  const walkTotal = selectedProduct && Number(walk.litres) > 0
    ? (selectedProduct.price_per_litre * Number(walk.litres)).toFixed(2)
    : null;

  const walkSale = async e => {
    e.preventDefault();
    try {
      const d = await api('/api/sales/walk-in', {
        method: 'POST',
        body: JSON.stringify({ ...walk, litres: Number(walk.litres), product_id: Number(walk.product_id) })
      });
      setWalkResult({ ok: true, text: `Sale recorded — GHS ${d.amount.toFixed(2)}` });
      setWalk({ ...walk, litres: '' });
      refresh();
    } catch (e) {
      setWalkResult({ ok: false, text: e.message });
    }
  };

  const exportCsv = async () => {
    try {
      const token = localStorage.getItem('thessben_token');
      const res = await fetch('/api/reports/export.csv', {
        headers: token ? { Authorization: `Bearer ${token}` } : { 'x-role': 'manager' }
      });
      if (!res.ok) throw new Error('Failed to export CSV');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'sales.csv';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setManagerResult({ ok: false, text: e.message });
    }
  };

  const restockProduct = async id => {
    const litres = Number(restockAmount[id]);
    if (!litres || litres <= 0) {
      setManagerResult({ ok: false, text: 'Enter a positive litres amount to restock' });
      return;
    }
    try {
      await api(`/api/products/${id}/restock`, { method: 'POST', body: JSON.stringify({ litres }) });
      setRestockAmount({ ...restockAmount, [id]: '' });
      setManagerResult({ ok: true, text: `Restocked +${litres} L` });
      refresh();
    } catch (e) {
      setManagerResult({ ok: false, text: e.message });
    }
  };

  const addProduct = async e => {
    e.preventDefault();
    try {
      await api('/api/products', {
        method: 'POST',
        body: JSON.stringify({
          name: newProduct.name,
          price_per_litre: Number(newProduct.price_per_litre),
          stock_litres: Number(newProduct.stock_litres || 0),
          low_stock_threshold: Number(newProduct.low_stock_threshold || 100)
        })
      });
      setNewProduct({ name: '', price_per_litre: '', stock_litres: '', low_stock_threshold: '100' });
      setManagerResult({ ok: true, text: 'Fuel product added' });
      refresh();
    } catch (e) {
      setManagerResult({ ok: false, text: e.message });
    }
  };

  const role = user?.role || 'customer';

  return (
    <div className="app">
      <aside>
        <div className="brand">
          <Fuel />
          <div><b>THESSBEN</b><small>FILLING STATION</small></div>
        </div>
        <nav>
          {role === 'attendant' && (
            <button className={view === 'attendant' ? 'active' : ''} onClick={() => setView('attendant')}>
              <WalletCards /> Attendant
            </button>
          )}
          {role === 'customer' && (
            <>
              <button className={view === 'customer' ? 'active' : ''} onClick={() => setView('customer')}>
                <ClipboardList /> Customer orders
              </button>
              <button className={view === 'loyalty' ? 'active' : ''} onClick={() => setView('loyalty')}>
                <Gift /> Rewards wallet
              </button>
            </>
          )}
          {role === 'manager' && (
            <button className={view === 'manager' ? 'active' : ''} onClick={() => setView('manager')}>
              <BarChart3 /> Manager
            </button>
          )}
          <button className="mobile-signout" onClick={logout} title="Sign out">
            <LogOut /> Sign out
          </button>
        </nav>
        <div className="user">
          <div className="avatar">{(user?.full_name?.[0] || role[0] || 'U').toUpperCase()}</div>
          <div><b>{user?.full_name || 'User'}</b><small>{role}</small></div>
          <button className="outline" style={{ marginLeft: 'auto', padding: '6px 10px', fontSize: '12px' }} onClick={logout} title="Sign out">
            <LogOut size={14} /> Sign out
          </button>
        </div>
      </aside>
      <main>
        {view === 'customer' ? (
          <CustomerOrders api={api} products={products} />
        ) : view === 'loyalty' ? (
          <LoyaltyDashboard api={api} onBack={() => setView('customer')} />
        ) : view === 'attendant' ? (
          <>
            <header>
              <div><p>ATTENDANT CONSOLE</p><h1>Good morning</h1></div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '13px', fontWeight: 600, color: shift ? '#188b45' : '#64748b' }}>
                  {shift ? '● Shift active' : '○ No active shift'}
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={shiftCash}
                  onChange={e => setShiftCash(e.target.value)}
                  placeholder="Cash (GHS)"
                  style={{ width: '120px', padding: '9px 10px' }}
                  title={shift ? 'Closing cash (GHS)' : 'Opening cash (GHS)'}
                />
                <button className="outline" onClick={shift ? end : start}>
                  <LogOut size={16} /> {shift ? 'End shift' : 'Start shift'}
                </button>
              </div>
            </header>
            <section className="grid">
              <article className="card voucher">
                <div className="title"><ReceiptText /><h2>Redeem voucher</h2></div>
                <label>Voucher code</label>
                <div className="voucherRow">
                  <input value={code} onChange={e => setCode(e.target.value)} placeholder="Enter voucher code" />
                  <button onClick={redeem}>Redeem</button>
                </div>
                {voucherResult && (
                  <div className={'result ' + (voucherResult.ok ? 'success' : 'danger')}>
                    <b>{voucherResult.ok ? '✓ SUCCESS' : '× FAILED'}</b>
                    <span>{voucherResult.text}</span>
                  </div>
                )}
              </article>
              <article className="card">
                <div className="title"><ShoppingCart /><h2>Walk-in sale</h2></div>
                <form onSubmit={walkSale}>
                  <label>Fuel type</label>
                  <select value={walk.product_id} onChange={e => setWalk({ ...walk, product_id: e.target.value })} required>
                    <option value="">Select product</option>
                    {products.map(p => (
                      <option key={p.id} value={p.id}>
                        {p.name} — GHS {p.price_per_litre}/L ({Number(p.stock_litres).toFixed(1)} L left)
                      </option>
                    ))}
                  </select>
                  <label>Litres</label>
                  <input type="number" min="0.01" step="0.01" value={walk.litres} onChange={e => setWalk({ ...walk, litres: e.target.value })} placeholder="0.00" required />
                  <label>Payment method</label>
                  <select value={walk.payment_method} onChange={e => setWalk({ ...walk, payment_method: e.target.value })}>
                    <option value="cash">Cash</option>
                    <option value="momo">MoMo</option>
                  </select>
                  {walkTotal && (
                    <div style={{ margin: '10px 0 0', fontWeight: 600, color: '#188b45' }}>
                      Estimated total: GHS {walkTotal}
                    </div>
                  )}
                  <button className="primary" type="submit">Record sale</button>
                </form>
                {walkResult && (
                  <div className={'result ' + (walkResult.ok ? 'success' : 'danger')}>
                    <b>{walkResult.ok ? '✓ SUCCESS' : '× FAILED'}</b>
                    <span>{walkResult.text}</span>
                  </div>
                )}
              </article>
            </section>
          </>
        ) : (
          <>
            <header>
              <div><p>MANAGER DASHBOARD</p><h1>Sales overview</h1></div>
              <button className="outline" onClick={exportCsv}>Export CSV</button>
            </header>
            {managerResult && (
              <div className={'customer-notice ' + (managerResult.ok ? 'success' : 'danger')}>
                {managerResult.text}
              </div>
            )}
            <section className="metrics">
              <div><Droplets /><span>Revenue</span><b>GHS {weekly.reduce((n, r) => n + r.revenue, 0).toFixed(2)}</b></div>
              <div><Fuel /><span>Litres sold</span><b>{weekly.reduce((n, r) => n + r.litres, 0).toFixed(2)} L</b></div>
              <div><ReceiptText /><span>Transactions</span><b>{weekly.reduce((n, r) => n + r.transactions, 0)}</b></div>
            </section>
            <section className="charts">
              <article className="card">
                <div className="title"><h2>Sales by day</h2></div>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={weekly}>
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis dataKey="date" />
                    <YAxis />
                    <Tooltip />
                    <Bar dataKey="revenue" fill="#188b45" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </article>
              <article className="card">
                <div className="title"><h2>By fuel type</h2></div>
                <ResponsiveContainer width="100%" height={280}>
                  <BarChart data={byProduct} layout="vertical">
                    <CartesianGrid strokeDasharray="3 3" />
                    <XAxis type="number" />
                    <YAxis type="category" dataKey="product" width={90} />
                    <Tooltip />
                    <Bar dataKey="litres" fill="#d6a84b" radius={[0, 6, 6, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </article>
            </section>
            <section className="grid" style={{ marginTop: '22px' }}>
              <article className="card">
                <div className="title"><Fuel /><h2>Fuel inventory &amp; restock</h2></div>
                <div className="order-list">
                  {products.map(p => (
                    <div className="order-item" key={p.id} style={{ alignItems: 'center' }}>
                      <div>
                        <b>{p.name} — GHS {p.price_per_litre}/L</b>
                        <small style={{ color: p.low_stock ? '#b64a3d' : '#7a877f', fontWeight: p.low_stock ? 600 : 400 }}>
                          {Number(p.stock_litres).toFixed(2)} L in tank {p.low_stock ? '· LOW STOCK' : ''}
                        </small>
                      </div>
                      <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                        <input
                          type="number"
                          min="1"
                          step="1"
                          placeholder="Litres"
                          value={restockAmount[p.id] || ''}
                          onChange={e => setRestockAmount({ ...restockAmount, [p.id]: e.target.value })}
                          style={{ width: '100px', padding: '8px 10px' }}
                        />
                        <button type="button" className="outline" onClick={() => restockProduct(p.id)}>Restock</button>
                      </div>
                    </div>
                  ))}
                </div>
              </article>
              <article className="card">
                <div className="title"><Plus /><h2>Add fuel product</h2></div>
                <form onSubmit={addProduct}>
                  <label>Product name</label>
                  <input value={newProduct.name} onChange={e => setNewProduct({ ...newProduct, name: e.target.value })} placeholder="e.g. Diesel" required />
                  <label>Price per litre (GHS)</label>
                  <input type="number" min="0.01" step="0.01" value={newProduct.price_per_litre} onChange={e => setNewProduct({ ...newProduct, price_per_litre: e.target.value })} placeholder="14.80" required />
                  <label>Initial stock (Litres)</label>
                  <input type="number" min="0" step="0.01" value={newProduct.stock_litres} onChange={e => setNewProduct({ ...newProduct, stock_litres: e.target.value })} placeholder="5000" required />
                  <button className="primary" type="submit">Add product</button>
                </form>
              </article>
            </section>
          </>
        )}
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<AuthProvider><AuthGate><App /></AuthGate></AuthProvider>);
