import { config } from "./config.js";
import { HotelApiClient } from "./api.js";
import { Logger } from "./logger.js";
import { HotelManager } from "./hotelManager.js";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const logger = new Logger();
  const api = new HotelApiClient();
  const manager = new HotelManager(api, logger);

  let running = true;
  process.on("SIGINT", () => {
    logger.info(manager.hotelTime, "Shutting down gracefully (SIGINT)...");
    running = false;
  });

  try {
    await manager.init();

    while (running) {
      const status = await api.getStatus();
      if (status.hotel_time) manager.hotelTime = status.hotel_time;

      if (status.finished || status.status === "finished" || status.day_finished) {
        logger.info(manager.hotelTime, "Hotel day finished!", status);
        break;
      }

      await manager.tick();
      await sleep(config.pollIntervalMs);
    }
  } catch (err) {
    if (err.status === 410) {
      logger.info(manager.hotelTime, "Hotel day is already over (410). Exiting cleanly.");
    } else {
      logger.error(manager.hotelTime, `Fatal error: ${err.message}`, { stack: err.stack });
      process.exitCode = 1;
    }
  } finally {
    logger.close();
  }
}

main();
