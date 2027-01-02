import { Logger } from "@nestjs/common";
import type { INestApplicationContext } from "@nestjs/common";
import { IoAdapter } from "@nestjs/platform-socket.io";
import { createAdapter } from "@socket.io/redis-adapter";
import { Redis } from "ioredis";
import type { Server, ServerOptions } from "socket.io";

export interface RealtimeIoOptions {
  /** Relie les instances de l'API entre elles. Absent : une seule instance, en mémoire. */
  redisUrl?: string;
  /** Origines web autorisées par CORS. */
  origins: string[];
}

/**
 * Serveur Socket.IO de l'API. Avec Redis, un événement émis par une instance atteint aussi les
 * clients connectés aux autres. Si Redis tombe, chaque instance continue de servir ses propres
 * clients, et ioredis se reconnecte seul.
 */
export class RealtimeIoAdapter extends IoAdapter {
  private readonly journal = new Logger(RealtimeIoAdapter.name);
  private readonly redis: Redis[] = [];

  constructor(
    app: INestApplicationContext,
    private readonly options: RealtimeIoOptions,
  ) {
    super(app);
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, {
      ...options,
      cors: { origin: this.options.origins },
    } as ServerOptions);

    if (this.options.redisUrl) {
      // `null` : une commande attend le retour de Redis au lieu d'échouer. Le rejet ne serait
      // attrapé par personne, et arrêterait le processus.
      const pub = new Redis(this.options.redisUrl, { maxRetriesPerRequest: null });
      const sub = pub.duplicate();
      for (const client of [pub, sub]) {
        client.on("error", (error: Error) => this.journal.error(`Redis : ${error.message}`));
        this.redis.push(client);
      }
      server.adapter(createAdapter(pub, sub));
    } else {
      this.journal.warn("REDIS_URL absent : le temps réel ne fonctionne que sur une instance");
    }
    return server;
  }

  override async dispose(): Promise<void> {
    await super.dispose();
    for (const client of this.redis.splice(0)) client.disconnect();
  }
}
