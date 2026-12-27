import { config } from "./config.js";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HotelApiClient {
  constructor() {
    this.lastRequestAt = 0;
    this.queue = Promise.resolve();
  }

  /**
   * Serializes requests with a minimum gap so we never exceed 5 requests/sec.
   */
  enqueue(fn) {
    const run = this.queue.then(async () => {
      const now = Date.now();
      const wait = Math.max(0, config.minRequestGapMs - (now - this.lastRequestAt));
      if (wait > 0) await sleep(wait);
      this.lastRequestAt = Date.now();
      return fn();
    });
    this.queue = run.catch(() => {});
    return run;
  }

  async request(method, path, body = null, retries = 3) {
    return this.enqueue(async () => {
      const url = `${config.apiBase}${path}`;
      const options = {
        method,
        headers: {
          Authorization: `Bearer ${config.apiKey}`,
          "Content-Type": "application/json",
        },
      };
      if (body !== null) {
        options.body = JSON.stringify(body);
      }

      for (let attempt = 1; attempt <= retries; attempt++) {
        try {
          const res = await fetch(url, options);
          const text = await res.text();
          let json = null;
          try {
            json = text ? JSON.parse(text) : {};
          } catch {
            json = { raw: text };
          }

          if (res.ok) {
            return json;
          }

          if ((res.status === 429 || res.status >= 500) && attempt < retries) {
            await sleep(400 * attempt);
            continue;
          }

          const err = new Error(`API ${method} ${path} failed (${res.status}): ${text}`);
          err.status = res.status;
          err.body = json;
          throw err;
        } catch (err) {
          if (attempt < retries && !err.status) {
            await sleep(400 * attempt);
            continue;
          }
          throw err;
        }
      }
    });
  }

  getStatus() {
    return this.request("GET", "/status");
  }

  getRooms() {
    return this.request("GET", "/rooms");
  }

  getBookings() {
    return this.request("GET", "/bookings");
  }

  getEvents(after = 0) {
    return this.request("GET", `/events?after=${after}`);
  }

  assignRoom(bookingId, room) {
    return this.request("POST", "/assign", { booking_id: bookingId, room });
  }

  cleanRoom(room) {
    return this.request("POST", "/clean", { room });
  }

  repairRoom(room) {
    return this.request("POST", "/repair", { room });
  }

  replyMessage(messageId, text, topics, escalate) {
    return this.request("POST", "/reply", {
      message_id: messageId,
      text,
      topics,
      escalate: Boolean(escalate),
    });
  }
}
