# ADR-004: Domain Event Bus pour le recalcul en cascade

## Statut

Accepté

## Contexte

EPICKEM reçoit des résultats de matchs de quatre sources distinctes :

1. Saisie manuelle par administrateur
2. Déclaration spontanée par participants
3. Import de fichier (CSV, Excel)
4. Synchronisation start.gg

Chaque source déclenche un besoin identique : recalcul de l'arbre, des qualifiés, des points des pronostics, des classements. Dupliquer cette logique dans quatre endpoints serait une violation du DRY et source de divergences.

L'ADR-003 établit que **les résultats sont la source de vérité** et que tout le reste se recalcule en cascade. Cette ADR définit le **mécanisme technique** de ce recalcul.

## Décisions

### 1. Mécanisme : In-Process Event Bus (pas de file durable)

**Choix :** Utiliser `@nestjs/event-emitter` (wrapper autour d'`EventEmitter2`), un bus d'événements mémoire, in-process.

**Justification :**

- Les quatre sources convergeront vers un appel unique : `emitMatchResultRecorded(data)`.
- Le découplage est assuré par l'interface événementielle, pas par une file externe (RabbitMQ, Kafka, Redis).
- Pas de frais opérationnels (pas de broker à maintenir).
- Pas de latence (pas d'I/O, pas de réseau).

**Conséquence :** ⚠️ **Si le processus meurt entre l'écriture du résultat et la fin du recalcul, le recalcul est perdu, sans rattrapage automatique.** (voir ci-dessous pour la mitigation)

### 2. Garanties de livraison : Fire-and-Forget avec isolation des abonnés

**Choix :** L'événement est émis en énumérant les `listeners()` directement et en les appelant via `Promise.allSettled()`. Les abonnés s'exécutent **en parallèle** ; l'échec d'un abonné **ne fait pas échouer** l'émission ni les autres abonnés.

**Garantie exacte :** Au plus une fois (at-most-once). L'événement est tué si le processus meure avant la fin de `Promise.allSettled()`.

**Justification :**

- Les abonnés doivent être robustes (try/catch, retry interne si besoin).
- L'absence d'un recalcul est mieux que l'interruption d'une saisie de résultat.
- Chaque abonné logue son succès/échec ; les écarts seront détectés lors du prochain calcul.

### 3. Comportement quand un abonné échoue

**Choix :** L'erreur de l'abonné est loguée mais ne remonte pas à l'appelant.

**Flux exact :**

1. `emitMatchResultRecorded()` retourne au source du résultat → transaction de saisie complète.
2. Les abonnés s'exécutent en parallèle.
3. Si un abonné jette : son erreur est loguée, les autres continuent.
4. L'appelant n'a **pas** de signal du succès/échec du recalcul.

**Mitigation du risque d'incohérence :**

- **Recalcul complet à la demande (issue #66)** : Un administrateur peut demander un recalcul intégral (les résultats sont toujours la source de vérité, donc tout peut être recompilé).
- **Audit des écarts** : Une tâche programmée (issue #66) compare les classements en BD avec un recalcul offline et alerte.
- **Logs structurés** : Chaque abonné logue `eventId`, `matchId`, `tournamentId` pour tracer la causalité.

## Implémentation

### Fichiers créés

- `apps/api/src/common/events/domain-events.ts` : Types et discriminateur.
- `apps/api/src/common/events/domain-event-bus.service.ts` : Service d'émission (`emitMatchResultRecorded`).
- `apps/api/src/common/events/domain-events.module.ts` : Intégration NestJS.
- `apps/api/src/common/events/subscribers/match-result-recalculation.subscriber.ts` : Premier abonné.

### Contrat de l'événement

```typescript
interface MatchResultRecorded {
  eventType: "MatchResultRecorded";
  eventId: string; // UUID
  timestamp: Date; // Date; sérialisée en ISO 8601 lors de la transmission JSON
  matchId: string; // Clé d'accès aux manches et résultats en BD
  tournamentId: string; // Identifiant du tournoi concerné
  authorUserId: string;
  isCorrection: boolean;
  correctionReason?: string;
  source: "manual" | "participant_declaration" | "file_import" | "startgg_sync";
}
```

**Note :** L'événement ne porte que `matchId`, pas le détail des manches. Les abonnés relisent la BD pour accéder aux `Manche` et `MancheResultat` complets. Cela respecte l'ADR-003 (résultats en BD = source de vérité) et décuple la flexibilité (changer la structure des résultats n'invalide pas les événements antérieurs).

### Contrat des abonnés

```typescript
@OnEvent(DOMAIN_EVENTS.MATCH_RESULT_RECORDED)
async handleMatchResultRecorded(event: MatchResultRecorded): Promise<void> {
  try {
    // Relire la BD pour obtenir le détail complet
    // Exécuter la logique métier
  } catch (error) {
    // Logger et ne pas relancer
    this.logger.error(...);
  }
}
```

**Obligation :** Chaque abonné doit envelopper sa logique dans un `try/catch`. Le bus ne le fera pas.

## Conséquences

### Positives

✅ Un seul point d'entrée pour le recalcul en cascade.
✅ Les quatre sources sont découplées (chacune peut évoluer sans toucher aux autres).
✅ Pas d'infrastructure externe.
✅ Testable en mémoire sans mock réseau.
✅ Les abonnés peuvent s'ajouter/retirer sans impacter la saisie.

### Négatives / À gérer

❌ Si le processus meurt durant le recalcul, l'incohérence est silencieuse (loguée, mais pas retournée à l'UI).
❌ Chaque abonné doit gérer ses erreurs (sinon unhandled rejection → crash du processus Node).
❌ Pas de garantie de livraison ("fire-and-forget").
❌ Les événements ne sont pas durables (pas d'historique à rejouer, sauf si loggés explicitement).

### Mitigation

- **Issue #66** : Audit des écarts (recalcul offline périodique).
- **Issue #66** : Recalcul complet à la demande (l'admin lance un rapatriement).
- **Logs** : Chaque émet et chaque abonné logue `eventId` pour tracer.
- **Discipline** : Tous les abonnés doivent avoir un `try/catch`.

## Références

- **ADR-003** : Les résultats (BD) sont la source de vérité.
- **Issue #128** : Création du domain event bus.
- **Issue #32** : Recalcul en cascade (implémentation des abonnés).
- **Issue #66** : Audit et recalcul à la demande.
- **Issue #40** : Diffusion temps réel, par l'abonné `RealtimeGateway` ([documentation](../api/realtime.md)).

## Questions ouvertes

1. **Rejouer des événements anciens ?** Actuellement non (pas de stockage des événements). Si besoin, il faudra un event store (issue ultérieure).
2. **Dead letter queue ?** Non pour l'instant (logs + audit #66 suffisent). À revisiter si divergences fréquentes.
3. **Timeout sur les abonnés ?** Non implémenté (chaque abonné gère sa durée). À envisager si abonné se bloque.
