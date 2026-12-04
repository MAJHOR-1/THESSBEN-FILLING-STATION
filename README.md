# THESSBEN Filling Station

## Setup

1. Install Node.js 20+ and PostgreSQL 14+.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` and `JWT_SECRET`.
3. Run `npm install`.
4. Run `npm run db:migrate`.
5. Run `npm run db:seed`.
6. Start development with `npm run dev`.

The app is available at `http://localhost:5173`; the API is at `http://localhost:3001`.

## Authentication

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`

Send authenticated requests with `Authorization: Bearer <token>`.

For backwards compatibility, existing local demo endpoints also accept `x-role` and `x-user-id` headers.
