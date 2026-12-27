import { config } from "./config.js";
import { selectBestRoom, inferFloor, inferRoomType } from "./comments.js";
import { analyzeMessage } from "./messages.js";
import { minutesBetween, parseHotelMinutes } from "./time.js";

export class HotelManager {
  constructor(api, logger) {
    this.api = api;
    this.logger = logger;
    this.hotelTime = null;
    this.afterEventId = 0;
    this.seenEventIds = new Set();

    this.rooms = new Map(); // roomNumber -> room object
    this.bookings = new Map(); // booking_id -> booking object
    this.waitingGuests = new Map(); // booking_id -> { booking_id, arrivedAt, needsMove }

    this.cleaningRooms = new Set(); // roomNumbers currently being cleaned
    this.repairingRooms = new Set(); // roomNumbers currently being repaired
    this.repairBusyUntil = null; // hotelMinutes
    this.pendingRepairs = []; // [{ room, bookingId, requestedAt, reason }]
    this.pendingVerifications = new Map(); // booking_id -> { room, assignedAt, attempts }
    this.repliedMessages = new Set();
    this.pendingMessages = []; // [{ message_id, booking_id, text, receivedAt, analysis }]

    this.blockedRooms = new Set();
    this.blockedFloors = new Set();
    this.roomUnblockAt = new Map(); // roomNumber -> hotelMinutes
    this.floorUnblockAt = new Map(); // floorNumber -> hotelMinutes
    this.notices = [];
    this.tickCount = 0;
  }

  async init() {
    await this.syncRooms();
    await this.syncBookings();
    this.logger.info(this.hotelTime, "Initialized hotel state", {
      rooms: this.rooms.size,
      bookings: this.bookings.size,
    });
  }

  async syncRooms() {
    const res = await this.api.getRooms();
    if (res.hotel_time) this.hotelTime = res.hotel_time;
    const list = Array.isArray(res) ? res : res.rooms || [];
    for (const r of list) {
      const existing = this.rooms.get(r.room) || {};
      this.rooms.set(r.room, {
        ...existing,
        ...r,
        floor: r.floor ?? inferFloor(r.room),
        type: r.type ?? inferRoomType(r.room),
        dirtySince: r.clean ? null : existing.dirtySince || this.hotelTime,
      });
      if (r.cleaner_inside) {
        this.cleaningRooms.add(r.room);
      } else {
        this.cleaningRooms.delete(r.room);
      }
    }
  }

  async syncBookings() {
    const res = await this.api.getBookings();
    if (res.hotel_time) this.hotelTime = res.hotel_time;
    const list = Array.isArray(res) ? res : res.bookings || [];
    let added = 0;
    for (const b of list) {
      const existing = this.bookings.get(b.booking_id);
      if (!existing) {
        added++;
        this.bookings.set(b.booking_id, { ...b });
      } else {
        // /bookings can be up to 1 hotel hour out of date: never overwrite live room/status
        const merged = { ...b, ...existing };
        if (!existing.room && b.room) merged.room = b.room;
        if (!existing.room_type && b.room_type) merged.room_type = b.room_type;
        if (!existing.comment && b.comment) merged.comment = b.comment;
        if (existing.step_free === undefined && b.step_free !== undefined) merged.step_free = b.step_free;
        this.bookings.set(b.booking_id, merged);
      }
    }
    if (added > 0 && this.tickCount > 0) {
      this.logger.info(this.hotelTime, `Synced ${added} new bookings from /bookings (total: ${this.bookings.size})`);
    }
  }

  async pollEvents() {
    let keepFetching = true;
    while (keepFetching) {
      const res = await this.api.getEvents(this.afterEventId);
      if (res.hotel_time) this.hotelTime = res.hotel_time;

      const events = Array.isArray(res) ? res : res.events || [];
      for (const ev of events) {
        const evId = ev.event_id;
        if (evId !== undefined && this.seenEventIds.has(evId)) {
          continue;
        }
        if (evId !== undefined) {
          this.seenEventIds.add(evId);
        }
        await this.handleEvent(ev);
      }

      const nextCursor = res.next ?? res.next_after;
      if (nextCursor !== undefined && nextCursor !== null) {
        this.afterEventId = nextCursor;
      } else if (events.length > 0) {
        const lastId = events[events.length - 1].event_id;
        if (lastId !== undefined) {
          this.afterEventId = lastId;
        }
      }

      keepFetching = events.length >= 50;
    }
  }

