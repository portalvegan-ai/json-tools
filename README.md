# JSON Repair & Validator

Pay-per-call JSON tools (x402, USDC). Currently in test mode.

- POST /json-check `{"text": "..."}` $0.001
- POST /json-repair `{"text": "..."}` $0.005: syntax fixes only; refuses what it cannot fix safely
- POST /json-validate `{"data": ..., "schema": {...}}` $0.002

Limit: 50,000 characters. See /openapi.json.
