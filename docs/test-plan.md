# Test Plan

| Module / Feature | Test Case | Steps | Expected Result | Result |
|---|---|---|---|---|
| Authentication | Manager role required | Call a manager report with no/attendant role | HTTP 403 | Pending |
| Authentication | Attendant role required | Call shift endpoint without attendant role | HTTP 403 | Pending |
| Shift | Start shift | POST `/api/shifts/start` with opening cash | New active shift returned | Pending |
| Shift | Prevent duplicate shift | Start a second active shift | HTTP 409 | Pending |
| Shift | End shift | POST `/api/shifts/end` with closing cash | Shift has ended_at | Pending |
| Shift | End without active shift | End before starting | HTTP 404 | Pending |
| Voucher | Unknown code | Redeem random code | HTTP 404 | Pending |
| Voucher | Unpaid voucher | Create/pay? no: redeem voucher | HTTP 409 | Pending |
| Voucher | Expired voucher | Redeem a voucher after expiry | HTTP 410 | Pending |
| Voucher | Already redeemed | Redeem same paid voucher twice | HTTP 409 | Pending |
| Voucher | Successful redemption | Pay order, start shift, redeem code | Sale recorded, order redeemed, stock reduced | Pending |
| Walk-in | Valid cash sale | Start shift and submit litres/product/cash | Sale recorded with correct amount | Pending |
| Walk-in | Valid MoMo sale | Submit litres/product/MoMo | Sale recorded | Pending |
| Walk-in | Insufficient stock | Submit litres above stock | HTTP 409 | Pending |
| Walk-in | Invalid litres | Submit zero or negative litres | HTTP 400 | Pending |
| Walk-in | Sale before shift | Submit walk-in with no active shift | HTTP 409 | Pending |
| Reports | Daily report | Create sales and call `/api/reports/daily` | Litres/revenue/transactions match | Pending |
| Reports | Weekly report | Call `/api/reports/weekly` | Seven-day grouped rows | Pending |
| Reports | Product report | Call `/api/reports/by-product` | Totals grouped by fuel | Pending |
| Export | CSV export | GET `/api/reports/export.csv` | CSV attachment with sale fields | Pending |
| UI | Attendant console | Start shift, redeem, and record sale | Green/red feedback and forms work | Pending |
| UI | Manager charts | Open manager dashboard | Daily/product charts update | Pending |
| End-to-end | Full flow | Create order → pay → start shift → redeem → report | Paid redeemed voucher appears in reports | Pending |