  async handleEvent(ev) {
    const { type, occurred_at, data = {} } = ev;
    const ht = occurred_at || this.hotelTime;

    switch (type) {
      case "booking.created": {
        const b = data.booking || data;
        if (b.booking_id) {
          const existing = this.bookings.get(b.booking_id) || {};
          this.bookings.set(b.booking_id, { ...existing, ...b });
          this.logger.info(ht, `Booking created: ${b.booking_id}`, {
            guest: b.guest,
            room_type: b.room_type,
            step_free: b.step_free,
            comment: b.comment,
          });
        }
        break;
      }

      case "booking.changed": {
        const id = data.booking_id;
        if (id) {
          const existing = this.bookings.get(id) || { booking_id: id };
          const changes = data.changes || data;
          this.bookings.set(id, { ...existing, ...changes });
          this.logger.info(ht, `Booking changed: ${id}`, changes);
        }
        break;
      }

      case "booking.cancelled": {
        const id = data.booking_id;
        if (id) {
          const existing = this.bookings.get(id);
          if (existing) existing.status = "cancelled";
          this.waitingGuests.delete(id);
          this.logger.info(ht, `Booking cancelled: ${id}`);
        }
        break;
      }

      case "guest.arrived": {
        const id = data.booking_id;
        if (id) {
          let booking = this.bookings.get(id);
          if (!booking || !booking.room_type) {
            await this.syncBookings();
            booking = this.bookings.get(id);
          }
          booking = { ...(booking || {}), booking_id: id, ...data, status: "arrived" };
          this.bookings.set(id, booking);
          this.waitingGuests.set(id, { booking_id: id, arrivedAt: ht, needsMove: false });
          this.logger.info(ht, `Guest arrived: ${id}`, {
            guest: booking.guest,
            room_type: booking.room_type,
            step_free: booking.step_free,
            comment: booking.comment,
          });
        }
        break;
      }

      case "guest.checked_out": {
        const { booking_id, room } = data;
        if (booking_id) {
          const b = this.bookings.get(booking_id);
          if (b) b.status = "checked_out";
          this.waitingGuests.delete(booking_id);
        }
        if (room) {
          const r = this.rooms.get(room);
          if (r) {
            r.occupied_by = null;
            r.clean = false;
            r.dirtySince = ht;
          }
        }
        this.logger.info(ht, `Guest checked out`, { booking_id, room });
        break;
      }

      case "message.received": {
        const { message_id, booking_id, text } = data;
        if (message_id && !this.repliedMessages.has(message_id)) {
          const analysis = analyzeMessage(text);
          this.pendingMessages.push({
            message_id,
            booking_id,
            text,
            receivedAt: ht,
            analysis,
          });
          this.logger.info(ht, `Message received: ${message_id}`, {
            booking_id,
            topics: analysis.topics,
            escalate: analysis.escalate,
            needsRepair: analysis.needsRepair,
            text,
          });

          if (analysis.needsRepair) {
            const roomNum = this.findRoomForBooking(booking_id);
            if (roomNum) {
              this.queueRepair(roomNum, booking_id, ht, text);
            } else {
              this.logger.warn(ht, `Repair requested for booking ${booking_id}, but no room found yet`);
            }
          }
        }
        break;
      }

      case "cleaning.finished": {
        const { room } = data;
        if (room) {
          this.cleaningRooms.delete(room);
          const r = this.rooms.get(room);
          if (r) {
            r.clean = true;
            r.cleaner_inside = false;
            r.dirtySince = null;
          }
          this.logger.info(ht, `Cleaning finished: room ${room}`);
        }
        break;
      }

      case "repair.finished": {
        const { room } = data;
        if (room) {
          this.repairingRooms.delete(room);
          this.logger.info(ht, `Repair finished: room ${room}`);
        }
        break;
      }

      case "notice": {
        const text = data.text || JSON.stringify(data);
        this.notices.push({ occurred_at: ht, text });
        this.logger.notice(ht, text);
        await this.handleNotice(text, ht);
        break;
      }

      default: {
        this.logger.info(ht, `Unhandled event: ${type}`, data);
        break;
      }
    }
  }

