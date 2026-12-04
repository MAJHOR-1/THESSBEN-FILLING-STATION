import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import LoyaltyDashboard from './LoyaltyDashboard.jsx';
import CustomerOrders from './CustomerOrders.jsx';
import { AuthProvider, useAuth } from './AuthContext.jsx';
import { AuthGate } from './AuthPages.jsx';
import { BarChart3, ClipboardList, Droplets, Fuel, LogOut, ReceiptText, ShoppingCart, WalletCards } from 'lucide-react';
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import './styles.css';

const api = (url, options={}) => {
  const token = localStorage.getItem('thessben_token');
  const headers = { 'Content-Type':'application/json', ...(options.headers||{}), ...(token ? { Authorization:`Bearer ${token}` } : { 'x-role':'attendant,manager', 'x-user-id':'attendant-1' }) };
  return fetch(url,{...options,headers}).then(async r=>{const d=await r.json(); if(!r.ok) throw new Error(d.error||'Request failed'); return d});
};

function App(){
  const { user, logout } = useAuth();
  const [view,setView]=useState('attendant'),[shift,setShift]=useState(null),[code,setCode]=useState(''),[result,setResult]=useState(null),[products,setProducts]=useState([]),[walk,setWalk]=useState({product_id:'',litres:'',payment_method:'cash'}),[weekly,setWeekly]=useState([]),[byProduct,setByProduct]=useState([]); 
  const refresh=()=>{api('/api/products').then(setProducts);api('/api/reports/weekly',{headers:{'x-role':'manager'}}).then(setWeekly).catch(()=>{});api('/api/reports/by-product',{headers:{'x-role':'manager'}}).then(setByProduct).catch(()=>{})};
  useEffect(refresh,[]);
  useEffect(()=>{
    const nav=document.querySelector('aside nav');
    if(!nav||nav.querySelector('[data-loyalty-link]'))return;
    const link=document.createElement('a');
    link.href='/loyalty.html';
    link.dataset.loyaltyLink='true';
    link.className='nav-link';
    link.style.cssText='display:block;padding:13px 12px;border-radius:8px;color:#bed0c4;text-decoration:none;font-size:14px';
    link.textContent='Rewards wallet';
    nav.append(link);
    return()=>link.remove();
  },[]);
  if(window.location.pathname==='/loyalty.html')return <LoyaltyDashboard api={api}/>;
  const start=async()=>{try{setResult(null);setShift(await api('/api/shifts/start',{method:'POST',body:JSON.stringify({opening_cash:500})}))}catch(e){setResult({ok:false,text:e.message})}};
  const end=async()=>{try{const s=await api('/api/shifts/end',{method:'POST',body:JSON.stringify({closing_cash:500})});setShift(null);setResult({ok:true,text:`Shift ended — closing cash GHS ${s.closing_cash}`})}catch(e){setResult({ok:false,text:e.message})}};
  const redeem=async()=>{try{await api('/api/vouchers/redeem',{method:'POST',body:JSON.stringify({code})});setResult({ok:true,text:'Voucher redeemed successfully'});setCode('')}catch(e){setResult({ok:false,text:e.message})}};
  const walkSale=async(e)=>{e.preventDefault();try{const d=await api('/api/sales/walk-in',{method:'POST',body:JSON.stringify({...walk,litres:Number(walk.litres),product_id:Number(walk.product_id)})});setResult({ok:true,text:`Sale recorded — GHS ${d.amount.toFixed(2)}`});setWalk({...walk,litres:''});refresh()}catch(e){setResult({ok:false,text:e.message})}};
  return <div className="app"><aside><div className="brand"><Fuel/><div><b>THESSBEN</b><small>FILLING STATION</small></div></div><nav><button className={view==='attendant'? 'active':''} onClick={()=>setView('attendant')}><WalletCards/> Attendant</button><button className={view==='customer'? 'active':''} onClick={()=>setView('customer')}><ClipboardList/> Customer orders</button><button className={view==='manager'? 'active':''} onClick={()=>setView('manager')}><BarChart3/> Manager</button></nav><div className="user"><div className="avatar">A</div><div><b>Attendant</b><small>On duty</small></div></div></aside>
  <main>{view==='customer'?<CustomerOrders api={api} products={products}/>:view==='attendant'?<><header><div><p>ATTENDANT CONSOLE</p><h1>Good morning</h1></div><button className="outline" onClick={shift?end:start}><LogOut/> {shift?'End shift':'Start shift'}</button></header><section className="grid"><article className="card voucher"><div className="title"><ReceiptText/><h2>Redeem voucher</h2></div><label>Voucher code</label><div className="voucherRow"><input value={code} onChange={e=>setCode(e.target.value)} placeholder="Enter voucher code"/><button onClick={redeem}>Redeem</button></div>{result&&<div className={'result '+(result.ok?'success':'danger')}><b>{result.ok?'✓ SUCCESS':'× FAILED'}</b><span>{result.text}</span></div>}</article><article className="card"><div className="title"><ShoppingCart/><h2>Walk-in sale</h2></div><form onSubmit={walkSale}><label>Fuel type</label><select value={walk.product_id} onChange={e=>setWalk({...walk,product_id:e.target.value})} required><option value="">Select product</option>{products.map(p=> <option key={p.id} value={p.id}>{p.name} — GHS {p.price_per_litre}/L</option>)}</select><label>Litres</label><input type="number" min="0.01" step="0.01" value={walk.litres} onChange={e=>setWalk({...walk,litres:e.target.value})} placeholder="0.00" required/><label>Payment method</label><select value={walk.payment_method} onChange={e=>setWalk({...walk,payment_method:e.target.value})}><option value="cash">Cash</option><option value="momo">MoMo</option></select><button className="primary" type="submit">Record sale</button></form></article></section></>:<><header><div><p>MANAGER DASHBOARD</p><h1>Sales overview</h1></div><button className="outline" onClick={()=>window.location='/api/reports/export.csv'}>Export CSV</button></header><section className="metrics"><div><Droplets/><span>Revenue</span><b>GHS {weekly.reduce((n,r)=>n+r.revenue,0).toFixed(2)}</b></div><div><Fuel/><span>Litres sold</span><b>{weekly.reduce((n,r)=>n+r.litres,0).toFixed(2)} L</b></div><div><ReceiptText/><span>Transactions</span><b>{weekly.reduce((n,r)=>n+r.transactions,0)}</b></div></section><section className="charts"><article className="card"><div className="title"><h2>Sales by day</h2></div><ResponsiveContainer width="100%" height={280}><BarChart data={weekly}><CartesianGrid strokeDasharray="3 3"/><XAxis dataKey="date"/><YAxis/><Tooltip/><Bar dataKey="revenue" fill="#188b45" radius={[6,6,0,0]}/></BarChart></ResponsiveContainer></article><article className="card"><div className="title"><h2>By fuel type</h2></div><ResponsiveContainer width="100%" height={280}><BarChart data={byProduct} layout="vertical"><CartesianGrid strokeDasharray="3 3"/><XAxis type="number"/><YAxis type="category" dataKey="product" width={90}/><Tooltip/><Bar dataKey="litres" fill="#d6a84b" radius={[0,6,6,0]}/></BarChart></ResponsiveContainer></article></section></>}</main></div>
}
createRoot(document.getElementById('root')).render(<AuthProvider><AuthGate><App /></AuthGate></AuthProvider>);
