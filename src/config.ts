import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Racine du projet (dist/ ou src/ -> dossier parent)
export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

// Charge un éventuel fichier .env à la racine, sans écraser les variables déjà définies
// (Claude Desktop peut aussi passer les variables via sa configuration).
const envFile = path.join(ROOT, ".env");
if (existsSync(envFile)) {
  for (const line of readFileSync(envFile, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    const [, key, raw] = m;
    const value = raw.replace(/^["']|["']$/g, "");
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

export const config = {
  dataDir: process.env.DATA_DIR || path.join(ROOT, "data"),
  styleFile: process.env.STYLE_FILE || path.join(ROOT, "style.md"),

  // Application LinkedIn « publication » (produits : Sign In with LinkedIn using OpenID Connect + Share on LinkedIn)
  clientId: process.env.LINKEDIN_CLIENT_ID || "",
  clientSecret: process.env.LINKEDIN_CLIENT_SECRET || "",
  redirectPort: Number(process.env.LINKEDIN_REDIRECT_PORT || 8765),

  // Version de l'API REST LinkedIn (format AAAAMM). LinkedIn maintient environ 12 mois de versions :
  // si une erreur « version not supported » apparaît, mettez un mois plus récent.
  apiVersion: process.env.LINKEDIN_API_VERSION || "202611",

  // Jeton de la Member Data Portability API (Member), généré avec l'OAuth Token Generator de LinkedIn.
  dmaToken: process.env.LINKEDIN_DMA_TOKEN || "",
  dmaApiVersion: process.env.LINKEDIN_DMA_API_VERSION || "202312",
};

export const redirectUri = () => `http://localhost:${config.redirectPort}/callback`;
