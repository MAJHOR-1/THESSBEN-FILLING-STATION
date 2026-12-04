import React, { useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext.jsx';

const getFallbackHeaders = () => localStorage.getItem('thessben_token') ? {} : { 'x-user-id': 'customer-1' };

export default function CustomerOrders({ api, products }) {
  const { user } = useAuth();
  const [productId, setProductId] = useState('');
  const [litres, setLitres] = useState('');
  const [email, setEmail] = useState(user?.email || '');
  const [orders, setOrders] = useState([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const selectedProduct = products.find(product => String(product.id) === productId);
  const total = useMemo(
    () => selectedProduct && Number(litres) > 0 ? selectedProduct.price_per_litre * Number(litres) : 0,
    [selectedProduct, litres]
  );

  useEffect(() => {
    if (user?.email && !email) setEmail(user.email);
  }, [user]);

  const loadOrders = async () => {
    setOrders(await api('/api/orders/mine', { headers: getFallbackHeaders() }));
  };

  useEffect(() => {
    loadOrders().catch(requestError => setError(requestError.message));
    const params = new URLSearchParams(window.location.search);
    const reference = params.get('reference') || params.get('trxref');
    if (params.get('payment') === 'return' && reference) {
      api(`/api/payments/verify?reference=${encodeURIComponent(reference)}`, { headers: getFallbackHeaders() })
        .then(order => setMessage(`Payment confirmed. Voucher: ${order.voucher_code || 'processing'}`))
        .catch(requestError => setError(requestError.message))
        .finally(() => loadOrders().catch(requestError => setError(requestError.message)));
    }
  }, []);

  const createOrder = async event => {
    event.preventDefault();
    setError('');
    setMessage('');
    try {
      const order = await api('/api/orders', {
        method: 'POST',
        headers: getFallbackHeaders(),
        body: JSON.stringify({
          customer_id: user?.id || 'customer-1',
          customer_phone: user?.phone || null,
          customer_email: email || null,
          product_id: Number(productId),
          litres: Number(litres)
        })
      });
      const payment = await api(`/api/orders/${order.id}/pay`, {
        method: 'POST',
        headers: getFallbackHeaders(),
        body: JSON.stringify({})
      });
      if (payment.authorization_url) {
        window.location.assign(payment.authorization_url);
        return;
      }
      setMessage(`Order paid. Voucher: ${payment.voucher_code || 'processing'}`);
      setLitres('');
      await loadOrders();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  return (
    <>
      <header>
        <div><p>FUEL PRE-ORDERS</p><h1>{new URLSearchParams(window.location.search).get('payment') === 'return' ? 'Payment return' : 'Order fuel'}</h1></div>
      </header>
      {message && <div className="customer-notice success" role="status">{message}</div>}
      {error && <div className="customer-notice danger" role="alert">{error}</div>}
      <section className="customer-grid">
        <article className="card">
          <div className="title"><h2>Place an order</h2></div>
          <form onSubmit={createOrder}>
            <label htmlFor="order-product">Fuel type</label>
            <select id="order-product" value={productId} onChange={event => setProductId(event.target.value)} required>
              <option value="">Select product</option>
              {products.map(product => <option key={product.id} value={product.id}>{product.name} — GHS {product.price_per_litre}/L</option>)}
            </select>
            <label htmlFor="order-litres">Litres</label>
            <input id="order-litres" type="number" min="0.01" step="0.01" value={litres} onChange={event => setLitres(event.target.value)} required />
            <label htmlFor="order-email">Email for payment receipt</label>
            <input id="order-email" type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" required />
            <p className="order-total">Estimated total <b>GHS {total.toFixed(2)}</b></p>
            <button className="primary" type="submit">Continue to payment</button>
          </form>
        </article>
        <article className="card">
          <div className="title"><h2>My Orders</h2></div>
          {orders.length === 0 ? <p className="empty-orders">Your orders will appear here.</p> : (
            <div className="order-list">
              {orders.map(order => (
                <div className="order-item" key={order.id}>
                  <div><b>{order.product_name || 'Fuel'} · {order.litres} L</b><small>GHS {Number(order.total_amount ?? order.amount).toFixed(2)}</small></div>
                  <div className="order-status"><span>{order.status}</span><b>{order.voucher_code || 'Voucher issued after payment'}</b></div>
                </div>
              ))}
            </div>
          )}
        </article>
      </section>
    </>
  );
}
