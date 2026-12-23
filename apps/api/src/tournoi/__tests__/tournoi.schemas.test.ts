import { describe, it, expect } from "vitest";
import { TournoiLieu, TournoiVisibilite, ModeParticipant, ModePronostic } from "@prisma/client";
import {
  CreateTournoiInputSchema,
  UpdateTournoiInputSchema,
  TournoiListQuerySchema,
} from "../tournoi.schemas.js";

/**
 * Les invariants inter-champs ne sont validés par Zod que sur la création, où la requête
 * porte l'état complet. Sur la mise à jour, c'est TournoiService.validateTournoiInvariants
 * qui tranche, après fusion avec la ligne en base.
 */
describe("Schémas de validation Tournoi", () => {
  const creationValide = {
    jeuId: "clh3k4j5n0000qzrm5x8y9z1a",
    nom: "Coupe de test",
    slug: "coupe-de-test",
    lieu: TournoiLieu.EN_LIGNE,
    visibilite: TournoiVisibilite.PUBLIQUE,
    modeParticipant: ModeParticipant.SOLO,
    modePronostic: ModePronostic.MATCH,
  };

  describe("CreateTournoiInputSchema", () => {
    it("accepte une création SOLO complète", () => {
      expect(CreateTournoiInputSchema.safeParse(creationValide).success).toBe(true);
    });

    it("exige les deux tailles d'équipe en mode EQUIPE", () => {
      const r = CreateTournoiInputSchema.safeParse({
        ...creationValide,
        modeParticipant: ModeParticipant.EQUIPE,
      });

      expect(r.success).toBe(false);
      if (!r.success) {
        expect(r.error.issues.map((i) => i.path.join("."))).toEqual(
          expect.arrayContaining(["tailleEquipeMin", "tailleEquipeMax"]),
        );
      }
    });

    it("refuse une date de début postérieure à la date de fin", () => {
      const r = CreateTournoiInputSchema.safeParse({
        ...creationValide,
        commenceAt: "2026-12-26T00:00:00Z",
        termineAt: "2026-12-25T00:00:00Z",
      });

      expect(r.success).toBe(false);
    });
  });

  describe("UpdateTournoiInputSchema", () => {
    // Régression : tant que validateTournoiCrossFields était posé sur ce schéma, ce patch
    // était refusé en 400 alors même que le tournoi visé avait déjà ses deux tailles en base.
    // L'invariant porte sur l'état final, que seul le service connaît.
    it("accepte un patch qui repasse le tournoi en EQUIPE sans redonner les tailles", () => {
      const r = UpdateTournoiInputSchema.safeParse({ modeParticipant: ModeParticipant.EQUIPE });

      expect(r.success).toBe(true);
    });

    it("accepte un patch qui efface une taille d'équipe", () => {
      expect(UpdateTournoiInputSchema.safeParse({ tailleEquipeMin: null }).success).toBe(true);
    });

    it("accepte un patch qui efface les dates", () => {
      const r = UpdateTournoiInputSchema.safeParse({ commenceAt: null, termineAt: null });

      expect(r.success).toBe(true);
    });

    it("valide toujours la forme de chaque champ", () => {
      expect(UpdateTournoiInputSchema.safeParse({ nom: "" }).success).toBe(false);
      expect(UpdateTournoiInputSchema.safeParse({ slug: "Pas Un Slug" }).success).toBe(false);
      expect(UpdateTournoiInputSchema.safeParse({ tailleEquipeMin: 0 }).success).toBe(false);
      expect(UpdateTournoiInputSchema.safeParse({ lieu: "AILLEURS" }).success).toBe(false);
    });
  });

  describe("TournoiListQuerySchema", () => {
    it("coerce les nombres de la query string et applique take par défaut", () => {
      const r = TournoiListQuerySchema.safeParse({ skip: "10" });

      expect(r.success).toBe(true);
      if (r.success) {
        expect(r.data.skip).toBe(10);
        expect(r.data.take).toBe(20);
      }
    });

    it("plafonne take à 100 et refuse un statut inconnu", () => {
      expect(TournoiListQuerySchema.safeParse({ take: "101" }).success).toBe(false);
      expect(TournoiListQuerySchema.safeParse({ statut: "TERMINE" }).success).toBe(false);
    });
  });
});
