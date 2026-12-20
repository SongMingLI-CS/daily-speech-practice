import "server-only";

import { headers } from "next/headers";
import { compare } from "bcryptjs";
import { and, eq } from "drizzle-orm";
import { getServerSession, type NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import GitHubProvider from "next-auth/providers/github";
import GoogleProvider from "next-auth/providers/google";

import { db } from "@/db";
import { oauthAccounts, userCredentials, users } from "@/db/schema";
import { loginSchema } from "@/lib/auth-validation";

const providers: NextAuthOptions["providers"] = [
  CredentialsProvider({
    name: "邮箱和密码",
    credentials: {
      email: { label: "邮箱", type: "email" },
      password: { label: "密码", type: "password" },
    },
    async authorize(credentials) {
      const parsed = loginSchema.safeParse(credentials);
      if (!parsed.success) return null;

      const [account] = await db
        .select({
          id: users.id,
          name: users.name,
          sessionVersion: users.sessionVersion,
          email: users.email,
          image: users.image,
          passwordHash: userCredentials.passwordHash,
        })
        .from(users)
        .innerJoin(userCredentials, eq(userCredentials.userId, users.id))
        .where(eq(users.email, parsed.data.email))
        .limit(1);

      if (!account || !(await compare(parsed.data.password, account.passwordHash))) {
        return null;
      }

      return {
        id: account.id,
        sessionVersion: account.sessionVersion,
        name: account.name,
        email: account.email,
        image: account.image,
      };
    },
  }),
];

if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
  providers.push(
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
    }),
  );
}

if (process.env.GITHUB_ID && process.env.GITHUB_SECRET) {
  providers.push(
    GitHubProvider({
      clientId: process.env.GITHUB_ID,
      clientSecret: process.env.GITHUB_SECRET,
    }),
  );
}

export const authOptions: NextAuthOptions = {
  session: { strategy: "jwt" },
  pages: { signIn: "/login" },
  providers,
  callbacks: {
    async signIn({ user, account }) {
      if (!account || account.provider === "credentials") return true;

      const [linkedAccount] = await db
        .select({
          userId: users.id,
          version: users.sessionVersion,
          email: users.email,
          name: users.name,
        })
        .from(oauthAccounts)
        .innerJoin(users, eq(users.id, oauthAccounts.userId))
        .where(
          and(
            eq(oauthAccounts.provider, account.provider),
            eq(oauthAccounts.providerAccountId, account.providerAccountId),
          ),
        )
        .limit(1);

      // Only previously linked providers may sign in. Email alone cannot bind identities.
      if (!linkedAccount) return false;
      user.id = linkedAccount.userId;
      user.email = linkedAccount.email;
      user.name = linkedAccount.name;
      user.sessionVersion = linkedAccount.version;
      return true;
    },
    jwt({ token, user }) {
      if (user?.id) {
        token.sub = user.id;
        token.version = user.sessionVersion;
        token.authenticatedAt = Date.now();
      }
      return token;
    },
    async session({ session, token }) {
      if (
        !token.sub ||
        typeof token.version !== "number" ||
        typeof token.authenticatedAt !== "number"
      ) {
        return { expires: new Date(0).toISOString() };
      }
      const [live] = await db
        .select({
          id: users.id,
          name: users.name,
          email: users.email,
          sessionVersion: users.sessionVersion,
        })
        .from(users)
        .where(and(eq(users.id, token.sub), eq(users.sessionVersion, token.version)))
        .limit(1);
      if (!live) return { expires: new Date(0).toISOString() };
      return { ...session, user: { ...live, authenticatedAt: token.authenticatedAt } };
    },
  },
};

export async function getCurrentUser() {
  const session = await getServerSession(authOptions);
  const expected = (await headers()).get("x-practice-account");
  if (expected && expected !== session?.user?.id) return null;
  return session?.user?.id ? session.user : null;
}
