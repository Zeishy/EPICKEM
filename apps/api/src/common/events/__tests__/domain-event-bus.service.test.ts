import { Test, TestingModule } from "@nestjs/testing";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { EventEmitter2 } from "@nestjs/event-emitter";
import { DomainEventBusService } from "../domain-event-bus.service.js";
import type { MatchResultRecorded } from "../domain-events.js";

describe("DomainEventBusService", () => {
  let moduleRef: TestingModule;
  let service: DomainEventBusService;
  let eventEmitterMock: EventEmitter2;

  beforeAll(async () => {
    moduleRef = await Test.createTestingModule({
      providers: [
        DomainEventBusService,
        {
          provide: EventEmitter2,
          useValue: {
            emit: vi.fn(),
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

  afterAll(async () => {
    await moduleRef.close();
  });

  describe("emitMatchResultRecorded", () => {
    it("should emit MatchResultRecorded event once with valid data", () => {
      const data = {
        matchId: "match-123",
        stageId: "stage-456",
        tournamentId: "tournament-789",
        authorUserId: "user-001",
        isCorrection: false,
        results: [
          { participantId: "p1", score: 2 },
          { participantId: "p2", score: 0 },
        ],
        source: "manual" as const,
      };

      const eventId = service.emitMatchResultRecorded(data);

      expect(eventId).toBeDefined();
      expect(eventId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmit = vi.mocked(eventEmitterMock.emit);
      expect(mockEmit).toHaveBeenCalledOnce();

      const emittedEvent = mockEmit.mock.calls[0]![1] as MatchResultRecorded;
      expect(emittedEvent).toMatchObject({
        eventType: "MatchResultRecorded",
        eventId,
        matchId: data.matchId,
        stageId: data.stageId,
        tournamentId: data.tournamentId,
        authorUserId: data.authorUserId,
        isCorrection: false,
        source: "manual",
      });
    });

    it("should emit event with correction flag and reason", () => {
      vi.clearAllMocks();

      const data = {
        matchId: "match-123",
        stageId: "stage-456",
        tournamentId: "tournament-789",
        authorUserId: "user-001",
        isCorrection: true,
        correctionReason: "dispute",
        results: [
          { participantId: "p1", score: 2 },
          { participantId: "p2", score: 1 },
        ],
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmit = vi.mocked(eventEmitterMock.emit);
      expect(mockEmit).toHaveBeenCalledOnce();

      const emittedEvent = mockEmit.mock.calls[0]![1] as MatchResultRecorded;
      expect(emittedEvent).toMatchObject({
        isCorrection: true,
        correctionReason: "dispute",
      });
    });

    it("should emit event with startgg_sync source", () => {
      vi.clearAllMocks();

      const data = {
        matchId: "match-123",
        stageId: "stage-456",
        tournamentId: "tournament-789",
        authorUserId: "system",
        isCorrection: false,
        results: [
          { participantId: "p1", score: 1 },
          { participantId: "p2", score: 0 },
        ],
        source: "startgg_sync" as const,
      };

      service.emitMatchResultRecorded(data);

      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmit = vi.mocked(eventEmitterMock.emit);
      expect(mockEmit).toHaveBeenCalledOnce();

      const emittedEvent = mockEmit.mock.calls[0]![1] as MatchResultRecorded;
      expect(emittedEvent).toMatchObject({
        source: "startgg_sync",
      });
    });

    it("should include timestamp in emitted event", () => {
      vi.clearAllMocks();
      const beforeEmit = new Date();

      const data = {
        matchId: "match-123",
        stageId: "stage-456",
        tournamentId: "tournament-789",
        authorUserId: "user-001",
        isCorrection: false,
        results: [{ participantId: "p1", score: 1 }],
        source: "manual" as const,
      };

      service.emitMatchResultRecorded(data);

      const afterEmit = new Date();
      // eslint-disable-next-line @typescript-eslint/unbound-method
      const mockEmit = vi.mocked(eventEmitterMock.emit);

      const emittedEvent = mockEmit.mock.calls[0]![1] as MatchResultRecorded;

      expect(emittedEvent.timestamp).toBeInstanceOf(Date);
      expect(emittedEvent.timestamp.getTime()).toBeGreaterThanOrEqual(beforeEmit.getTime());
      expect(emittedEvent.timestamp.getTime()).toBeLessThanOrEqual(afterEmit.getTime());
    });
  });
});
