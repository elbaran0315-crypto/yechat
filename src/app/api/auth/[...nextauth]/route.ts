import NextAuth from 'next-auth';
import GoogleProvider from 'next-auth/providers/google';
import { isAllowedEmail } from '@/lib/allowedEmails';

const handler = NextAuth({
  providers: [
    GoogleProvider({
      clientId: process.env.GOOGLE_CLIENT_ID!,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET!,
    }),
  ],
  pages: { signIn: '/login' },
  callbacks: {
    signIn({ user, profile }) {
      // Google says whether it has verified the address; an unverified one proves nothing.
      const verified = (profile as { email_verified?: boolean } | undefined)?.email_verified;
      return verified !== false && isAllowedEmail(user.email);
    },
  },
});

export { handler as GET, handler as POST };
