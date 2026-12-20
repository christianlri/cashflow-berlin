# Private budget coach

The existing Vercel deployment serves /coach.html and a stateless Streamable HTTP MCP endpoint at /api/mcp. Only clients sending Authorization Bearer with the personal key are supported. Keep the key out of URLs, logs, prompts and source control. Rotate by replacing the sole owner_hash in cashflow.coach_settings with the SHA-256 hex of a newly generated 36-byte random base64url key. Revoke by removing the row. The key grants access to the plan and the ability to add records. No anonymous or arbitrary SQL access.

The existing GCP_PROJECT_ID and GCP_CREDENTIALS configure the server. Use the private coach_settings table with owner_hash and settings JSON string (months, travel, rates, manual and drive file ID). The separate coach_ledger contains id, dt, account, merchant, category, amount, currency, eur, status and changed. The service identity must be able to edit only the specified Drive snapshot. The snapshot contains aggregate amounts and dates. Retry sync after any Drive failure. Do not copy the ledger into the public dashboard.

MCP tools are budget, manual, quote and record. Pass items with date (ISO), merchant, account, amount (positive), currency, category, optional reference and status. Confirmation is mandatory for persistence. Reuse an identical reference when settling a pending charge. Changed amounts or names require reconciliation. Quotes are additive, not bank forecasts. Run node --test test/coach.test.js with Node 22 or later. No bank or Drive writes in tests.

The mobile reader uses the pre-existing Gemini endpoint only on explicit request. Check OCR carefully. For manual import paste pipe-delimited text with one purchase per line. No scheduled bank imports. Existing unrelated legacy endpoints have their own security model.
