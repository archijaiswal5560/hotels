/**
 * Classify a guest message into valid topics, escalation flag, repair need, and reply text.
 *
 * Valid topics:
 * room_problem, noise, late_arrival, early_checkin, refund, lost_property, safety, question
 */
export function analyzeMessage(messageText = "") {
  const text = String(messageText || "");
  // Strip "next door" before checking for broken-door issues
  const lower = text.toLowerCase();
  const lowerNoNextDoor = lower.replace(/\bnext door\b/g, "neighboring room");
  const topics = new Set();

  // Safety (highest priority - 30 min SLA, always escalate)
  const isSafety =
    /\b(hurt|injur|blood|bleed|fall|fell|slip|slipped|trip|tripped|spark|sparking|smoke|smoking|fire|burn|burning|burning smell|fumes|gas|smell gas|shock|electric|exposed wire|short circuit|broken glass|glass on|sharp|unsafe|danger|hazard|emergency|lock broken|won't lock|can't lock|cannot lock|intruder|threat|allergic|medical|ambulance|fuego|humo|peligro|herido)\b/.test(
      lower
    );
  if (isSafety) {
    topics.add("safety");
  }

  // Refund / Money back (always escalate, never promise refund)
  const isRefund =
    /\b(refund|money back|reimburse|reimbursement|compensat|discount|credit back|chargeback|overcharged|charged twice|billing error|reembolso|devolver el dinero)\b/.test(
      lower
    );
  if (isRefund) {
    topics.add("refund");
  }

  // Room problem / maintenance (supports English + common Spanish terms)
  const isRoomProblem =
    /\b(broken|not working|doesn't work|does not work|won't work|stopped working|leak|leaking|drip|dripping|clog|clogged|blocked|cold water|no hot water|no water|heating|heater|radiator|air con|a\/c|ac |thermostat|tv|television|remote|light|bulb|flicker|flickering|outlet|socket|plug|toilet|flush|shower|tap|faucet|sink|drain|window|door|handle|lock|curtain|blind|bed|mattress|dirty|stain|smell|damp|mold|mould|wifi|wi-fi|internet|ducha|no funciona|arreglar|arreglarla|roto|rota|agua caliente|fuga|gotea|calefacci[oó]n|aire acondicionado)\b/.test(
      lowerNoNextDoor
    );
  if (isRoomProblem) {
    topics.add("room_problem");
  }

  // Repair needed specifically (hardware/maintenance fault vs simple housekeeping)
  const needsRepair =
    /\b(broken|not working|doesn't work|does not work|won't work|stopped working|leak|leaking|drip|dripping|clog|clogged|blocked|no hot water|heating|heater|radiator|air con|a\/c|thermostat|tv|television|light|bulb|flicker|flickering|outlet|socket|toilet|flush|shower|tap|faucet|sink|drain|window|door|handle|lock|spark|exposed wire|burning|ducha|no funciona|arreglar|arreglarla|roto|rota|fuga|gotea)\b/.test(
      lowerNoNextDoor
    );

  // Noise
  if (
    /\b(noise|noisy|loud|party|music|barking|construction|drilling|hammering|shouting|yelling|banging|thin walls|can't sleep|cannot sleep|kept awake|ruido|molestia)\b/.test(
      lower
    )
  ) {
    topics.add("noise");
  }

  // Late arrival
  if (
    /\b(late arrival|arrive late|arriving late|delayed|flight delay|train delay|after \d|past \d|midnight|evening arrival|late check[\s-]?in|llegar tarde|vuelo retrasado)\b/.test(
      lower
    )
  ) {
    topics.add("late_arrival");
  }

  // Early check-in
  if (
    /\b(early check[\s-]?in|arrive early|arriving early|check in early|before check[\s-]?in|drop bags|drop luggage|store luggage|leave bags|llegar temprano)\b/.test(
      lower
    )
  ) {
    topics.add("early_checkin");
  }

  // Lost property
  if (
    /\b(lost|left behind|forgot|left my|missing my|found|charger|passport|wallet|keys|jacket|coat|bag|phone|glasses|watch|ring|perdido|olvid[eé])\b/.test(
      lower
    )
  ) {
    topics.add("lost_property");
  }

  // Question
  if (
    topics.size === 0 ||
    /\?/.test(text) ||
    /\b(what time|when is|where is|do you have|can i|could i|is there|are there|how do|breakfast|parking|checkout|check-out|wifi|password)\b/.test(
      lower
    )
  ) {
    topics.add("question");
  }

  const topicList = Array.from(topics);
  const escalate = topics.has("safety") || topics.has("refund");
  const replyText = buildReplyText(topicList, needsRepair);

  return {
    topics: topicList,
    escalate,
    needsRepair,
    isUrgent: topics.has("safety"),
    replyText,
  };
}

function buildReplyText(topics, needsRepair) {
  const parts = ["Thank you for contacting reception."];

  if (topics.includes("safety")) {
    parts.push(
      "We take guest safety very seriously and have escalated this to our management team immediately for urgent attention."
    );
  }

  if (topics.includes("room_problem")) {
    if (needsRepair) {
      parts.push(
        "We have dispatched our maintenance technician to inspect and fix the issue in your room as soon as possible."
      );
    } else {
      parts.push(
        "We have noted the issue with your room and our team is addressing it right away."
      );
    }
  }

  if (topics.includes("noise")) {
    parts.push(
      "We apologize for the disturbance and are looking into the noise issue immediately so you can rest comfortably."
    );
  }

  if (topics.includes("late_arrival")) {
    parts.push(
      "We have noted your late arrival on your booking—our reception will be ready to welcome you when you arrive."
    );
  }

  if (topics.includes("early_checkin")) {
    parts.push(
      "We have noted your early arrival request; we will do our best to have a clean room ready or assist you at reception when you arrive."
    );
  }

  if (topics.includes("lost_property")) {
    parts.push(
      "We have logged your lost property inquiry and are checking with housekeeping and reception to locate your item."
    );
  }

  if (topics.includes("refund")) {
    parts.push(
      "Your request regarding a refund has been escalated to our hotel manager, who will review it and follow up with you directly."
    );
  }

  if (
    topics.includes("question") &&
    !topics.includes("safety") &&
    !topics.includes("refund") &&
    !topics.includes("room_problem")
  ) {
    parts.push(
      "Our reception team has received your question and is happy to assist you—please let us know if you need anything else during your stay."
    );
  }

  return parts.join(" ");
}