  async handleNotice(text, ht) {
    const lower = String(text || "").toLowerCase();
    const isEvacuationOrClosure =
      /\b(empty|moved|move|evacuate|closed|close|out of service|unavailable|inspector|inspection)\b/.test(
        lower
      );

    if (!isEvacuationOrClosure) return;

    // Compute when the block should expire (unless it says "stay empty today")
    let unblockMinutes = null;
    const stayEmptyToday = /\bstay empty today\b/.test(lower);
    const atMatch = lower.match(/\bat\s+(\d{1,2}:\d{2})\b/);
    if (atMatch && !stayEmptyToday) {
      const startMin = parseHotelMinutes(atMatch[1]);
      if (startMin !== null) {
        let durationMin = 60;
        if (/\btwo hours|2 hours\b/.test(lower)) durationMin = 120;
        else if (/\bhalf an hour|30 minutes\b/.test(lower)) durationMin = 30;
        unblockMinutes = startMin + durationMin;
      }
    }

    // Extract any specific room numbers (e.g., 103, 405)
    const roomMatches = lower.match(/\b[1-4]0[1-5]\b/g) || [];
    const verticalStack = /\b(above and below|every floor|all floors)\b/.test(lower);
    for (const rStr of roomMatches) {
      const roomNum = Number(rStr);
      this.blockedRooms.add(roomNum);
      if (unblockMinutes !== null) this.roomUnblockAt.set(roomNum, unblockMinutes);
      this.logger.warn(ht, `Notice: blocking room ${roomNum}`);

      if (verticalStack) {
        const pos = roomNum % 10;
        for (let f = 1; f <= 4; f++) {
          const stackRoom = f * 100 + pos;
          if (!this.blockedRooms.has(stackRoom)) {
            this.blockedRooms.add(stackRoom);
            if (unblockMinutes !== null) this.roomUnblockAt.set(stackRoom, unblockMinutes);
            this.logger.warn(ht, `Notice: blocking vertical-stack room ${stackRoom}`);
          }
        }
      }
    }

    // Extract any whole-floor closures (e.g., "floor 2 is closed")
    const floorMatch = lower.match(/\bfloor\s*([1-4])\b/);
    if (floorMatch && /\b(closed|evacuate|out of service|empty)\b/.test(lower) && roomMatches.length === 0) {
      const floorNum = Number(floorMatch[1]);
      this.blockedFloors.add(floorNum);
      if (unblockMinutes !== null) this.floorUnblockAt.set(floorNum, unblockMinutes);
      this.logger.warn(ht, `Notice: blocking floor ${floorNum}`);
    }

    // Refresh rooms & bookings to be 100% sure who is in those rooms
    await this.syncRooms();
    await this.syncBookings();

    // Queue any staying guests in blocked rooms/floors to be moved
    for (const room of this.rooms.values()) {
      const isBlocked = this.blockedRooms.has(room.room) || this.blockedFloors.has(room.floor);
      if (isBlocked && room.occupied_by) {
        const bookingId = room.occupied_by;
        this.logger.warn(ht, `Notice: scheduling move for guest ${bookingId} out of room ${room.room}`);
        this.waitingGuests.set(bookingId, { booking_id: bookingId, arrivedAt: ht, needsMove: true });
      }
    }
  }

  findRoomForBooking(bookingId) {
    if (!bookingId) return null;
    for (const r of this.rooms.values()) {
      if (r.occupied_by === bookingId) return r.room;
    }
    const booking = this.bookings.get(bookingId);
    if (booking?.room) return booking.room;
    return null;
  }

  queueRepair(room, bookingId, requestedAt, reason) {
    const alreadyQueued = this.pendingRepairs.some((p) => p.room === room);
    if (!alreadyQueued && !this.repairingRooms.has(room)) {
      this.pendingRepairs.push({ room, bookingId, requestedAt, reason });
    }
  }

  async processMessages() {
    if (this.pendingMessages.length === 0) return;

    this.pendingMessages.sort((a, b) => Number(b.analysis.isUrgent) - Number(a.analysis.isUrgent));

    const remaining = [];
    for (const msg of this.pendingMessages) {
      if (this.repliedMessages.has(msg.message_id)) continue;
      try {
        await this.api.replyMessage(
          msg.message_id,
          msg.analysis.replyText,
          msg.analysis.topics,
          msg.analysis.escalate
        );
        this.repliedMessages.add(msg.message_id);
        this.logger.info(this.hotelTime, `Replied to message ${msg.message_id}`, {
          topics: msg.analysis.topics,
          escalate: msg.analysis.escalate,
        });
      } catch (err) {
        if (err.status === 409) {
          this.repliedMessages.add(msg.message_id);
          this.logger.warn(this.hotelTime, `Message ${msg.message_id} already replied (409), skipping`);
        } else {
          this.logger.error(this.hotelTime, `Failed to reply to ${msg.message_id}: ${err.message}`);
          remaining.push(msg);
        }
      }
    }
    this.pendingMessages = remaining;
  }

