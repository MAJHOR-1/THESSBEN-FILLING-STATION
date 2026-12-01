# Loyalty and SMS Integration

## Rules

`server/config/loyaltyRules.js` defines points earned per GHS spent and the points/discount redemption threshold. The current defaults award 1 point per GHS 10 and exchange 100 points for GHS 10 off.

## SMS configuration

Set `ARKESEL_API_KEY`, `ARKESEL_SENDER_ID`, and `MANAGER_PHONE` in the server environment. `ARKESEL_ENDPOINT` can override the default Arkesel v2 send endpoint. Set `SMS_GATEWAY=fake` to record simulated sends locally without contacting a provider. Failed sends are retried up to three attempts and every outcome is stored in `notifications`.

## Event integration

The API exports `domainEvents` from `server/index.js`. Member 3's payment service should publish `order.paid` with an order containing `id`, `customer_id`, `customer_phone`, `amount`, and `voucher_code`. The local demo payment route publishes the same event. Point awards are idempotent by order ID.

Member 2's stock service should publish `low_stock` with `{ product }`, where the product has `name` and `stock_litres`, when its low-stock flag changes to true. The included stock reducer emits this event when stock crosses the configured product threshold.

## API

- `GET /api/loyalty/me` returns the signed-in customer's account, points ledger, notifications, and redemption rules.
- `POST /api/loyalty/redeem` consumes the configured threshold and returns the discount entitlement and remaining points.
- `GET /api/notifications/me` returns recent SMS notification history.
