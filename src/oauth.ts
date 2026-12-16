// Connexion OAuth 2.0 LinkedIn (publication), partagée par le mode local (auth.ts) et le mode web (http.ts).
import { config } from "./config.js";
import { ecrireJeton } from "./store.js";

export const SCOPES = "openid profile w_member_social";

export function urlAutorisation(redirectUri: string, state: string): string {
  const u = new URL("https://www.linkedin.com/oauth/v2/authorization");
  u.search = new URLSearchParams({
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: redirectUri,
    state,
    scope: SCOPES,
  }).toString();
  return u.toString();
}

/** Échange le code contre un jeton, lit le profil, enregistre le tout. */
export async function echangerCode(code: string, redirectUri: string): Promise<{ nom: string; expire_le: string }> {
  const tokenRes = await fetch("https://www.linkedin.com/oauth/v2/accessToken", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: redirectUri,
      client_id: config.clientId,
      client_secret: config.clientSecret,
    }),
  });
  if (!tokenRes.ok) throw new Error(`Échange du code impossible : ${await tokenRes.text()}`);
  const tok: any = await tokenRes.json();

  const meRes = await fetch("https://api.linkedin.com/v2/userinfo", { headers: { Authorization: `Bearer ${tok.access_token}` } });
  if (!meRes.ok) throw new Error(`Lecture du profil impossible : ${await meRes.text()}`);
  const me: any = await meRes.json();

  const expire_le = new Date(Date.now() + (tok.expires_in ?? 0) * 1000).toISOString();
  ecrireJeton({ access_token: tok.access_token, expires_at: expire_le, person_urn: `urn:li:person:${me.sub}`, nom: me.name });
  return { nom: me.name, expire_le };
}
