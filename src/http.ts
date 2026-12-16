// Mode web : serveur MCP distant (Streamable HTTP) pour claude.ai, ChatGPT, etc.
// Routes :
//   POST /mcp       → MCP, protégé par l'en-tête  Authorization: Bearer <MCP_SECRET>
//   GET  /auth      → connexion LinkedIn (le navigateur demande un mot de passe : MCP_SECRET)
//   GET  /callback  → retour OAuth LinkedIn
//   GET  /health    → vérification simple
// Publie aussi automatiquement les brouillons programmés toutes les 5 minutes.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { randomBytes, timingSafeEqual } from "node:crypto";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { config } from "./config.js";
import { creerServeur } from "./tools.js";
import { echangerCode, urlAutorisation } from "./oauth.js";
import { publierDus } from "./linkedin.js";

const SECRET = process.env.MCP_SECRET || "";
const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "127.0.0.1"; // derrière un reverse proxy (Caddy)
const PUBLIC_URL = (process.env.PUBLIC_URL || "").replace(/\/$/, "");

if (SECRET.length < 32) {
  console.error("MCP_SECRET doit faire au moins 32 caractères (générez-le avec : openssl rand -hex 32).");
  process.exit(1);
}
if (!PUBLIC_URL) {
  console.error("PUBLIC_URL manquant (ex. https://mcp.nivel.fr).");
  process.exit(1);
}

const egal = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

const texte = (res: ServerResponse, code: number, msg: string, headers: Record<string, string> = {}) =>
  res.writeHead(code, { "Content-Type": "text/plain; charset=utf-8", ...headers }).end(msg);

const html = (res: ServerResponse, code: number, msg: string) =>
  res.writeHead(code, { "Content-Type": "text/html; charset=utf-8" }).end(`<p style="font-family:sans-serif">${msg}</p>`);

async function lireCorps(req: IncomingMessage): Promise<unknown> {
  const morceaux: Buffer[] = [];
  let taille = 0;
  for await (const c of req) {
    taille += c.length;
    if (taille > 1_000_000) throw new Error("Requête trop volumineuse");
    morceaux.push(c);
  }
  const brut = Buffer.concat(morceaux).toString("utf8");
  return brut ? JSON.parse(brut) : undefined;
}

// États OAuth en attente (valables 10 minutes)
const etats = new Map<string, number>();

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", PUBLIC_URL);
  try {
    // --- MCP ---
    if (url.pathname === "/mcp") {
      const auth = req.headers.authorization ?? "";
      if (!egal(auth, `Bearer ${SECRET}`)) return texte(res, 401, "Non autorisé");
      if (req.method !== "POST") return texte(res, 405, "Méthode non autorisée", { Allow: "POST" });

      // Mode sans session : un serveur et un transport neufs par requête.
      const mcp = creerServeur();
      const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
      res.on("close", () => {
        transport.close();
        mcp.close();
      });
      await mcp.connect(transport);
      await transport.handleRequest(req, res, await lireCorps(req));
      return;
    }

    // --- Connexion LinkedIn ---
    if (url.pathname === "/auth") {
      const basic = (req.headers.authorization ?? "").replace(/^Basic\s+/i, "");
      const motDePasse = Buffer.from(basic, "base64").toString("utf8").split(":").slice(1).join(":");
      if (!egal(motDePasse, SECRET))
        return texte(res, 401, "Identifiant : ce que vous voulez. Mot de passe : MCP_SECRET.", {
          "WWW-Authenticate": 'Basic realm="linkedin-mcp", charset="UTF-8"',
        });
      const state = randomBytes(16).toString("hex");
      etats.set(state, Date.now() + 10 * 60_000);
      res.writeHead(302, { Location: urlAutorisation(`${PUBLIC_URL}/callback`, state) }).end();
      return;
    }

    if (url.pathname === "/callback") {
      const state = url.searchParams.get("state") ?? "";
      const exp = etats.get(state);
      etats.delete(state);
      if (!exp || exp < Date.now()) return html(res, 400, "Lien expiré ou invalide : recommencez depuis /auth.");
      if (url.searchParams.get("error")) return html(res, 400, `Autorisation refusée : ${url.searchParams.get("error")}`);
      const { nom, expire_le } = await echangerCode(url.searchParams.get("code") ?? "", `${PUBLIC_URL}/callback`);
      return html(res, 200, `<b>Connecté en tant que ${nom}.</b> Jeton valable jusqu'au ${expire_le.slice(0, 10)}. Vous pouvez fermer cet onglet.`);
    }

    if (url.pathname === "/health") return texte(res, 200, "ok");
    return texte(res, 404, "Introuvable");
  } catch (e) {
    console.error(e);
    if (!res.headersSent) texte(res, 500, "Erreur interne");
  }
});

server.listen(PORT, HOST, () => {
  console.log(`linkedin-mcp à l'écoute sur ${HOST}:${PORT} — URL publique ${PUBLIC_URL}/mcp`);
  if (!config.clientId) console.warn("Attention : LINKEDIN_CLIENT_ID manquant, /auth ne fonctionnera pas.");
});

// Publication programmée
const tick = () => publierDus().catch((e) => console.error(e));
setInterval(tick, 5 * 60_000);
tick();
