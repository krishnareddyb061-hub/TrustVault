# TrustVault Frontend

Enterprise-grade zero-trust secure document-sharing frontend built with **React 19**, **TypeScript**, **Vite**, **Tailwind CSS v4**, **shadcn/ui**, **TanStack Query**, **React Hook Form + Zod**, **Recharts**, **Sonner**, **Motion**, and **Lucide Icons**.

## Setup & Installation

```powershell
cd frontend
npm install
copy .env.example .env
npm run dev
```

The Vite dev server starts at http://127.0.0.1:5173/ and proxies `/api/*` requests to the FastAPI backend at http://127.0.0.1:8000 (configured in `vite.config.ts`).

## Environment Variables

See `.env.example`:
- `VITE_API_BASE_URL` — Empty by default during local Vite development (uses Vite `/api` proxy). Set to your backend API origin for standalone deployments. **Never store R2 credentials or database secrets in `VITE_*` variables.**

## Implemented Pages & Routes

- `/` — Public **Landing Page** (Hero, Trust Highlights, Features, 5-Step Workflow, Differentiators, Security Architecture, Editions, FAQ, Footer)
- `/login`, `/register`, `/forgot-password`, `/reset-password`, `/verify-email`, `/mfa` — Split-screen **Authentication Suite** (`/login` & `/register` connected live to FastAPI; recovery/verify/MFA explicitly indicate pending backend endpoints)
- `/dashboard` — **Overview Dashboard** (KPIs, Recharts 7-day access telemetry & storage distribution, expiring shares, recent documents)
- `/documents`, `/upload` — **Document Management** & Drag-and-Drop Private R2 Uploader (Grid/List toggle, search, filter, sort)
- `/share`, `/documents/:documentId/share` — **6-Step Secure Sharing Wizard** (Recipients, Permissions, Expiry Policies, Dynamic Watermark Config, **Trust Score**, **Secure Share Preview**)
- `/documents/:documentId` — **Document Preview** (Authenticated `/view` streaming, dynamic watermark overlay, server-enforced download gating, browser limitation disclosure, chronological **Access Timeline**)
- `/shared-with-me`, `/shared-by-me`, `/documents/:documentId/permissions` — **Shared Documents Hub & Instant Revocation Center**
- `/access-control` — **Access Control Center** (Live Document-Recipient Permission Matrix, RBAC Summary, Pending Access Requests)
- `/audit`, `/documents/:documentId/audit` — **Audit Logs Explorer** (Multi-filter search, Table + Access Timeline views, CSV/JSON export)
- `/security` — **Security Center** (Live `DENIED`/`FAILURE` anomaly alerts, login failures, expiring shares, revocations)
- `/admin` — **Admin Dashboard** (Global stats, HMAC hash-chain verification, Global Audit Stream, Pending User/Document/Config/Emergency Lockdown controls)
- `/settings`, `/profile` — **User Settings & Active Session**

## Testing & Verification Commands

```powershell
# TypeScript check + production Vite bundle
npm run build

# Oxlint static analysis
npm run lint
```

Backend FastAPI + PostgreSQL integration & security tests (38 tests):

```powershell
cd ..\backend
.\venv\Scripts\pytest.exe -v
```
