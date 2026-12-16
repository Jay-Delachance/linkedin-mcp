import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";

export type StatutBrouillon = "brouillon" | "programme" | "en_cours" | "publie" | "echec";

export interface Brouillon {
  id: string;
  texte: string;
  statut: StatutBrouillon;
  campagne?: string;
  date_programmee?: string; // ISO 8601
  cree_le: string;
  modifie_le: string;
  publie_le?: string;
  urn?: string;
  url?: string;
  erreur?: string;
}

export interface Inspiration {
  id: string;
  texte: string;
  lien?: string;
  note?: string;
  ajoute_le: string;
}

export interface PostPasse {
  date?: string;
  url?: string;
  texte?: string;
  visibilite?: string;
  brut: Record<string, unknown>;
}

export interface Enregistrement {
  date?: string;
  url?: string;
  brut: Record<string, unknown>;
}

export interface Donnees {
  brouillons: Brouillon[];
  inspirations: Inspiration[];
  posts: PostPasse[];
  enregistrements: Enregistrement[];
  derniere_synchro?: string;
}

const dbFile = () => path.join(config.dataDir, "db.json");

const vide = (): Donnees => ({ brouillons: [], inspirations: [], posts: [], enregistrements: [] });

export function lire(): Donnees {
  if (!existsSync(dbFile())) return vide();
  return { ...vide(), ...JSON.parse(readFileSync(dbFile(), "utf8")) };
}

function ecrire(d: Donnees) {
  mkdirSync(config.dataDir, { recursive: true });
  const tmp = dbFile() + ".tmp";
  writeFileSync(tmp, JSON.stringify(d, null, 2));
  renameSync(tmp, dbFile()); // écriture atomique
}

/** Lit la base, applique une modification, réécrit. Toujours relu à neuf pour limiter les conflits avec publish-due. */
export function modifier<T>(fn: (d: Donnees) => T): T {
  const d = lire();
  const res = fn(d);
  ecrire(d);
  return res;
}

export const nouvelId = () => randomUUID().slice(0, 8);
export const maintenant = () => new Date().toISOString();

// --- Jeton OAuth de publication ---

export interface Jeton {
  access_token: string;
  expires_at: string;
  person_urn: string;
  nom?: string;
}

const tokenFile = () => path.join(config.dataDir, "token.json");

export function lireJeton(): Jeton | null {
  if (!existsSync(tokenFile())) return null;
  return JSON.parse(readFileSync(tokenFile(), "utf8"));
}

export function ecrireJeton(j: Jeton) {
  mkdirSync(config.dataDir, { recursive: true });
  writeFileSync(tokenFile(), JSON.stringify(j, null, 2), { mode: 0o600 });
}
