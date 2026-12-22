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

// Mock class that extends EventEmitter2

class MockEventEmitter2 extends EventEmitter2 {
  public emitAsyncMock = vi.fn().mockResolvedValue([]);

  // eslint-disable-next-line @typescript-eslint/require-await, @typescript-eslint/no-explicit-any
  override async emitAsync(event: string, ..._args: any[]): Promise<any[]> {
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return, @typescript-eslint/no-unsafe-argument
    return this.emitAsyncMock(event, ..._args);
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override on(_event: string, _listener: (...args: any[]) => void): this {
    return this;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override once(_event: string, _listener: (...args: any[]) => void): this {
    return this;
  }

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  override off(_event: string, _listener: (...args: any[]) => void): this {
    return this;
  }
}

describe("DomainEventBusService", () => {
  let moduleRef: TestingModule;
  let service: DomainEventBusService;
  let eventEmitterMock: MockEventEmitter2;

  beforeEach(async () => {
    eventEmitterMock = new MockEventEmitter2();
    moduleRef = await Test.createTestingModule({
      providers: [
        DomainEventBusService,
        {
          provide: EventEmitter2,
          useValue: eventEmitterMock,
        },
      ],
    }).compile();

    service = moduleRef.get<DomainEventBusService>(DomainEventBusService);
  });

  // ===== Cas Généraux - Structure et Validité =====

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
    // Get the mock function
    expect(eventEmitterMock.emitAsyncMock).toHaveBeenCalledOnce();

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];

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
    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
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

  // ===== Cas Spécifiques - Corrections =====

  it("should emit correction event without reason", () => {
    const data = {
      matchId: "match-002",
      tournamentId: "tournament-002",
      authorUserId: "admin-001",
      isCorrection: true,
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.isCorrection).toBe(true);
    expect(event.correctionReason).toBeUndefined();
  });

  it("should emit correction event with reason", () => {
    const data = {
      matchId: "match-003",
      tournamentId: "tournament-003",
      authorUserId: "admin-001",
      isCorrection: true,
      correctionReason: "dispute_resolution",
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.isCorrection).toBe(true);
    expect(event.correctionReason).toBe("dispute_resolution");
  });

  it("should not include reason when isCorrection is false", () => {
    const data = {
      matchId: "match-004",
      tournamentId: "tournament-004",
      authorUserId: "user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.isCorrection).toBe(false);
    expect(event.correctionReason).toBeUndefined();
  });

  // ===== Cas Spécifiques - Sources Variées =====

  it("should emit event with source: manual", () => {
    const data = {
      matchId: "match-manual",
      tournamentId: "tournament-manual",
      authorUserId: "user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.source).toBe("manual");
  });

  it("should emit event with source: participant_declaration", () => {
    const data = {
      matchId: "match-participant",
      tournamentId: "tournament-participant",
      authorUserId: "user-001",
      isCorrection: false,
      source: "participant_declaration" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.source).toBe("participant_declaration");
  });

  it("should emit event with source: file_import", () => {
    const data = {
      matchId: "match-file",
      tournamentId: "tournament-file",
      authorUserId: "user-001",
      isCorrection: false,
      source: "file_import" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.source).toBe("file_import");
  });

  it("should emit event with source: startgg_sync", () => {
    const data = {
      matchId: "match-startgg",
      tournamentId: "tournament-startgg",
      authorUserId: "system",
      isCorrection: false,
      source: "startgg_sync" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.source).toBe("startgg_sync");
  });

  // ===== Cas Spécifiques - Auteurs Variés =====

  it("should emit event when authorUserId is admin", () => {
    const data = {
      matchId: "match-005",
      tournamentId: "tournament-005",
      authorUserId: "admin-user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.authorUserId).toBe("admin-user-001");
  });

  it("should emit event when authorUserId is system", () => {
    const data = {
      matchId: "match-006",
      tournamentId: "tournament-006",
      authorUserId: "system",
      isCorrection: false,
      source: "startgg_sync" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.authorUserId).toBe("system");
  });

  it("should emit event when authorUserId is participant", () => {
    const data = {
      matchId: "match-007",
      tournamentId: "tournament-007",
      authorUserId: "participant-001",
      isCorrection: false,
      source: "participant_declaration" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.authorUserId).toBe("participant-001");
  });

  // ===== Cas Spécifiques - Combinaisons d'Attributs =====

  it("should handle correction from startgg_sync with reason", () => {
    const data = {
      matchId: "match-008",
      tournamentId: "tournament-008",
      authorUserId: "system",
      isCorrection: true,
      correctionReason: "sync_startgg",
      source: "startgg_sync" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.source).toBe("startgg_sync");
    expect(event.isCorrection).toBe(true);
    expect(event.correctionReason).toBe("sync_startgg");
    expect(event.authorUserId).toBe("system");
  });

  it("should handle file import without correction", () => {
    const data = {
      matchId: "match-009",
      tournamentId: "tournament-009",
      authorUserId: "admin-001",
      isCorrection: false,
      source: "file_import" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.source).toBe("file_import");
    expect(event.isCorrection).toBe(false);
    expect(event.correctionReason).toBeUndefined();
  });

  // ===== Cas Spécifiques - Isolation et Gestion d'Erreurs =====

  it("should handle multiple subscribers in emitAsync chain", () => {
    const data = {
      matchId: "match-010",
      tournamentId: "tournament-010",
      authorUserId: "user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    // Mock emitAsync to return multiple subscriber results
    // Get the mock function
    eventEmitterMock.emitAsyncMock.mockResolvedValueOnce([
      { success: true },
      { success: true },
      { success: true },
    ]);

    const eventId = service.emitMatchResultRecorded(data);

    expect(eventId).toBeDefined();
    expect(eventEmitterMock.emitAsyncMock).toHaveBeenCalledOnce();

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.matchId).toBe("match-010");
  });

  it("should emit event even if subscriber throws error", () => {
    const data = {
      matchId: "match-011",
      tournamentId: "tournament-011",
      authorUserId: "user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    // Mock emitAsync to simulate Promise rejection
    // Get the mock function
    eventEmitterMock.emitAsyncMock.mockRejectedValueOnce(new Error("Subscriber error"));

    // Service should still return eventId despite subscriber error
    const eventId = service.emitMatchResultRecorded(data);

    expect(eventId).toBeDefined();
    expect(eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it("should maintain event structure with all required fields", () => {
    const data = {
      matchId: "match-012",
      tournamentId: "tournament-012",
      authorUserId: "user-001",
      isCorrection: true,
      correctionReason: "admin_correction",
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    // Get the mock function

    const call = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    // Verify all fields are present and correct
    expect(event.eventType).toBe("MatchResultRecorded");
    expect(event.eventId).toBeDefined();
    expect(event.timestamp).toBeInstanceOf(Date);
    expect(event.matchId).toBe("match-012");
    expect(event.tournamentId).toBe("tournament-012");
    expect(event.authorUserId).toBe("user-001");
    expect(event.isCorrection).toBe(true);
    expect(event.correctionReason).toBe("admin_correction");
    expect(event.source).toBe("manual");
  });

  it("should emit with same data passed to service", () => {
    const eventId1 = service.emitMatchResultRecorded({
      matchId: "match-a",
      tournamentId: "tournament-a",
      authorUserId: "user-a",
      isCorrection: false,
      source: "manual",
    });

    // Get the mock function
    const call1 = eventEmitterMock.emitAsyncMock.mock.calls[0];
    const event1 = call1?.[1] as MatchResultRecorded;

    expect(event1.matchId).toBe("match-a");
    expect(event1.tournamentId).toBe("tournament-a");
    expect(event1.authorUserId).toBe("user-a");

    // Verify rapid emissions are unique
    const eventId2 = service.emitMatchResultRecorded({
      matchId: "match-b",
      tournamentId: "tournament-b",
      authorUserId: "user-b",
      isCorrection: false,
      source: "manual",
    });

    expect(eventId1).not.toBe(eventId2);
  });
});
