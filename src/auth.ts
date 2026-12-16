// Connexion LinkedIn en mode local. Usage : npm run auth
// (En mode web, ouvrez plutôt https://votre-domaine/auth.)
import { createServer } from "node:http";
import { randomBytes } from "node:crypto";
import { config, redirectUri } from "./config.js";
import { echangerCode, urlAutorisation } from "./oauth.js";

if (!config.clientId || !config.clientSecret) {
  console.error("LINKEDIN_CLIENT_ID et LINKEDIN_CLIENT_SECRET doivent être définis dans le fichier .env.");
  process.exit(1);
}

const state = randomBytes(16).toString("hex");

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", redirectUri());
  if (url.pathname !== "/callback") {
    res.writeHead(404).end();
    return;
  }
  const fin = (code: number, msg: string) => {
    res.writeHead(code, { "Content-Type": "text/html; charset=utf-8" }).end(`<p style="font-family:sans-serif">${msg}</p>`);
    console.log(msg.replace(/<[^>]+>/g, ""));
    server.close();
  };
  if (url.searchParams.get("state") !== state) return fin(400, "État OAuth invalide, recommencez.");
  const err = url.searchParams.get("error");
  if (err) return fin(400, `Autorisation refusée : ${err}`);
  try {
    const { nom, expire_le } = await echangerCode(url.searchParams.get("code") ?? "", redirectUri());
    fin(200, `<b>Connecté en tant que ${nom}.</b> Jeton valable jusqu'au ${expire_le.slice(0, 10)}. Vous pouvez fermer cet onglet.`);
  } catch (e) {
    fin(500, `Erreur : ${(e as Error).message}`);
  }
});

server.listen(config.redirectPort, () => {
  console.log("Ouvrez cette adresse dans votre navigateur pour autoriser l'application :\n");
  console.log(urlAutorisation(redirectUri(), state) + "\n");
});
