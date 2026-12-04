# Architecture and workflow

```mermaid
flowchart LR
  Clerk[Clerk browser] -->|Authenticated REST| API[FastAPI workflow]
  Clerk <-->|WebSocket PCM and control events| Bridge[Voice controller]
  Bridge <-->|Vertex AI native audio and tool calls| Gemini[Gemini Live]
  Bridge -->|Schema checked tools| API
  Manager[Manager browser] -->|Authenticated decision| API
  API -->|Organization transaction| DB[(SQLite or Firestore)]
```

```mermaid
stateDiagram-v2
  [*] --> draft
  draft --> approval_required: credit exception
  draft --> insufficient_stock: stock check
  insufficient_stock --> draft: edit
  draft --> ready_for_confirmation: within policy
  approval_required --> awaiting_approval: request
  awaiting_approval --> rejected: manager rejects
  awaiting_approval --> ready_for_confirmation: manager approves
  awaiting_approval --> approval_required: expires
  rejected --> draft: material change
  ready_for_confirmation --> draft: material change
  ready_for_confirmation --> confirmed: matching clerk confirmation
  confirmed --> committed: validate and reserve atomically
  committed --> cancelled: manager releases once
```

Stored draft state records the last transition. Validation also derives the effective state at read and commit time so time expiry, changed exposure and competing inventory writes take effect. A correction increments the revision, replaces the affected fields and clears both approval and confirmation. Submitted approval data includes the retailer, all lines, units, prices, projected exposure and delivery. Revalidation compares these terms. A changed quote requires review again. The original account and SKU IDs remain in the versioned draft and order lines.

## Trust and persistence

The backend derives organization and role from a verified identity. Google credentials stay on the server. For local sign-in the backend issues an opaque, expiring bearer token to a loopback client. Firebase custom claims authorize cloud users. Browser-supplied fields have no role-setting capability. A draft belongs to one clerk and is keyed by the tab’s session ID. Catalog and order lists are shared within this single distributor.

The SDK sends a read-back from a backend quote. The controller checks its output transcript against the prescribed summary and waits for the browser to acknowledge that the audio queue drained. Only the following exact affirmative input transcript, assembled from Gemini input events, can satisfy the speech gate. The accepted phrases are **confirm order**, **order pakka karo** and **ऑर्डर पक्का करो**. An interruption clears the pending voice challenge. The model has no confirm tool. A signed-in clerk can independently confirm the displayed summary in the UI. Both paths persist the same confirmation event with session, revision and challenge. The prescribed spoken summary is English in this prototype. Native Hindi/Hinglish conversation remains available before and after it. If spoken fields cannot be matched, use the displayed review.

The model transcription and browser playback acknowledgement are trusted input signals at the prototype boundary. They do not establish speaker identity. Physical button use and end-user microphone input both depend on the authenticated clerk session. The receipt and spoken success depend on a database result.

SQLite serializes transactions with BEGIN IMMEDIATE. Firestore reads organization-scoped documents inside a transaction, stages mutations, then writes them after all reads. The order, reservation, credit commitment, operation key, receipt reference and audit event commit together. Retrying the same committed draft recovers its order even with a lost response. Duplicate requests add an audit entry. Cancellation retains the receipt, changes status and releases both resources exactly once. Firestore retries have no external side effects.

## API

| Method and route | Purpose |
|---|---|
| GET /health, /ready | Process health and seeded database readiness |
| GET /api/config | Public mode flags and public Firebase web key |
| POST /api/local/{clerk or manager} | Local-only identity issuance |
| GET /api/workspace/{session} | Authenticated snapshot of own draft, catalog, approvals, receipts and measurements |
| POST /api/command/{session} | Clerk text grammar. JSON fields revision and text |
| POST /api/tool/{session}/{name} | Validated workflow action |
| GET /api/schemas | Machine-readable JSON Schemas for every action |
| WS /api/live/{session} | First text frame is the bearer token, then PCM bytes and JSON controls |

REST clients send Authorization: Bearer TOKEN. JSON body cap is 16 KiB. The WebSocket checks the Origin allowlist and verifies its first frame before connecting to Vertex. Use the launcher's Uvicorn frame cap. The session is limited to 15 minutes or remaining token lifetime. Per-process connection and request limits suit a single hackathon instance. Frontend and backend share one origin in the built app.

| Action | Arguments | Outcome |
|---|---|---|
| find_customer / find_product | query | resolved or clarification and candidate IDs |
| new_draft | empty object | Owned draft, creating it once |
| update_order_draft | revision, optional customer ID, delivery, lines | Updated revision. Each line has product ID, positive integer quantity and unit carton or piece. Supplied lines replace the entire basket. |
| validate_order | revision | Quote, available stock, current/projected credit and effective policy state |
| request_credit_approval | revision | Pending approval with immutable terms and expiry |
| get_approval_status | empty object | Effective state and persisted draft or saved order |
| decide | approval, revision, decision, optional reason | Authenticated manager's decision |
| prepare_order_confirmation | revision | Validated read-back and per-review challenge |
| confirm | revision, challenge | Accepted explicit human confirmation |
| commit_order | revision, request_id | Backend order or original receipt on retry |
| get_order_status / cancel_order | order_id | Receipt or manager-authorized cancellation |

The Live tool list excludes new_draft, confirm, decide and cancel_order. The controller creates/recovers the draft. Manager decisions and cancellation use authenticated REST. Errors return a status and message, including stale, insufficient_stock, approval_required, confirmation_required and denied. REST uses 401 for missing/expired authentication, 403 for denied actions, 409 for conflicts, and 422 for invalid route or envelope data. The backend owns all amounts in integer paise. Inventory is counted in pieces.

## Voice transport

The browser AudioContext resamples to 16 kHz. An AudioWorklet sends continuous 30 ms mono signed 16-bit PCM frames. The backend forwards them through the SDK. The browser plays 24 kHz output at its native source rate. Echo cancellation and noise suppression are requested from the device. An interruption stops scheduled sources and invalidates the playback marker. Model tool-call IDs are tracked for cancellation. Version checks and confirmation are repeated in the transaction. Reconnection uses a recent SDK resumption handle on the same process and reloads the authoritative draft. A fresh session can always continue from the saved draft. An approval transition triggers a fresh backend state update to Gemini.

