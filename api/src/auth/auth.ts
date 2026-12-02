import { env, waitUntil } from 'cloudflare:workers';
import { betterAuth } from 'better-auth';

import { sendCodeEmail } from '../email/send.ts';
import { authOptions } from './options.ts';

function create() {
  return betterAuth(
    authOptions({
      database: env.DB,
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.PUBLIC_URL,
      appScheme: env.APP_SCHEME,
      google:
        env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
          ? { clientId: env.GOOGLE_CLIENT_ID, clientSecret: env.GOOGLE_CLIENT_SECRET }
          : undefined,
      sendCode: sendCodeEmail,
      background: (promise) => waitUntil(promise),
    }),
  );
}

let instance: ReturnType<typeof create> | undefined;

/** One auth instance per isolate; bindings come from cloudflare:workers. */
export function auth() {
  instance ??= create();
  return instance;
}

export type Session = NonNullable<
  Awaited<ReturnType<ReturnType<typeof auth>['api']['getSession']>>
>;
