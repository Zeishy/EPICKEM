import { z } from "zod";

export const RegisterSchema = z.object({
  pseudo: z
    .string()
    .min(3, "Pseudo doit contenir au moins 3 caractères")
    .max(50, "Pseudo ne peut pas dépasser 50 caractères"),
  email: z.email("Email invalide").transform((e) => e.toLowerCase()),
  password: z
    .string()
    .min(8, "Mot de passe doit contenir au moins 8 caractères")
    .max(128, "Mot de passe ne peut pas dépasser 128 caractères"),
});

export type RegisterInput = z.infer<typeof RegisterSchema>;

export const LoginSchema = z.object({
  email: z.email("Email invalide").transform((e) => e.toLowerCase()),
  password: z.string().min(1, "Mot de passe requis"),
});

export type LoginInput = z.infer<typeof LoginSchema>;