  async processWaitingGuests() {
    if (this.waitingGuests.size === 0) return;

    for (const [bookingId, waitInfo] of this.waitingGuests.entries()) {
      let booking = this.bookings.get(bookingId);
      if (!booking || !booking.room_type) {
        await this.syncBookings();
        booking = this.bookings.get(bookingId);
      }

      if (!booking || booking.status === "cancelled" || booking.status === "checked_out") {
        this.waitingGuests.delete(bookingId);
        continue;
      }

      // If room_type is still missing from /bookings, wait up to 2 hotel minutes before fallback
      if (!booking.room_type) {
        const waited = minutesBetween(waitInfo.arrivedAt, this.hotelTime);
        if (waited < 2) {
          continue;
        }
        this.logger.warn(
          this.hotelTime,
          `Booking ${bookingId} still missing room_type after ${waited}m; using safe fallback`
        );
      }

      if (!waitInfo.needsMove && booking.room) {
        const currentRoom = this.rooms.get(booking.room);
        if (currentRoom && currentRoom.occupied_by === bookingId) {
          this.waitingGuests.delete(bookingId);
          continue;
        }
      }

      const bestRoom = selectBestRoom(
        this.rooms,
        booking,
        this.bookings,
        this.blockedRooms,
        this.blockedFloors
      );

      if (!bestRoom) {
        const waited = minutesBetween(waitInfo.arrivedAt, this.hotelTime);
        if (waited >= 15) {
          this.logger.warn(this.hotelTime, `No suitable clean room yet for ${bookingId} (waited ${waited}m)`);
        }
        continue;
      }

      try {
        const oldRoomNum = waitInfo.needsMove ? this.findRoomForBooking(bookingId) : null;
        await this.api.assignRoom(bookingId, bestRoom.room);
        if (oldRoomNum && oldRoomNum !== bestRoom.room) {
          const oldRoom = this.rooms.get(oldRoomNum);
          if (oldRoom) {
            oldRoom.occupied_by = null;
            oldRoom.clean = false;
            oldRoom.dirtySince = this.hotelTime;
          }
        }
        bestRoom.occupied_by = bookingId;
        booking.room = bestRoom.room;
        booking.status = "staying";
        this.waitingGuests.delete(bookingId);
        if (!waitInfo.needsMove) {
          this.pendingVerifications.set(bookingId, {
            room: bestRoom.room,
            arrivedAt: waitInfo.arrivedAt,
            attempts: (waitInfo.attempts || 0) + 1,
          });
        }
        this.logger.info(
          this.hotelTime,
          `${waitInfo.needsMove ? "Moved" : "Assigned"} room ${bestRoom.room} to ${bookingId}`,
          {
            guest: booking.guest,
            bookedType: booking.room_type,
            assignedType: bestRoom.type,
            step_free: booking.step_free,
            comment: booking.comment,
          }
        );
      } catch (err) {
        this.logger.error(this.hotelTime, `Failed to assign ${bestRoom.room} to ${bookingId}: ${err.message}`);
      }
    }
  }

  async processCleaning() {
    if (this.cleaningRooms.size >= config.maxCleaners) return;

    const dirtyRooms = [];
    for (const room of this.rooms.values()) {
      if (
        !room.clean &&
        !room.occupied_by &&
        !room.cleaner_inside &&
        !this.cleaningRooms.has(room.room)
      ) {
        dirtyRooms.push(room);
      }
    }

    if (dirtyRooms.length === 0) return;

    const waitingStepFree = Array.from(this.waitingGuests.keys()).some(
      (id) => this.bookings.get(id)?.step_free
    );

    dirtyRooms.sort((a, b) => {
      // Prioritize blocked rooms (e.g., notice requiring room empty & clean)
      const aBlocked = this.blockedRooms.has(a.room) ? 1 : 0;
      const bBlocked = this.blockedRooms.has(b.room) ? 1 : 0;
      if (aBlocked !== bBlocked) return bBlocked - aBlocked;

      if (waitingStepFree) {
        if (a.floor === 1 && b.floor !== 1) return -1;
        if (b.floor === 1 && a.floor !== 1) return 1;
      }
      const timeA = a.dirtySince || "00:00";
      const timeB = b.dirtySince || "00:00";
      return timeA.localeCompare(timeB);
    });

    for (const room of dirtyRooms) {
      if (this.cleaningRooms.size >= config.maxCleaners) break;
      try {
        await this.api.cleanRoom(room.room);
        room.cleaner_inside = true;
        this.cleaningRooms.add(room.room);
        this.logger.info(this.hotelTime, `Started cleaning room ${room.room}`);
      } catch (err) {
        if (err.status === 409) {
          this.logger.warn(this.hotelTime, `Clean skipped for room ${room.room}: ${err.message}`);
          await this.syncRooms();
          break;
        }
        this.logger.error(this.hotelTime, `Failed to clean room ${room.room}: ${err.message}`);
      }
    }
  }

