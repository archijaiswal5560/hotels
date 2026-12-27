# Azzurro Hotel Manager

Automated Node.js operations manager for the Azzurro Hotels simulation API.

## Features
- **Rate-Limited API Client (`src/api.js`)**: Serializes HTTP requests to stay safely under the 5 requests/second limit with automatic retries on transient errors.
- **Event-Driven State Machine (`src/hotelManager.js`)**: Polls `GET /events` as the real-time source of truth and periodically reconciles `GET /rooms`.
- **Rule-Based Room Assignment (`src/comments.js`)**: Enforces `step_free` (Floor 1), room size constraints (upgrades allowed, downgrades blocked), and scores rooms against guest comments (floor preferences, quiet/away from lift, companion proximity).
- **Housekeeping & Maintenance (`src/hotelManager.js`)**: Manages the 2-cleaner queue (prioritizing Floor 1 for waiting `step_free` guests and oldest dirty rooms, never entering occupied rooms) and 1-person repair queue.
- **Guest Messaging (`src/messages.js`)**: Classifies messages into valid `topics`, prioritizes safety issues, sets `escalate: true` strictly for `refund` or `safety`, and never promises refunds.
- **Notice Alerts & Manual CLI (`src/manual.js`)**: Highlights mid-day `notice` events in the terminal and provides a CLI for manual API actions if needed.

## Setup
1. Requires **Node.js 18+** (uses built-in `fetch` and `--env-file`).
2. Copy `.env.example` to `.env` and add your API key:
   ```bash
   cp .env.example .env
   ```
3. Start the manager right after starting a practice or final day:
   ```bash
   npm start
   ```

## Manual CLI Helper
```bash
npm run manual -- status
npm run manual -- rooms
npm run manual -- assign <booking_id> <room>
npm run manual -- clean <room>
npm run manual -- repair <room>
npm run manual -- reply <message_id> "<text>" question false
```
