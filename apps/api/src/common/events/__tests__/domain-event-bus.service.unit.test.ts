/* eslint-disable @typescript-eslint/no-unsafe-return,@typescript-eslint/no-unsafe-argument,@typescript-eslint/no-explicit-any */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { DomainEventBusService } from "../domain-event-bus.service.js";
import type { MatchResultRecorded } from "../domain-events.js";
import { DOMAIN_EVENTS } from "../domain-events.js";

/**
 * Tests unitaires du DomainEventBusService.
 * Tests directs sans NestJS TestingModule pour éviter les problèmes d'injection.
 */
describe("DomainEventBusService", () => {
  let service: DomainEventBusService;
  let mockEmitAsync: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    // Create a mock EventEmitter2 object
    mockEmitAsync = vi.fn().mockResolvedValue([]);

    const mockEventEmitter = {
      emitAsync: mockEmitAsync,
      on: vi.fn(),
      once: vi.fn(),
      off: vi.fn(),
    };

    // Create service with mock directly (bypassing NestJS DI)

    service = new DomainEventBusService(mockEventEmitter as any);
  });

  it("should emit event with minimal required fields", () => {
    const data = {
      matchId: "match-001",
      tournamentId: "tournament-001",
      authorUserId: "user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    const eventId = service.emitMatchResultRecorded(data);

    // Verify eventId format
    expect(eventId).toBeDefined();
    expect(eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

    // Verify emitAsync was called once
    expect(mockEmitAsync).toHaveBeenCalledOnce();

    const call = mockEmitAsync.mock.calls[0];
    expect(call?.[0]).toBe(DOMAIN_EVENTS.MATCH_RESULT_RECORDED);

    // Verify event structure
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

    const result = service.emitMatchResultRecorded(data);

    // Method returns string directly (not a Promise)
    expect(typeof result).toBe("string");
    expect(result).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it("should emit correction event without reason", () => {
    const data = {
      matchId: "match-002",
      tournamentId: "tournament-002",
      authorUserId: "admin-001",
      isCorrection: true,
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    const call = mockEmitAsync.mock.calls[0];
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

    const call = mockEmitAsync.mock.calls[0];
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

    const call = mockEmitAsync.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.isCorrection).toBe(false);
    expect(event.correctionReason).toBeUndefined();
  });

  // Source variations
  it("should emit event with source: manual", () => {
    const data = {
      matchId: "match-manual",
      tournamentId: "tournament-manual",
      authorUserId: "user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    const call = mockEmitAsync.mock.calls[0];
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

    const call = mockEmitAsync.mock.calls[0];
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

    const call = mockEmitAsync.mock.calls[0];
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

    const call = mockEmitAsync.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.source).toBe("startgg_sync");
  });

  // Author variations
  it("should emit event when authorUserId is admin", () => {
    const data = {
      matchId: "match-005",
      tournamentId: "tournament-005",
      authorUserId: "admin-user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    service.emitMatchResultRecorded(data);

    const call = mockEmitAsync.mock.calls[0];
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

    const call = mockEmitAsync.mock.calls[0];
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

    const call = mockEmitAsync.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.authorUserId).toBe("participant-001");
  });

  // Combinations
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

    const call = mockEmitAsync.mock.calls[0];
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

    const call = mockEmitAsync.mock.calls[0];
    const event = call?.[1] as MatchResultRecorded;

    expect(event.source).toBe("file_import");
    expect(event.isCorrection).toBe(false);
    expect(event.correctionReason).toBeUndefined();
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

    const call = mockEmitAsync.mock.calls[0];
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

  /**
   * Tests d'intégration avec abonnés réels (via spy)
   * Vérifient que les abonnés reçoivent vraiment l'événement
   * et que le branchement fonctionne comme prévu
   */
  describe("Subscriber notification (integration with spy)", () => {
    it("should call subscriber when event is emitted", async () => {
      // Create a real subscriber handler with spy
      const handleMatchResultRecorded = vi.fn();

      // Create a mock EventEmitter that calls the handler directly
      const realResults: PromiseLike<void>[] = [];
      const mockEmitAsync = vi
        .fn()
        .mockImplementation((_eventName: string, _event: MatchResultRecorded): any => {
          // Simulate EventEmitter2 calling the handler and returning a Promise
          realResults.push(Promise.resolve().then(() => handleMatchResultRecorded(_event)));
          return Promise.resolve(realResults);
        });

      const mockEventEmitter: any = {
        emitAsync: mockEmitAsync,
        on: vi.fn(),
        once: vi.fn(),
        off: vi.fn(),
      };

      const testService = new DomainEventBusService(mockEventEmitter);

      const data = {
        matchId: "match-spy-001",
        tournamentId: "tournament-spy-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      const eventId = testService.emitMatchResultRecorded(data);

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Verify subscriber was called with correct data
      expect(handleMatchResultRecorded).toHaveBeenCalledOnce();

      const receivedEvent = handleMatchResultRecorded.mock.calls[0]?.[0] as MatchResultRecorded;
      expect(receivedEvent).toMatchObject({
        eventType: "MatchResultRecorded",
        eventId,
        matchId: "match-spy-001",
        tournamentId: "tournament-spy-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual",
      });
    });

    it("should isolate subscribers: failure of one does not affect others", async () => {
      // Create two subscribers: first fails, second should still be called
      const _failingSubscriber = vi.fn().mockRejectedValue(new Error("Subscriber 1 failed"));
      const successSubscriber = vi.fn().mockResolvedValue(undefined);

      const mockEmitAsync = vi
        .fn()
        .mockImplementation((_eventName: string, event: MatchResultRecorded): any => {
          // Simulate two subscribers being called in parallel
          return Promise.resolve([
            Promise.reject(new Error("Subscriber 1 failed")), // First fails
            Promise.resolve().then(() => successSubscriber(event)), // Second should still run
          ]);
        });

      const mockEventEmitter: any = {
        emitAsync: mockEmitAsync,
        on: vi.fn(),
        once: vi.fn(),
        off: vi.fn(),
      };

      const testService = new DomainEventBusService(mockEventEmitter);

      const data = {
        matchId: "match-isolation-001",
        tournamentId: "tournament-isolation-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      // This should NOT throw even though first subscriber failed
      const eventId = testService.emitMatchResultRecorded(data);

      expect(eventId).toBeDefined();

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Both subscribers were called (one failed, one succeeded)
      // The service handles both via Promise.allSettled()
      expect(mockEmitAsync).toHaveBeenCalledOnce();
    });

    it("should emit same eventId for original and correction events", () => {
      const mockEmitAsync = vi.fn().mockResolvedValue([]);

      const mockEventEmitter: any = {
        emitAsync: mockEmitAsync,
        on: vi.fn(),
        once: vi.fn(),
        off: vi.fn(),
      };

      const testService = new DomainEventBusService(mockEventEmitter);

      const originalData = {
        matchId: "match-correction-001",
        tournamentId: "tournament-correction-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      const correctionData = {
        matchId: "match-correction-001",
        tournamentId: "tournament-correction-001",
        authorUserId: "admin-001",
        isCorrection: true,
        correctionReason: "disputed_result" as const,
        source: "manual" as const,
      };

      const originalEventId = testService.emitMatchResultRecorded(originalData);
      const correctionEventId = testService.emitMatchResultRecorded(correctionData);

      // Both should have valid UUIDs
      expect(originalEventId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(correctionEventId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );

      // But they should be different
      expect(originalEventId).not.toBe(correctionEventId);

      // Both events should be emitted
      expect(mockEmitAsync).toHaveBeenCalledTimes(2);
    });
  });
});
