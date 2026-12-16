import { config } from "./config.js";
import { lire, lireJeton, modifier, maintenant, type Brouillon, type Enregistrement, type PostPasse } from "./store.js";

// ---------------------------------------------------------------------------
// Publication (API Posts, permission w_member_social)
// ---------------------------------------------------------------------------

/**
 * Le champ `commentary` de l'API Posts utilise le format « little text » :
 * certains caractères réservés doivent être échappés, sinon le texte est tronqué.
 * Les #hashtags sont convertis en vrais hashtags cliquables.
 */
export function versLittleText(texte: string): string {
  const reserves = /[\\|{}@\[\]()<>#*_~]/g;
  const morceaux: string[] = [];
  let dernier = 0;
  for (const m of texte.matchAll(/(^|\s)#([\p{L}\p{N}_]+)/gu)) {
    const debutHashtag = m.index! + m[1].length;
    morceaux.push(texte.slice(dernier, debutHashtag).replace(reserves, (c) => "\\" + c));
    morceaux.push(`{hashtag|\\#|${m[2].replace(reserves, (c) => "\\" + c)}}`);
    dernier = debutHashtag + 1 + m[2].length;
  }
  morceaux.push(texte.slice(dernier).replace(reserves, (c) => "\\" + c));
  return morceaux.join("");
}

export class ErreurLinkedIn extends Error {}

function jetonValide() {
  const j = lireJeton();
  if (!j) throw new ErreurLinkedIn("Pas de connexion LinkedIn : connectez-vous via https://<votre-domaine>/auth (mode web) ou `npm run auth` (mode local).");
  if (new Date(j.expires_at) <= new Date())
    throw new ErreurLinkedIn("Le jeton LinkedIn a expiré (validité ~60 jours) : reconnectez-vous via /auth (mode web) ou `npm run auth` (mode local).");
  return j;
}

export async function publierTexte(texte: string): Promise<{ urn: string; url: string }> {
  const j = jetonValide();
  const res = await fetch("https://api.linkedin.com/rest/posts", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${j.access_token}`,
      "LinkedIn-Version": config.apiVersion,
      "X-Restli-Protocol-Version": "2.0.0",
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      author: j.person_urn,
      commentary: versLittleText(texte),
      visibility: "PUBLIC",
      distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] },
      lifecycleState: "PUBLISHED",
      isReshareDisabledByAuthor: false,
    }),
  });
  if (res.status !== 201) {
    throw new ErreurLinkedIn(`LinkedIn a refusé la publication (HTTP ${res.status}) : ${await res.text()}`);
  }
  const urn = res.headers.get("x-restli-id") || "";
  return { urn, url: `https://www.linkedin.com/feed/update/${urn}/` };
}

/** Publie un brouillon et met à jour son statut. Utilisé par l'outil MCP et par le script publish-due. */
export async function publierBrouillon(id: string): Promise<Brouillon> {
  jetonValide(); // vérifie la connexion avant de toucher au statut du brouillon
  const b = modifier((d) => {
    const b = d.brouillons.find((x) => x.id === id);
    if (!b) throw new ErreurLinkedIn(`Brouillon ${id} introuvable.`);
    if (b.statut === "publie") throw new ErreurLinkedIn(`Le brouillon ${id} est déjà publié (${b.url}).`);
    if (b.statut === "en_cours") throw new ErreurLinkedIn(`Le brouillon ${id} est déjà en cours de publication.`);
    if (b.texte.length > 3000) throw new ErreurLinkedIn(`Texte trop long (${b.texte.length}/3000 caractères).`);
    b.statut = "en_cours";
    return { ...b };
  });
  try {
    const { urn, url } = await publierTexte(b.texte);
    return modifier((d) => {
      const x = d.brouillons.find((x) => x.id === id)!;
      Object.assign(x, { statut: "publie", urn, url, publie_le: maintenant(), modifie_le: maintenant(), erreur: undefined });
      return { ...x };
    });
  } catch (e) {
    modifier((d) => {
      const x = d.brouillons.find((x) => x.id === id)!;
      Object.assign(x, { statut: "echec", erreur: String((e as Error).message), modifie_le: maintenant() });
    });
    throw e;
  }
}

/** Publie tous les brouillons programmés dont l'heure est passée. */
export async function publierDus(log: (m: string) => void = console.log): Promise<number> {
  const dus = lire().brouillons.filter((b) => b.statut === "programme" && b.date_programmee && new Date(b.date_programmee) <= new Date());
  let erreurs = 0;
  for (const b of dus) {
    try {
      const p = await publierBrouillon(b.id);
      log(`[${maintenant()}] Publié ${b.id} → ${p.url}`);
    } catch (e) {
      erreurs++;
      log(`[${maintenant()}] Échec ${b.id} : ${(e as Error).message}`);
    }
  }
  return erreurs;
}

// ---------------------------------------------------------------------------
// Member Data Portability API (historique des posts, éléments enregistrés)
// ---------------------------------------------------------------------------

type Ligne = Record<string, unknown>;

async function snapshot(domain: string): Promise<Ligne[]> {
  if (!config.dmaToken)
    throw new ErreurLinkedIn(
      "LINKEDIN_DMA_TOKEN manquant : générez un jeton « Member Data Portability (Member) » avec l'OAuth Token Generator de LinkedIn et ajoutez-le au fichier .env.",
    );
  const lignes: Ligne[] = [];
  let url: string | null = `https://api.linkedin.com/rest/memberSnapshotData?q=criteria&domain=${domain}`;
  for (let page = 0; url && page < 200; page++) {
    const res: Response = await fetch(url, {
      headers: { Authorization: `Bearer ${config.dmaToken}`, "LinkedIn-Version": config.dmaApiVersion },
    });
    if (res.status === 404) break; // aucune donnée pour ce domaine
    if (!res.ok) throw new ErreurLinkedIn(`Data Portability API, domaine ${domain} : HTTP ${res.status} ${await res.text()}`);
    const json: any = await res.json();
    for (const el of json.elements ?? []) lignes.push(...(el.snapshotData ?? []));
    const next = (json.paging?.links ?? []).find((l: any) => l.rel === "next")?.href;
    url = next ? new URL(next, "https://api.linkedin.com").toString() : null;
  }
  return lignes;
}

// Les noms de champs suivent ceux de l'export CSV LinkedIn ; on reste tolérant si LinkedIn les change.
const champ = (l: Ligne, ...noms: string[]) => {
  for (const n of noms) {
    const k = Object.keys(l).find((k) => k.toLowerCase().replace(/[\s_]/g, "") === n.toLowerCase());
    if (k && l[k] !== undefined && l[k] !== "") return String(l[k]);
  }
  return undefined;
};
const premierLien = (l: Ligne) =>
  Object.values(l).find((v): v is string => typeof v === "string" && /^https?:\/\//.test(v));

export async function synchroniser(): Promise<{ posts: number; enregistrements: number }> {
  const [brutsPosts, brutsEnreg] = await Promise.all([snapshot("MEMBER_SHARE_INFO"), snapshot("ACTOR_SAVE_ITEM")]);
  const posts: PostPasse[] = brutsPosts.map((l) => ({
    date: champ(l, "date"),
    url: champ(l, "sharelink") ?? premierLien(l),
    texte: champ(l, "sharecommentary", "commentary"),
    visibilite: champ(l, "visibility"),
    brut: l,
  }));
  const enregistrements: Enregistrement[] = brutsEnreg.map((l) => ({
    date: champ(l, "savedate", "saveddate", "date"),
    url: champ(l, "savedurl", "url", "link") ?? premierLien(l),
    brut: l,
  }));
  const tri = (a: { date?: string }, b: { date?: string }) => (b.date ?? "").localeCompare(a.date ?? "");
  modifier((d) => {
    d.posts = posts.sort(tri);
    d.enregistrements = enregistrements.sort(tri);
    d.derniere_synchro = maintenant();
  });
  return { posts: posts.length, enregistrements: enregistrements.length };
}
