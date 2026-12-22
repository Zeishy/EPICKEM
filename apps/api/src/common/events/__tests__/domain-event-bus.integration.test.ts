import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { DomainEventBusService } from "../domain-event-bus.service.js";
import { DomainEventsModule } from "../domain-events.module.js";
import { DOMAIN_EVENTS } from "../domain-events.js";
import type { MatchResultRecorded } from "../domain-events.js";

/**
 * Tests d'intégration RÉELS (sans mocks) du DomainEventBusService.
 * Vérifie que les événements sont correctement émis et que les subscribers sont enregistrés.
 * Conformité ADR-004 : isolation des abonnés et fire-and-forget.
 *
 * NOTE: Ces tests testent l'intégration Nest (module, service, EventEmitter2).
 * Les tests unitaires (domain-event-bus.service.unit.test.ts) testent l'isolation des subscribers.
 */
describe("DomainEventBusService (Integration)", () => {
  let module: TestingModule;
  let service: DomainEventBusService;
  let emitter: EventEmitter2;

  beforeEach(async () => {
    module = await Test.createTestingModule({
      imports: [DomainEventsModule],
    }).compile();

    service = module.get<DomainEventBusService>(DomainEventBusService);
    emitter = module.get<EventEmitter2>(EventEmitter2);

    // Wait for event propagation
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

  afterEach(async () => {
    await module.close();
  });

  it("should emit event and return eventId immediately", () => {
    const data = {
      matchId: "match-001",
      tournamentId: "tournament-001",
      authorUserId: "user-001",
      isCorrection: false,
      source: "manual" as const,
    };

    const eventId = service.emitMatchResultRecorded(data);

    // Verify eventId is returned immediately
    expect(eventId).toBeDefined();
    expect(eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it("each emission generates unique eventId", () => {
    const data = {
      matchId: "match-002",
      tournamentId: "tournament-002",
      authorUserId: "user-002",
      isCorrection: false,
      source: "manual" as const,
    };

    const eventId1 = service.emitMatchResultRecorded(data);
    const eventId2 = service.emitMatchResultRecorded(data);

    expect(eventId1).not.toBe(eventId2);
    expect(eventId1).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
    expect(eventId2).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
  });

  it("subscribers receive events via EventEmitter2", async () => {
    const receivedEvents: MatchResultRecorded[] = [];

    // Register a temporary listener to capture events
    const listener = (event: MatchResultRecorded) => {
      receivedEvents.push(event);
    };
    emitter.on(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, listener);

    const eventId = service.emitMatchResultRecorded({
      matchId: "match-003",
      tournamentId: "tournament-003",
      authorUserId: "user-003",
      isCorrection: false,
      source: "manual" as const,
    });

    // Wait for async event propagation
    await new Promise((resolve) => setTimeout(resolve, 20));

    expect(receivedEvents).toHaveLength(1);
    const event = receivedEvents[0]!;
    expect(event).toMatchObject({
      eventType: "MatchResultRecorded",
      eventId,
      matchId: "match-003",
      tournamentId: "tournament-003",
      authorUserId: "user-003",
      isCorrection: false,
      source: "manual",
    });
    expect(event.timestamp).toBeInstanceOf(Date);

    emitter.removeListener(DOMAIN_EVENTS.MATCH_RESULT_RECORDED, listener);
  });

  it("fire-and-forget: emission does not block caller", () => {
    const data = {
      matchId: "match-004",
      tournamentId: "tournament-004",
      authorUserId: "user-004",
      isCorrection: false,
      source: "manual" as const,
    };

    const startTime = Date.now();
    service.emitMatchResultRecorded(data);
    const endTime = Date.now();

    // Emission should return immediately, not wait for subscriber
    expect(endTime - startTime).toBeLessThan(50);
  });

  it("correction event generates unique eventId", () => {
    const data = {
      matchId: "match-correction",
      tournamentId: "tournament-005",
      authorUserId: "user-005",
      isCorrection: false,
      source: "manual" as const,
    };

    const correctionData = {
      matchId: "match-correction",
      tournamentId: "tournament-005",
      authorUserId: "admin-005",
      isCorrection: true,
      correctionReason: "dispute" as const,
      source: "manual" as const,
    };

    const originalEventId = service.emitMatchResultRecorded(data);
    const correctionEventId = service.emitMatchResultRecorded(correctionData);

    // Verify both events were emitted with different IDs
    expect(originalEventId).not.toBe(correctionEventId);
    expect(originalEventId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
    expect(correctionEventId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
    );
  });
});
