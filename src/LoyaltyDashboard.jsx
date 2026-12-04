import React, { useEffect, useState } from 'react';
import { ArrowLeft, Bell, Gift, History, Sparkles } from 'lucide-react';
import './loyalty.css';

const getFallbackHeaders = () => localStorage.getItem('thessben_token') ? {} : { 'x-user-id': 'customer-1' };

export default function LoyaltyDashboard({ api, onBack }) {
  const [wallet, setWallet] = useState(null);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const loadWallet = () => api('/api/loyalty/me', { headers: getFallbackHeaders() }).then(setWallet).catch(e => setError(e.message));

  useEffect(() => { loadWallet(); }, []);

  const redeem = async () => {
    setError('');
    setMessage('');
    try {
      const result = await api('/api/loyalty/redeem', { method: 'POST', headers: getFallbackHeaders(), body: JSON.stringify({}) });
      setMessage(`GHS ${result.discount_ghs.toFixed(2)} discount unlocked.`);
      await loadWallet();
    } catch (e) {
      setError(e.message);
    }
  };

  if (!wallet) return <main className="loyalty-page"><p>{error || 'Loading wallet...'}</p></main>;
  const { account, transactions, notifications, redemption } = wallet;
  const progress = Math.min(100, account.points_balance / redemption.thresholdPoints * 100);

  return <main className="loyalty-page">
    <header className="loyalty-header">
      {onBack
        ? <button type="button" className="loyalty-back" style={{background:'transparent',border:0,padding:0,cursor:'pointer'}} onClick={onBack}><ArrowLeft size={17}/> Station dashboard</button>
        : <a className="loyalty-back" href="/"><ArrowLeft size={17}/> Station dashboard</a>}
      <span className="loyalty-kicker">THESSBEN REWARDS</span>
      <h1>Your loyalty wallet</h1>
      <p>Every qualifying purchase brings your next fuel discount closer.</p>
    </header>
    <section className="loyalty-summary">
      <div className="loyalty-points"><Sparkles/><span>Available points</span><strong>{account.points_balance.toLocaleString()}</strong><small>points</small></div>
      <div className="loyalty-reward">
        <div className="loyalty-reward-heading"><Gift/><div><span>Next reward</span><strong>GHS {redemption.discountGhs.toFixed(2)} off</strong></div></div>
        <div className="loyalty-progress"><span style={{ width: `${progress}%` }}/></div>
        <p>{Math.max(0, redemption.thresholdPoints - account.points_balance)} more points to unlock</p>
        <button className="loyalty-redeem" onClick={redeem} disabled={account.points_balance < redemption.thresholdPoints}>Redeem {redemption.thresholdPoints} points</button>
      </div>
    </section>
    {(message || error) && <p className={error ? 'loyalty-feedback error' : 'loyalty-feedback'}>{error || message}</p>}
    <section className="loyalty-lists">
      <article className="loyalty-list">
        <div className="loyalty-list-heading"><History/><h2>Points history</h2></div>
        {transactions.length ? transactions.map(item => <div className="loyalty-row" key={item.id}><div><strong>{item.reason === 'order_reward' ? 'Purchase reward' : 'Discount redeemed'}</strong><small>{item.created_at}{item.order_id ? ` · Order #${item.order_id}` : ''}</small></div><b className={item.points > 0 ? 'earned' : 'spent'}>{item.points > 0 ? '+' : ''}{item.points}</b></div>) : <p className="loyalty-empty">Your points activity will appear here.</p>}
      </article>
      <article className="loyalty-list">
        <div className="loyalty-list-heading"><Bell/><h2>Notifications</h2></div>
        {notifications.length ? notifications.map(item => <div className="loyalty-row" key={item.id}><div><strong>{item.type.replaceAll('_', ' ')}</strong><small>{item.message}</small><small>{item.created_at} · {item.channel}</small></div><span className={`notification-status ${item.status}`}>{item.status}</span></div>) : <p className="loyalty-empty">No notifications yet.</p>}
      </article>
    </section>
  </main>;
}
