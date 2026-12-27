const TYPE_RANK = {
  single: 1,
  double: 2,
  family: 3,
};

export function inferRoomType(roomNumber) {
  const lastDigit = Number(String(roomNumber).slice(-1));
  if (lastDigit === 1 || lastDigit === 2) return "single";
  if (lastDigit === 3 || lastDigit === 4) return "double";
  if (lastDigit === 5) return "family";
  return "single";
}

export function inferFloor(roomNumber) {
  return Number(String(roomNumber)[0]) || 1;
}

export function parseCommentPreferences(comment = "") {
  const text = String(comment || "").toLowerCase();
  const prefs = {
    mustFloor1: false,
    minRoomRank: 1,
    preferredFloors: new Set(),
    avoidFloors: new Set(),
    preferHighFloor: false,
    preferLowFloor: false,
    preferQuiet: false,
    preferNearLift: false,
    preferUpgrade: false,
    preferredRoom: null,
    companionNames: [],
  };

  if (!text.trim()) return prefs;

  if (
    /\b(step[\s-]?free|wheelchair|mobility|no stairs|cannot climb|can't climb|cannot use stairs|can't use stairs|unable to use stairs|ground floor|1st floor|first floor|floor 1)\b/.test(
      text
    )
  ) {
    prefs.mustFloor1 = /\b(step[\s-]?free|wheelchair|mobility|no stairs|cannot climb|can't climb|cannot use stairs|can't use stairs|unable to use stairs)\b/.test(
      text
    );
    prefs.preferredFloors.add(1);
  }

  if (/\b(2nd floor|second floor|floor 2)\b/.test(text)) prefs.preferredFloors.add(2);
  if (/\b(3rd floor|third floor|floor 3)\b/.test(text)) prefs.preferredFloors.add(3);
  if (/\b(4th floor|fourth floor|floor 4|top floor)\b/.test(text)) prefs.preferredFloors.add(4);

  if (/\b(floor 3 or higher|3rd floor or higher|third floor or higher|floor 3\+)\b/.test(text)) {
    prefs.preferredFloors.add(3);
    prefs.preferredFloors.add(4);
    prefs.preferHighFloor = true;
  }
  if (/\b(nothing above (?:the )?(?:second|2nd) floor|floor 2 or lower|no higher than (?:the )?(?:second|2nd) floor|below (?:the )?(?:third|3rd) floor)\b/.test(text)) {
    prefs.preferredFloors.add(1);
    prefs.preferredFloors.add(2);
    prefs.preferLowFloor = true;
  }

  if (/\b(high floor|higher floor|upper floor|top floor)\b/.test(text)) {
    prefs.preferHighFloor = true;
  }
  if (/\b(low floor|lower floor|bottom floor|ground floor)\b/.test(text)) {
    prefs.preferLowFloor = true;
  }

  if (/\b(quiet|peaceful|light sleeper|away from lift|away from elevator|away from stairs|away from street|no noise)\b/.test(text)) {
    prefs.preferQuiet = true;
  }
  if (/\b(near lift|near elevator|near stairs|close to lift|close to elevator|close to entrance|close to reception)\b/.test(text)) {
    prefs.preferNearLift = true;
  }
  if (
    /\b(upgrade|bigger room|larger room|bigger bed|larger bed|double bed|spacious|extra space|crib|cot|extra bed|joining me|joining us|two of us|2 of us|couple)\b/.test(
      text
    )
  ) {
    prefs.preferUpgrade = true;
    prefs.minRoomRank = 2; // At least double
  }
  if (/\b(family room|3 people|three people|4 people|four people|kids|children)\b/.test(text)) {
    prefs.minRoomRank = Math.max(prefs.minRoomRank, 2);
  }

  const roomMatch = text.match(/\broom\s*#?\s*([1-4]0[1-5])\b/);
  if (roomMatch) {
    prefs.preferredRoom = Number(roomMatch[1]);
  }

  const withMatch = text.match(/\b(?:near|next to|same floor as|with|travelling with|traveling with)\s+([a-z]+(?:\s+[a-z]+)?)/);
  if (withMatch && withMatch[1]) {
    prefs.companionNames.push(withMatch[1].trim());
  }

  return prefs;
}

export function isRoomSuitable(room, booking, prefs, blockedRooms = new Set(), blockedFloors = new Set()) {
  if (!room) return false;
  if (blockedRooms.has(room.room) || blockedFloors.has(room.floor)) return false;
  if (room.occupied_by) return false;
  if (!room.clean) return false;
  if (room.cleaner_inside) return false;

  const bookedRank = TYPE_RANK[booking.room_type] || 1;
  const neededRank = Math.max(bookedRank, prefs.minRoomRank || 1, booking.minRankOverride || 1);
  const roomRank = TYPE_RANK[room.type] || 1;
  if (roomRank < neededRank) return false;

  if (booking.step_free || prefs.mustFloor1) {
    if (room.floor !== 1) return false;
  }

  return true;
}

export function scoreRoomForBooking(room, booking, prefs, allBookings = new Map()) {
  let score = 0;
  if (!booking.room_type) {
    // Unknown booking details: prefer Floors 2-4 double rooms (reserve Floor 1 for step_free
    // and x05 family rooms for actual family bookings unless needed)
    if (room.floor === 1 && !booking.step_free) score -= 30;
    if (booking.minRankOverride === 3 && room.type === "family") score += 60;
    else if (room.type === "double") score += 40;
    else if (room.type === "family") score += 20;
    else score += 5;
  } else {
    const bookedRank = TYPE_RANK[booking.room_type] || 1;
    const neededRank = Math.max(bookedRank, prefs.minRoomRank || 1);
    const roomRank = TYPE_RANK[room.type] || 1;
    const upgradeSteps = roomRank - neededRank;

    // Prefer exact match for the needed rank (avoid wasting family rooms on singles/doubles)
    score += upgradeSteps === 0 ? 40 : upgradeSteps === 1 ? 15 : 0;

    // Reserve Floor 1 for step_free guests unless guest explicitly requested Floor 1 / low floor
    if (room.floor === 1 && !booking.step_free && !prefs.mustFloor1 && !prefs.preferredFloors.has(1) && !prefs.preferLowFloor) {
      score -= 30;
    }
  }

  if (prefs.preferredRoom && room.room === prefs.preferredRoom) {
    score += 200;
  }

  if (prefs.preferredFloors.size > 0) {
    if (prefs.preferredFloors.has(room.floor)) {
      score += 80;
    } else {
      score -= 40;
    }
  }

  if (prefs.preferHighFloor) {
    score += room.floor * 15;
  }
  if (prefs.preferLowFloor) {
    score += (5 - room.floor) * 15;
  }

  const pos = Number(String(room.room).slice(-1)); // 1..5
  if (prefs.preferQuiet) {
    score += room.floor * 6;
    if (pos === 4 || pos === 5) score += 20;
    if (pos === 1) score -= 10;
  }

  if (prefs.preferNearLift) {
    if (pos === 1 || pos === 2) score += 20;
  }

  if (prefs.companionNames.length > 0) {
    for (const other of allBookings.values()) {
      if (!other.room || other.booking_id === booking.booking_id) continue;
      const guestLower = String(other.guest || "").toLowerCase();
      if (prefs.companionNames.some((name) => guestLower.includes(name))) {
        const otherFloor = inferFloor(other.room);
        if (otherFloor === room.floor) score += 60;
        if (Math.abs(other.room - room.room) === 1) score += 30;
      }
    }
  }

  score -= room.room * 0.001;
  return score;
}

export function selectBestRoom(roomsMap, booking, allBookings, blockedRooms, blockedFloors) {
  const prefs = parseCommentPreferences(booking.comment);
  const candidates = [];

  for (const room of roomsMap.values()) {
    if (isRoomSuitable(room, booking, prefs, blockedRooms, blockedFloors)) {
      candidates.push({
        room,
        score: scoreRoomForBooking(room, booking, prefs, allBookings),
      });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].room;
}
