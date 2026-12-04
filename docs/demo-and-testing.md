# Three-minute demonstration

| Time | Clerk and manager actions | Evidence to show |
|---|---|---|
| 0:00–0:30 | Open Order desk and Inventory. Introduce AI Medha, the order-desk problem, and the two Sharma Stores branches. | 360 pieces of detergent powder in a fresh seeded database. |
| 0:30–1:00 | In configured Live mode say “Sharma Stores ke liye 10 carton detergent book karo.” Clarify Civil Lines. Interrupt with “Ruko, 10 nahi, 6 carton. Delivery kal.” | Playback stops, corrected draft shows 6 cartons and an explicit delivery date. |
| 1:00–1:35 | Request credit approval. Open the separate manager screen, inspect exact revision and approve. | ₹49,000 current exposure, ₹3,420 order, ₹52,420 projected and ₹50,000 limit. |
| 1:35–2:10 | Wait for read-back. After it ends say “confirm order”. If transcript verification fails, review the displayed fields and explicitly select Confirm and save order. | Show the receipt and speak the backend-generated ID in Live mode. |
| 2:10–2:40 | Reload the clerk tab, open inventory and orders. Show the approval and action history. | One saved receipt, 72 reserved pieces, 288 available. |
| 2:40–3:00 | Open session metrics and describe the next distributor pilot. Optionally cancel in the manager’s Orders view. | Actual tool timings, completion duration and reservation release. |

Without voice credentials, introduce the demonstration as **local text mode**. Use the README's commands in place of speech. The local path makes genuine backend writes. It does not record Gemini timing or synthesize voice.

## Automated checks

Use the commands in the README. Unit tests create independent temporary SQLite databases and cover in-policy and over-limit orders, exact paise arithmetic, calendar resolution, ambiguous accounts/products, multi-line orders, stock contention, revision invalidation, approval expiry, rejected and unauthorized actions, lost responses and repeated cancellation. Speech-controller tests feed mock events. They do not measure a model. The Edge/Chromium smoke script runs real clerk and manager contexts against an isolated API instance, checks a reloaded receipt and verifies stock. It also checks the mobile editor and takes screenshots under artifacts/.

## Manual voice and measurement protocol

- Use HTTPS or localhost, consent to microphone use, and check the selected device. Run the main scenario with a headset. Repeat with speakers and with recorded counter noise at a documented level. Record denied permission, unplugged microphone, interruption, stale approvals and reconnect results separately.
- Run 30 scripted tasks across Hindi, English and Hinglish. Include ambiguous accounts and products, unit corrections, retries and unrelated speech during confirmation. Record script, language, expected order, actual receipt, approval, duration and outcome. Count clarification separately from wrong commits. The proposal's targets are 27 correct tasks out of 30, zero duplicate orders during retry tests and approval for every restricted commit. Those are acceptance targets.
- Compare manual and voice entry on the same orders with the same operator. Alternate entry methods. Record median/p95 first response, end-to-end time, wrong saved orders and completion rate. Audio timing starts at the last locally detected speech frame, so ambient noise affects the estimate. First playback is estimated from the browser audio clock and device latency. Tool duration includes transaction work. Total completion runs from draft creation to commit and includes manager wait. Same-process durations use monotonic clocks. Across a restart completion uses persisted wall-clock timestamps.
- The UI shows a dash before a timing sample exists. Saved orders, declined domain actions and duplicate prevention are actual persisted counts. Model cost stays **Not measured**. For a paid pilot collect actual usage metadata, apply approved model rates and include hosting/database costs per completed order. No cost or accuracy target has been presented as measured.

