import fs from "node:fs";
import path from "node:path";

export class Logger {
  constructor(logDir = "logs") {
    this.logDir = logDir;
    fs.mkdirSync(this.logDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    this.logPath = path.join(this.logDir, `run-${stamp}.log`);
    this.stream = fs.createWriteStream(this.logPath, { flags: "a" });
  }

  log(level, hotelTime, message, data = null) {
    const ht = hotelTime || "--:--";
    const line = `[${new Date().toISOString()}] [${ht}] [${level}] ${message}${
      data ? " " + JSON.stringify(data) : ""
    }`;
    if (level === "ERROR") {
      console.error(line);
    } else if (level === "WARN" || level === "NOTICE") {
      console.warn(line);
    } else {
      console.log(line);
    }
    this.stream.write(line + "\n");
  }

  info(hotelTime, msg, data) {
    this.log("INFO", hotelTime, msg, data);
  }

  warn(hotelTime, msg, data) {
    this.log("WARN", hotelTime, msg, data);
  }

  error(hotelTime, msg, data) {
    this.log("ERROR", hotelTime, msg, data);
  }

  notice(hotelTime, text) {
    const banner = "\n" + "=".repeat(72) + `\n[NOTICE @ ${hotelTime || "--:--"}]: ${text}\n` + "=".repeat(72) + "\n";
    console.warn(banner);
    this.stream.write(banner);
  }

  close() {
    this.stream.end();
  }
}
