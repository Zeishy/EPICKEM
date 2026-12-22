export interface JwtPayload {
  sub: string;
  email: string;
  pseudo: string;
  role: "ADMIN" | "UTILISATEUR";
  iat?: number;
  exp?: number;
}

export interface AuthUser {
  id: string;
  email: string;
  pseudo: string;
  role: "ADMIN" | "UTILISATEUR";
}
