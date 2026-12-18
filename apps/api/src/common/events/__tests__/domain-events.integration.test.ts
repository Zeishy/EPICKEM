import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { DomainEventsModule } from "../domain-events.module.js";
import { DomainEventBusService } from "../domain-event-bus.service.js";
import { OnEvent } from "@nestjs/event-emitter";
import { Injectable } from "@nestjs/common";
import { DOMAIN_EVENTS } from "../domain-events.js";
import type { MatchResultRecorded } from "../domain-events.js";

/**
 * Subscriber de test qui enregistre les événements reçus.
 * Utilisé pour vérifier que le branchement fonctionne réellement.
 */
@Injectable()
class TestSubscriber {
  private receivedEvents: MatchResultRecorded[] = [];

  @OnEvent(DOMAIN_EVENTS.MATCH_RESULT_RECORDED)
  handleEvent(event: MatchResultRecorded): void {
    this.receivedEvents.push(event);
  }

  getReceivedEvents(): MatchResultRecorded[] {
    return this.receivedEvents;
  }

  clear(): void {
    this.receivedEvents = [];
  }
}

/**
 * Subscriber de test qui jette une exception.
 * Utilisé pour vérifier que les abonnés sont isolés.
 */
@Injectable()
class FailingSubscriber {
  @OnEvent(DOMAIN_EVENTS.MATCH_RESULT_RECORDED)
  handleEvent(_event: MatchResultRecorded): void {
    throw new Error("Subscriber intentionally failing");
  }
}

/**
 * Tests d'intégration RÉELS pour vérifier que :
 * 1. Les subscribers reçoivent VRAIMENT les événements
 * 2. L'isolation des abonnés fonctionne (un abonné qui jette ne remonte pas)
 * 3. L'événement porte les bonnes données (ADR-004 compliance)
 * 4. EventEmitter2 et le branchement fonctionnent réellement
 */
