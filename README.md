# GroMart — E-Commerce Grocery Platform with 7-Level MLM & Pickup Point Model

Built with **Node.js**, **Express**, and **SQLite (`node:sqlite`)**.

## Quick Start

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser.

Run automated business-logic tests:
```bash
npm test
```

## Demo Accounts (Pre-seeded)

| Role | Email / Member Code | Password |
|---|---|---|
| **Super Admin** | `admin@gromart.in` (`GM100001`) | `Admin@123` |
| **Root Member** | `root@gromart.in` (`GM100002`) | `Member@123` |
| **Level-1 Member** | `priya@gromart.in` (`GM100003`) | `Member@123` |
| **Pickup Point Owner** | `pickup1@gromart.in` (`GM100004`) | `Pickup@123` |

## Implemented Business Rules
- **Manual MRP & RP**: Super Admin enters product MRP and Retail Points (RP) manually.
- **RP to INR Conversion**: `1 RP = ₹0.10` (`10 RP = ₹1.00`).
- **7-Level Generation Plan**: `20%`, `17%`, `14%`, `11%`, `8%`, `5%`, `2%` of Order RP in INR distributed to upline sponsors on delivery.
- **Pickup Point Commissions**: `20%` of Order RP in INR to Pickup Point Owner + `3%` of Order RP in INR to the Member who referred the Pickup Point.
- **Mandatory Pickup Point Checkout**: Orders cannot be placed without selecting an approved Pickup Point (Online or Cash payment).
- **Monthly Payout (10th of Month)**:
  - `5% TDS + 5% Admin Charges` (or `20% TDS + 5% Admin Charges` if PAN is missing/invalid).
  - `₹2,500` minimum previous-month grocery purchase rule (puts payout `ON_HOLD` if not met).
  - Single-button payout generator with **Bulk Bank Transfer CSV** export.
