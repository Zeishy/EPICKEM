export class LoginResponseDto {
  accessToken!: string;

  user!: {
    id: string;
    pseudo: string;
    email: string;
    role: "ADMIN" | "UTILISATEUR";
  };
}