describe("DomainEventsModule Integration - Subscriber Branchement Vérifié", () => {
  let moduleRef: TestingModule;
  let service: DomainEventBusService;
  let testSubscriber: TestSubscriber;
  let failingSubscriber: FailingSubscriber;

  beforeAll(async () => {
    // Charge le vrai module avec le vrai EventEmitter2 et les abonnés de test
    moduleRef = await Test.createTestingModule({
      imports: [DomainEventsModule],
      providers: [TestSubscriber, FailingSubscriber], // Ajoute les abonnés de test
    }).compile();

    service = moduleRef.get<DomainEventBusService>(DomainEventBusService);
    testSubscriber = moduleRef.get<TestSubscriber>(TestSubscriber);
    failingSubscriber = moduleRef.get<FailingSubscriber>(FailingSubscriber);

    expect(service).toBeDefined();
    expect(testSubscriber).toBeDefined();
    expect(failingSubscriber).toBeDefined();
  });

  afterAll(async () => {
    await moduleRef.close();
  });

  describe("Branchement - Les subscribers reçoivent les événements", () => {
    it("should subscriber receive event with correct matchId and tournamentId", async () => {
      // VÉRIFICATION CLEF : L'abonné reçoit l'événement
      testSubscriber.clear();

      const data = {
        matchId: "branching-match-001",
        tournamentId: "branching-tournament-001",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      // Émettre l'événement
      const eventId = service.emitMatchResultRecorded(data);

      // Attendre un peu pour que l'événement soit traité (emitAsync est asynchrone)
      await new Promise((resolve) => setTimeout(resolve, 100));

      // ASSERTION CLEF : Le subscriber a reçu l'événement
      const receivedEvents = testSubscriber.getReceivedEvents();
      expect(receivedEvents.length).toBe(1);

      const receivedEvent = receivedEvents[0]!;
      expect(receivedEvent.eventId).toBe(eventId);
      expect(receivedEvent.matchId).toBe("branching-match-001");
      expect(receivedEvent.tournamentId).toBe("branching-tournament-001");
      expect(receivedEvent.authorUserId).toBe("user-001");
      expect(receivedEvent.eventType).toBe("MatchResultRecorded");
      expect(receivedEvent.isCorrection).toBe(false);
    });

    it("should subscriber receive correction event with reason", async () => {
      // VÉRIFICATION : L'abonné reçoit aussi les corrections
      testSubscriber.clear();

      const data = {
        matchId: "correction-match-002",
        tournamentId: "correction-tournament-002",
        authorUserId: "admin-001",
        isCorrection: true,
        correctionReason: "dispute_resolution",
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);
      await new Promise((resolve) => setTimeout(resolve, 100));

      const receivedEvents = testSubscriber.getReceivedEvents();
      expect(receivedEvents.length).toBe(1);

      const receivedEvent = receivedEvents[0]!;
      expect(receivedEvent.isCorrection).toBe(true);
      expect(receivedEvent.correctionReason).toBe("dispute_resolution");
    });

    it("should subscriber receive events from all sources", async () => {
      // VÉRIFICATION : L'abonné reçoit les événements de toutes les sources
      testSubscriber.clear();

      const sources = [
        { source: "manual" as const, name: "saisie admin" },
        { source: "participant_declaration" as const, name: "déclaration participant" },
        { source: "file_import" as const, name: "import fichier" },
        { source: "startgg_sync" as const, name: "sync start.gg" },
      ];

      for (const { source } of sources) {
        const data = {
          matchId: `match-${source}`,
          tournamentId: `tournament-${source}`,
          authorUserId: "user-001",
          isCorrection: false,
          source,
        };
        service.emitMatchResultRecorded(data);
      }

      await new Promise((resolve) => setTimeout(resolve, 150));

      // ASSERTION CLEF : Tous les événements reçus
      const receivedEvents = testSubscriber.getReceivedEvents();
      expect(receivedEvents.length).toBe(4);

      for (let i = 0; i < 4; i++) {
        expect(receivedEvents[i]!.source).toBe(sources[i]!.source);
      }
    });
  });

  describe("Isolation - L'échec d'un abonné ne remonte pas", () => {
    it("should failing subscriber error not break event emission", async () => {
      // VÉRIFICATION CLEF : Un abonné qui jette n'interrompt pas l'émission
      testSubscriber.clear();

      const data = {
        matchId: "isolation-test-match",
        tournamentId: "isolation-test-tournament",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      // Émettre : failingSubscriber va jeter, mais ça ne doit pas lever d'exception ici
      let emissionFailed = false;
      try {
        service.emitMatchResultRecorded(data);
        // Pas de await - on vérifie que emit() lui-même ne jette pas
      } catch {
        emissionFailed = true;
      }

      // ASSERTION CLEF : L'émission elle-même n'a pas jeté
      expect(emissionFailed).toBe(false);

      // Attendre le traitement asynchrone
      await new Promise((resolve) => setTimeout(resolve, 150));

      // ASSERTION CLEF : Le subscriber normal a quand même reçu l'événement
      const receivedEvents = testSubscriber.getReceivedEvents();
      expect(receivedEvents.length).toBe(1);
      expect(receivedEvents[0]!.matchId).toBe("isolation-test-match");
    });
  });

  describe("Conformité ADR-004", () => {
    it("should event have correct timestamp format", async () => {
      // VÉRIFICATION : timestamp est bien un Date
      testSubscriber.clear();

      const beforeEmit = new Date();
      const data = {
        matchId: "timestamp-test-match",
        tournamentId: "timestamp-test-tournament",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);
      await new Promise((resolve) => setTimeout(resolve, 100));

      const receivedEvents = testSubscriber.getReceivedEvents();
      expect(receivedEvents.length).toBe(1);

      const receivedEvent = receivedEvents[0]!;
      expect(receivedEvent.timestamp).toBeInstanceOf(Date);
      expect(receivedEvent.timestamp.getTime()).toBeGreaterThanOrEqual(beforeEmit.getTime());
    });

    it("should event have valid UUID for eventId", async () => {
      // VÉRIFICATION : eventId est un UUID valide
      testSubscriber.clear();

      const data = {
        matchId: "uuid-test-match",
        tournamentId: "uuid-test-tournament",
        authorUserId: "user-001",
        isCorrection: false,
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);
      await new Promise((resolve) => setTimeout(resolve, 100));

      const receivedEvents = testSubscriber.getReceivedEvents();
      expect(receivedEvents.length).toBe(1);

      const receivedEvent = receivedEvents[0]!;
      expect(receivedEvent.eventId).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i,
      );
    });
  });
});