  async verifyAssignments() {
    if (this.pendingVerifications.size === 0) return;

    await this.syncRooms();
    for (const [bookingId, info] of this.pendingVerifications.entries()) {
      const room = this.rooms.get(info.room);
      const booking = this.bookings.get(bookingId);
      this.pendingVerifications.delete(bookingId);

      if (!booking || booking.status === "cancelled" || booking.status === "checked_out") {
        continue;
      }

      if (room && room.occupied_by === bookingId) {
        continue; // Guest accepted the room
      }

      // Guest did not enter the room -> it was rejected (too small or not step_free)
      if (info.attempts >= 3) {
        continue;
      }

      if (room && room.type !== "family" && booking.minRankOverride !== 3) {
        booking.minRankOverride = 3;
      } else if (room && room.floor !== 1) {
        booking.step_free = true;
      }
      booking.room = null;
      booking.status = "arrived";
      this.waitingGuests.set(bookingId, {
        booking_id: bookingId,
        arrivedAt: info.arrivedAt,
        needsMove: false,
        attempts: info.attempts,
      });
      this.logger.warn(
        this.hotelTime,
        `Room ${info.room} rejected by ${bookingId}; retrying with ${
          booking.step_free ? "step_free" : ""
        } minRank=${booking.minRankOverride || 1}`
      );
    }
  }

  async processRepairs() {
    if (this.repairingRooms.size >= config.maxRepairWorkers) return;
    if (this.pendingRepairs.length === 0) return;

    if (this.repairBusyUntil !== null) {
      const nowMin = parseHotelMinutes(this.hotelTime);
      if (nowMin !== null && nowMin < this.repairBusyUntil) {
        return;
      }
      this.repairBusyUntil = null;
    }

    const next = this.pendingRepairs[0];
    try {
      await this.api.repairRoom(next.room);
      this.pendingRepairs.shift();
      this.repairingRooms.add(next.room);
      this.repairBusyUntil = null;
      this.logger.info(this.hotelTime, `Dispatched repair to room ${next.room}`, {
        bookingId: next.bookingId,
      });
    } catch (err) {
      if (err.status === 409) {
        const match = String(err.message || "").match(/until\s+(\d{1,2}:\d{2})/);
        if (match) {
          this.repairBusyUntil = parseHotelMinutes(match[1]);
        }
        this.logger.warn(this.hotelTime, `Repair busy, waiting: ${err.message}`);
        return;
      }
      this.logger.error(this.hotelTime, `Failed to repair room ${next.room}: ${err.message}`);
    }
  }

  checkExpiredBlocks() {
    const nowMin = parseHotelMinutes(this.hotelTime);
    if (nowMin === null) return;

    for (const [roomNum, unblockMin] of this.roomUnblockAt.entries()) {
      if (nowMin >= unblockMin) {
        this.blockedRooms.delete(roomNum);
        this.roomUnblockAt.delete(roomNum);
        this.logger.info(this.hotelTime, `Notice: unblocked room ${roomNum} (inspection/window ended)`);
      }
    }
    for (const [floorNum, unblockMin] of this.floorUnblockAt.entries()) {
      if (nowMin >= unblockMin) {
        this.blockedFloors.delete(floorNum);
        this.floorUnblockAt.delete(floorNum);
        this.logger.info(this.hotelTime, `Notice: unblocked floor ${floorNum} (inspection/window ended)`);
      }
    }
  }

  async tick() {
    this.tickCount += 1;

    await this.pollEvents();
    this.checkExpiredBlocks();

    if (this.tickCount % 5 === 0) {
      await this.syncRooms();
      await this.syncBookings();
    }

    await this.verifyAssignments();
    await this.processMessages();
    await this.processWaitingGuests();
    await this.processCleaning();
    await this.processRepairs();
  }
}
