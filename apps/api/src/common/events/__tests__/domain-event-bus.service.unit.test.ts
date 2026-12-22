import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { DomainEventBusService } from "../domain-event-bus.service.js";
import type { MatchResultRecorded } from "../domain-events.js";
import { DOMAIN_EVENTS } from "../domain-events.js";

/**
 * Tests unitaires du DomainEventBusService.
 * Couvre les cas généraux et les cas spécifiques d'émission d'événements.
 * Utilisent un mock d'EventEmitter2 pour isoler le service du reste du système.
 */
describe("DomainEventBusService Unit Tests", () => {
  let moduleRef: TestingModule;
  let service: DomainEventBusService;
  let eventEmitterMock: EventEmitter2;

  beforeEach(async () => {
    moduleRef = await Test.createTestingModule({
      providers: [
        DomainEventBusService,
        {
          provide: EventEmitter2,
          useValue: {
            emitAsync: vi.fn().mockResolvedValue([]),
            on: vi.fn(),
            once: vi.fn(),
            off: vi.fn(),
          },
        },
      ],
    }).compile();

    service = moduleRef.get<DomainEventBusService>(DomainEventBusService);
    eventEmitterMock = moduleRef.get<EventEmitter2>(EventEmitter2);
  });

  describe("Cas Généraux - Structure et Validité", () => {
    it("should emit event with minimal required fields", () => {
      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      const eventId = service.emitMatchResultRecorded(data);

      // Vérifications de la signature de sortie
      expect(eventId).toBeDefined();
      expect(eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

      // Vérification que emitAsync a été appelé avec le bon événement
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);
      expect(mockEmitAsync).toHaveBeenCalledOnce();

      const call = mockEmitAsync.mock.calls[0];

      expect(call?.[0]).toBe(DOMAIN_EVENTS.MATCH_RESULT_RECORDED);

      const event = call?.[1] as MatchResultRecorded;
      expect(event).toMatchObject({
        eventType: "MatchResultRecorded",
        eventId,
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual",
      });
    });

    it("should generate unique eventId for each emission", () => {
      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      const eventId1 = service.emitMatchResultRecorded(data);
      const eventId2 = service.emitMatchResultRecorded(data);

      expect(eventId1).not.toBe(eventId2);
      expect(eventId1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
      expect(eventId2).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    });

    it("should include timestamp in emitted event", () => {
      const beforeEmit = new Date();
      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);

      const afterEmit = new Date();
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.timestamp).toBeInstanceOf(Date);
      expect(event.timestamp.getTime()).toBeGreaterThanOrEqual(beforeEmit.getTime());
      expect(event.timestamp.getTime()).toBeLessThanOrEqual(afterEmit.getTime());
    });

    it("should return immediately without awaiting subscribers", () => {
      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      // Si la méthode était asynchrone, elle retournerait une Promise
      const result = service.emitMatchResultRecorded(data);

      // La méthode retourne directement l'eventId (string), pas une Promise
      expect(typeof result).toBe("string");
      expect(result).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    });
  });

  describe("Cas Spécifiques - Corrections", () => {
    it("should emit correction event without reason", () => {
      vi.clearAllMocks();
      const data = {
        matchId: "match-002",
        tournamentId: "tournament-002",
        authorUserId: "admin-001",
        isCorrection: true,
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.isCorrection).toBe(true);
      expect(event.correctionReason).toBeUndefined();
    });

    it("should emit correction event with reason", () => {
      vi.clearAllMocks();
      const data = {
        matchId: "match-003",
        tournamentId: "tournament-003",
        authorUserId: "admin-001",
        isCorrection: true,
        correctionReason: "dispute_resolution",
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.isCorrection).toBe(true);
      expect(event.correctionReason).toBe("dispute_resolution");
    });

    it("should not include correctionReason when isCorrection is false", () => {
      vi.clearAllMocks();
      const data = {
        matchId: "match-004",
        tournamentId: "tournament-004",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.isCorrection).toBe(false);
      expect(event.correctionReason).toBeUndefined();
    });
  });

  describe("Cas Spécifiques - Sources Variées", () => {
    const sources = ["manual", "participant_declaration", "file_import", "startgg_sync"] as const;

    for (const source of sources) {
      it(`should emit event with source: ${source}`, () => {
        vi.clearAllMocks();
        const data = {
          matchId: `match-${source}`,
          tournamentId: `tournament-${source}`,
          authorUserId: "user-001",
          isCorrection: false,
          source,
        };

        service.emitMatchResultRecorded(data);

        // eslint-disable-next-line @typescript-eslint/unbound-method
        const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

        const call = mockEmitAsync.mock.calls[0];
        const event = call?.[1] as MatchResultRecorded;

        expect(event.source).toBe(source);
      });
    }
  });

  describe("Cas Spécifiques - Auteurs Variés", () => {
    it("should emit event when authorUserId is admin user", () => {
      vi.clearAllMocks();
      const data = {
        matchId: "match-005",
        tournamentId: "tournament-005",
        authorUserId: "admin-user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.authorUserId).toBe("admin-user-001");
    });

    it("should emit event when authorUserId is system user (startgg_sync)", () => {
      vi.clearAllMocks();
      const data = {
        matchId: "match-006",
        tournamentId: "tournament-006",
        authorUserId: "system",
        isCorrection: false,
        source: "startgg_sync" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.authorUserId).toBe("system");
    });

    it("should emit event when authorUserId is participant (participant_declaration)", () => {
      vi.clearAllMocks();
      const data = {
        matchId: "match-007",
        tournamentId: "tournament-007",
        authorUserId: "participant-001",
        isCorrection: false,
        source: "participant_declaration" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.authorUserId).toBe("participant-001");
    });
  });

  describe("Cas Spécifiques - Combinaisons d'Attributs", () => {
    it("should handle correction from startgg_sync source", () => {
      vi.clearAllMocks();
      const data = {
        matchId: "match-008",
        tournamentId: "tournament-008",
        authorUserId: "system",
        isCorrection: true,
        correctionReason: "sync_startgg",
        source: "startgg_sync" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.isCorrection).toBe(true);
      expect(event.correctionReason).toBe("sync_startgg");
      expect(event.source).toBe("startgg_sync");
      expect(event.authorUserId).toBe("system");
    });

    it("should handle file import without correction", () => {
      vi.clearAllMocks();
      const data = {
        matchId: "match-009",
        tournamentId: "tournament-009",
        authorUserId: "admin-001",
        isCorrection: false,
        source: "file_import" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmitAsync = vi.mocked(eventEmitterMock.emitAsync);

      const call = mockEmitAsync.mock.calls[0];
      const event = call?.[1] as MatchResultRecorded;

      expect(event.isCorrection).toBe(false);
      expect(event.correctionReason).toBeUndefined();
      expect(event.source).toBe("file_import");
    });
  });
});
