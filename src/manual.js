import { HotelApiClient } from "./api.js";

const api = new HotelApiClient();
const [, , command, ...args] = process.argv;

function printHelp() {
  console.log(`Usage:
  npm run manual -- status
  npm run manual -- rooms
  npm run manual -- bookings
  npm run manual -- events [after]
  npm run manual -- assign <booking_id> <room>
  npm run manual -- clean <room>
  npm run manual -- repair <room>
  npm run manual -- reply <message_id> "<text>" <comma_topics> <escalate:true|false>`);
}

async function run() {
  switch (command) {
    case "status":
      console.log(JSON.stringify(await api.getStatus(), null, 2));
      break;
    case "rooms":
      console.log(JSON.stringify(await api.getRooms(), null, 2));
      break;
    case "bookings":
      console.log(JSON.stringify(await api.getBookings(), null, 2));
      break;
    case "events":
      console.log(JSON.stringify(await api.getEvents(Number(args[0] || 0)), null, 2));
      break;
    case "assign":
      console.log(JSON.stringify(await api.assignRoom(args[0], Number(args[1])), null, 2));
      break;
    case "clean":
      console.log(JSON.stringify(await api.cleanRoom(Number(args[0])), null, 2));
      break;
    case "repair":
      console.log(JSON.stringify(await api.repairRoom(Number(args[0])), null, 2));
      break;
    case "reply": {
      const [messageId, text, topicsStr = "question", escalateStr = "false"] = args;
      const topics = topicsStr.split(",").map((t) => t.trim()).filter(Boolean);
      const escalate = escalateStr === "true";
      console.log(JSON.stringify(await api.replyMessage(messageId, text, topics, escalate), null, 2));
      break;
    }
    default:
      printHelp();
      process.exitCode = 1;
  }
}

run().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
