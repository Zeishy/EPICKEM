import { Injectable } from "@nestjs/common";
import pino from "pino";

@Injectable()
export class PinoLoggerService {
  private static instance: pino.Logger;

  constructor() {
    if (!PinoLoggerService.instance) {
      PinoLoggerService.instance = pino(
        process.env.NODE_ENV === "production"
          ? undefined
          : { transport: { target: "pino-pretty" } },
      );
    }
  }

  static getInstance(): pino.Logger {
    if (!this.instance) {
      this.instance = pino(
        process.env.NODE_ENV === "production"
          ? undefined
          : { transport: { target: "pino-pretty" } },
      );
    }
    return this.instance;
  }

  debug(msg: string, obj?: Record<string, unknown>): void {
    if (obj) {
      PinoLoggerService.instance.debug(obj, msg);
    } else {
      PinoLoggerService.instance.debug(msg);
    }
  }

  info(msg: string, obj?: Record<string, unknown>): void {
    if (obj) {
      PinoLoggerService.instance.info(obj, msg);
    } else {
      PinoLoggerService.instance.info(msg);
    }
  }

  warn(msg: string, obj?: Record<string, unknown>): void {
    if (obj) {
      PinoLoggerService.instance.warn(obj, msg);
    } else {
      PinoLoggerService.instance.warn(msg);
    }
  }

  error(msg: string | Error, obj?: Record<string, unknown>): void {
    const message = msg instanceof Error ? msg.message : msg;
    if (obj) {
      PinoLoggerService.instance.error(obj, message);
    } else {
      PinoLoggerService.instance.error(message);
    }
  }

  fatal(msg: string | Error, obj?: Record<string, unknown>): void {
    const message = msg instanceof Error ? msg.message : msg;
    if (obj) {
      PinoLoggerService.instance.fatal(obj, message);
    } else {
      PinoLoggerService.instance.fatal(message);
    }
  }
}
