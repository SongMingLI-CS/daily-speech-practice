import "next-auth";

declare module "next-auth" {
  interface User {
    sessionVersion?: number;
  }
  interface Session {
    user: {
      id: string;
      sessionVersion: number;
      authenticatedAt: number;
      name?: string | null;
      email?: string | null;
      image?: string | null;
    };
  }
}
