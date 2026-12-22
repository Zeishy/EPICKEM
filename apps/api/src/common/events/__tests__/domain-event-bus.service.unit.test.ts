import { describe, it, expect, beforeEach, vi } from "vitest";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { DomainEventBusService } from "../domain-event-bus.service.js";
import type { MatchResultRecorded } from "../domain-events.js";
import { DOMAIN_EVENTS } from "../domain-events.js";

/**
 * Tests unitaires du DomainEventBusService.
 * Utilise des vrais EventEmitter2 pour l'isolation garantie.
 * Tests de livraison et d'isolation réels (pas de mocks sur EventEmitter).
 * Conformité ADR-004 : isolation via Promise.allSettled()
 */
describe("DomainEventBusService (Unit Tests with Real EventEmitter2)", () => {
  let service: DomainEventBusService;
  let emitter: EventEmitter2;

  beforeEach(() => {
    emitter = new EventEmitter2();
    service = new DomainEventBusService(emitter);
  });

  describe("Event generation", () => {
    it("should return valid UUID for emitted event", () => {
      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      const eventId = service.emitMatchResultRecorded(data);

      expect(eventId).toBeDefined();
      expect(eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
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

    it("should return immediately without awaiting subscribers", () => {
      let subscriberCalled = false;
      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, () => {
        // Subscriber runs async but we don't await it
        // eslint-disable-next-line @typescript-eslint/no-floating-promises
        new Promise((resolve) => setTimeout(resolve, 100)).then(() => {
          subscriberCalled = true;
        });
      });

      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      const start = Date.now();
      service.emitMatchResultRecorded(data);
      const duration = Date.now() - start;

      // Emission should return immediately (< 50ms)
      expect(duration).toBeLessThan(50);
      // Subscriber hasn't executed yet
      expect(subscriberCalled).toBe(false);
    });
  });

  describe("Subscriber notification", () => {
    it("should deliver event to subscriber with correct structure", async () => {
      const handler = vi.fn();
      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, handler);

      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      const eventId = service.emitMatchResultRecorded(data);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(handler).toHaveBeenCalledOnce();
      const event = handler.mock.calls[0]?.[0] as MatchResultRecorded;

      expect(event).toMatchObject({
        eventType: "MatchResultRecorded",
        eventId,
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual",
      });
      expect(event.timestamp).toBeInstanceOf(Date);
    });

    it("should include all required fields in emitted event", async () => {
      const handler = vi.fn();
      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, handler);

      const data = {
        matchId: "match-002",
        tournamentId: "tournament-002",
        authorUserId: "admin-001",
        isCorrection: true,
        correctionReason: "disputed_result" as const,
        source: "manual" as const,
      };

      const eventId = service.emitMatchResultRecorded(data);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(handler).toHaveBeenCalledOnce();
      const event = handler.mock.calls[0]?.[0] as MatchResultRecorded;

      // Verify all required fields
      expect(event.eventType).toBe("MatchResultRecorded");
      expect(event.eventId).toBe(eventId);
      expect(event.timestamp).toBeInstanceOf(Date);
      expect(event.matchId).toBe("match-002");
      expect(event.tournamentId).toBe("tournament-002");
      expect(event.authorUserId).toBe("admin-001");
      expect(event.isCorrection).toBe(true);
      expect(event.correctionReason).toBe("disputed_result");
      expect(event.source).toBe("manual");
    });
  });

  describe("Subscriber isolation (ADR-004 compliance)", () => {
    it("should isolate subscribers: failure of one does not affect others", async () => {
      // Create two subscribers: first fails, second should still be called
      const failingSubscriber = vi.fn().mockRejectedValue(new Error("Subscriber 1 failed"));
      const successSubscriber = vi.fn().mockResolvedValue(undefined);

      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, failingSubscriber);
      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, successSubscriber);

      const data = {
        matchId: "match-isolation-001",
        tournamentId: "tournament-isolation-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      // This should NOT throw even though first subscriber failed
      const eventId = service.emitMatchResultRecorded(data);

      expect(eventId).toBeDefined();

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Both subscribers must be called, even though first rejected (isolation guaranteed)
      expect(failingSubscriber).toHaveBeenCalledOnce();
      expect(successSubscriber).toHaveBeenCalledOnce();

      // Both should have received the event with correct structure
      const failingCall = failingSubscriber.mock.calls[0]?.[0] as MatchResultRecorded;
      const successCall = successSubscriber.mock.calls[0]?.[0] as MatchResultRecorded;

      expect(failingCall).toMatchObject({
        eventType: "MatchResultRecorded",
        eventId,
        matchId: "match-isolation-001",
      });

      expect(successCall).toMatchObject({
        eventType: "MatchResultRecorded",
        eventId,
        matchId: "match-isolation-001",
      });
    });

    it("should emit different eventId for each emission", () => {
      const data = {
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

      const originalEventId = service.emitMatchResultRecorded(data);
      const correctionEventId = service.emitMatchResultRecorded(correctionData);

      // Both should have valid UUIDs
      expect(originalEventId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
      expect(correctionEventId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );

      // But they should be different (each emission generates unique ID)
      expect(originalEventId).not.toBe(correctionEventId);
    });

    it("un abonné qui jette en synchrone n'interrompt ni l'émission ni les autres", async () => {
      const throwing = vi.fn(() => {
        throw new Error("sync boom");
      });
      const succeeding = vi.fn().mockResolvedValue(undefined);

      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, throwing);
      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, succeeding);

      const data = {
        matchId: "match-sync-throw",
        tournamentId: "tournament-sync-throw",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      // This should NOT throw even though first subscriber failed synchronously
      expect(() => service.emitMatchResultRecorded(data)).not.toThrow();

      // Wait for async processing
      await new Promise((resolve) => setTimeout(resolve, 100));

      // Both should have been called (isolation guaranteed)
      expect(throwing).toHaveBeenCalledOnce();
      expect(succeeding).toHaveBeenCalledOnce();
    });
  });

  describe("Source variations", () => {
    it("should handle different sources (manual, file_import, startgg_sync)", async () => {
      const handler = vi.fn();
      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, handler);

      const sources = ["manual", "file_import", "startgg_sync"] as const;

      for (const source of sources) {
        handler.mockClear();

        const data = {
          matchId: "match-001",
          tournamentId: "tournament-001",
          authorUserId: "user-001",
          isCorrection: false,
          source,
        };

        service.emitMatchResultRecorded(data);
        await new Promise((resolve) => setTimeout(resolve, 50));

        expect(handler).toHaveBeenCalled();
        const event = handler.mock.calls[0]?.[0] as MatchResultRecorded;
        expect(event.source).toBe(source);
      }
    });
  });

  describe("Correction events", () => {
    it("should handle correction event with reason", async () => {
      const handler = vi.fn();
      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, handler);

      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "admin-001",
        isCorrection: true,
        correctionReason: "disputed_result" as const,
        source: "manual" as const,
      };

      const eventId = service.emitMatchResultRecorded(data);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(handler).toHaveBeenCalled();
      const event = handler.mock.calls[0]?.[0] as MatchResultRecorded;

      expect(event.isCorrection).toBe(true);
      expect(event.correctionReason).toBe("disputed_result");
      expect(event.eventId).toBe(eventId);
    });

    it("should handle correction event without reason", async () => {
      const handler = vi.fn();
      emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, handler);

      const data = {
        matchId: "match-001",
        tournamentId: "tournament-001",
        authorUserId: "admin-001",
        isCorrection: true,
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);
      await new Promise((resolve) => setTimeout(resolve, 50));

      expect(handler).toHaveBeenCalled();
      const event = handler.mock.calls[0]?.[0] as MatchResultRecorded;

      expect(event.isCorrection).toBe(true);
      expect(event.correctionReason).toBeUndefined();
    });
  });
});
