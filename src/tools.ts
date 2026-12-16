import { existsSync, readFileSync } from "node:fs";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { config } from "./config.js";
import { lire, lireJeton, maintenant, modifier, nouvelId } from "./store.js";
import { publierBrouillon, synchroniser } from "./linkedin.js";

export function creerServeur(): McpServer {
const server = new McpServer({ name: "linkedin-perso", version: "0.2.0" });

// Réponses : JSON lisible pour Claude
const ok = (data: unknown) => ({ content: [{ type: "text" as const, text: typeof data === "string" ? data : JSON.stringify(data, null, 2) }] });
const ko = (msg: string) => ({ content: [{ type: "text" as const, text: msg }], isError: true });

async function garde<T>(fn: () => Promise<T> | T) {
  try {
    return ok(await fn());
  } catch (e) {
    return ko((e as Error).message);
  }
}

const apercu = (t: string, n = 140) => (t.length > n ? t.slice(0, n).trimEnd() + "…" : t);

// ---------------------------------------------------------------------------
// Style
// ---------------------------------------------------------------------------

server.registerTool(
  "lire_guide_style",
  {
    title: "Lire le guide de style",
    description:
      "Renvoie le guide de style LinkedIn de l'utilisateur (sa voix, son ton, ce qu'il faut éviter). À lire AVANT de rédiger ou reformuler un post.",
    inputSchema: {},
  },
  () =>
    garde(() =>
      existsSync(config.styleFile)
        ? readFileSync(config.styleFile, "utf8")
        : "Aucun guide de style trouvé (fichier style.md). Proposez à l'utilisateur d'en créer un à partir de ses anciens posts (outil mes_posts).",
    ),
);

// ---------------------------------------------------------------------------
// Brouillons
// ---------------------------------------------------------------------------

server.registerTool(
  "creer_brouillon",
  {
    title: "Créer un brouillon",
    description: "Enregistre un nouveau brouillon de post LinkedIn (rien n'est publié). Renvoie son identifiant.",
    inputSchema: {
      texte: z.string().min(1).max(3000).describe("Texte complet du post, tel qu'il apparaîtra sur LinkedIn"),
      campagne: z.string().optional().describe("Thème ou campagne pour regrouper les posts (facultatif)"),
    },
  },
  ({ texte, campagne }) =>
    garde(() =>
      modifier((d) => {
        const b = { id: nouvelId(), texte, campagne, statut: "brouillon" as const, cree_le: maintenant(), modifie_le: maintenant() };
        d.brouillons.push(b);
        return b;
      }),
    ),
);

server.registerTool(
  "lister_brouillons",
  {
    title: "Lister les brouillons",
    description:
      "Liste les brouillons et posts programmés/publiés via cet outil, du plus récent au plus ancien, avec un aperçu du texte. Utiliser lire_brouillon pour le texte complet.",
    inputSchema: {
      statut: z.enum(["brouillon", "programme", "en_cours", "publie", "echec"]).optional().describe("Filtrer par statut"),
      campagne: z.string().optional().describe("Filtrer par campagne"),
    },
  },
  ({ statut, campagne }) =>
    garde(() =>
      lire()
        .brouillons.filter((b) => (!statut || b.statut === statut) && (!campagne || b.campagne === campagne))
        .sort((a, b) => b.modifie_le.localeCompare(a.modifie_le))
        .map(({ texte, ...b }) => ({ ...b, apercu: apercu(texte) })),
    ),
);

server.registerTool(
  "lire_brouillon",
  {
    title: "Lire un brouillon",
    description: "Renvoie un brouillon complet à partir de son identifiant.",
    inputSchema: { id: z.string() },
  },
  ({ id }) =>
    garde(() => {
      const b = lire().brouillons.find((x) => x.id === id);
      if (!b) throw new Error(`Brouillon ${id} introuvable.`);
      return b;
    }),
);

server.registerTool(
  "modifier_brouillon",
  {
    title: "Modifier un brouillon",
    description: "Remplace le texte et/ou la campagne d'un brouillon non publié.",
    inputSchema: {
      id: z.string(),
      texte: z.string().min(1).max(3000).optional(),
      campagne: z.string().optional(),
    },
  },
  ({ id, texte, campagne }) =>
    garde(() =>
      modifier((d) => {
        const b = d.brouillons.find((x) => x.id === id);
        if (!b) throw new Error(`Brouillon ${id} introuvable.`);
        if (b.statut === "publie" || b.statut === "en_cours") throw new Error("Ce post est déjà publié ou en cours de publication.");
        if (texte !== undefined) b.texte = texte;
        if (campagne !== undefined) b.campagne = campagne;
        b.modifie_le = maintenant();
        return b;
      }),
    ),
);

server.registerTool(
  "supprimer_brouillon",
  {
    title: "Supprimer un brouillon",
    description: "Supprime un brouillon local non publié (n'agit jamais sur LinkedIn).",
    inputSchema: { id: z.string() },
  },
  ({ id }) =>
    garde(() =>
      modifier((d) => {
        const i = d.brouillons.findIndex((x) => x.id === id);
        if (i < 0) throw new Error(`Brouillon ${id} introuvable.`);
        if (d.brouillons[i].statut === "publie") throw new Error("Ce post est déjà publié : il ne peut pas être supprimé d'ici.");
        d.brouillons.splice(i, 1);
        return `Brouillon ${id} supprimé.`;
      }),
    ),
);

server.registerTool(
  "programmer_brouillon",
  {
    title: "Programmer un brouillon",
    description:
      "Programme la publication d'un brouillon à une date donnée. La publication est faite par le script publish-due (tâche planifiée). Passer date=null pour déprogrammer.",
    inputSchema: {
      id: z.string(),
      date: z
        .string()
        .nullable()
        .describe("Date et heure ISO 8601 avec fuseau, ex. 2026-12-18T08:30:00+01:00 ; null pour annuler la programmation"),
    },
  },
  ({ id, date }) =>
    garde(() =>
      modifier((d) => {
        const b = d.brouillons.find((x) => x.id === id);
        if (!b) throw new Error(`Brouillon ${id} introuvable.`);
        if (b.statut === "publie" || b.statut === "en_cours") throw new Error("Ce post est déjà publié ou en cours de publication.");
        if (date === null) {
          b.statut = "brouillon";
          b.date_programmee = undefined;
        } else {
          const t = new Date(date);
          if (isNaN(t.getTime())) throw new Error(`Date invalide : ${date}`);
          if (t <= new Date()) throw new Error("La date doit être dans le futur.");
          b.statut = "programme";
          b.date_programmee = t.toISOString();
        }
        b.modifie_le = maintenant();
        return b;
      }),
    ),
);

server.registerTool(
  "publier_brouillon",
  {
    title: "Publier un brouillon maintenant",
    description:
      "Publie immédiatement un brouillon sur le profil LinkedIn de l'utilisateur, en public. Action irréversible depuis cet outil : ne l'appeler que si l'utilisateur a explicitement demandé de publier CE brouillon maintenant, après lui avoir montré le texte final.",
    inputSchema: { id: z.string() },
    annotations: { destructiveHint: false, idempotentHint: false, openWorldHint: true },
  },
  ({ id }) => garde(() => publierBrouillon(id)),
);

// ---------------------------------------------------------------------------
// Historique LinkedIn (Member Data Portability API)
// ---------------------------------------------------------------------------

server.registerTool(
  "synchroniser_linkedin",
  {
    title: "Synchroniser l'historique LinkedIn",
    description:
      "Récupère depuis LinkedIn (API Data Portability) les anciens posts de l'utilisateur et la liste de ses éléments enregistrés, et les stocke localement. À lancer de temps en temps, pas à chaque question.",
    inputSchema: {},
  },
  () => garde(async () => ({ ...(await synchroniser()), synchronise_le: maintenant() })),
);

server.registerTool(
  "mes_posts",
  {
    title: "Mes anciens posts",
    description:
      "Renvoie les anciens posts LinkedIn de l'utilisateur (texte complet, date, lien), du plus récent au plus ancien. Utile pour analyser son style, retrouver un sujet déjà traité ou éviter les répétitions.",
    inputSchema: {
      recherche: z.string().optional().describe("Mot ou expression à chercher dans le texte"),
      depuis: z.string().optional().describe("Date minimale, format AAAA-MM-JJ"),
      limite: z.number().int().min(1).max(200).default(30),
    },
  },
  ({ recherche, depuis, limite }) =>
    garde(() => {
      const d = lire();
      if (!d.derniere_synchro) return "Aucun historique local : lancez d'abord synchroniser_linkedin.";
      const q = recherche?.toLowerCase();
      const res = d.posts
        .filter((p) => (!q || (p.texte ?? "").toLowerCase().includes(q)) && (!depuis || (p.date ?? "") >= depuis))
        .slice(0, limite)
        .map(({ brut, ...p }) => p);
      return { derniere_synchro: d.derniere_synchro, total_correspondant: res.length, posts: res };
    }),
);

server.registerTool(
  "mes_enregistrements",
  {
    title: "Mes éléments enregistrés",
    description:
      "Liste les posts et articles que l'utilisateur a enregistrés sur LinkedIn (date et lien uniquement : LinkedIn ne fournit pas leur texte). Pour en exploiter un, demander à l'utilisateur d'en coller le texte puis utiliser ajouter_inspiration.",
    inputSchema: { limite: z.number().int().min(1).max(500).default(50) },
  },
  ({ limite }) =>
    garde(() => {
      const d = lire();
      if (!d.derniere_synchro) return "Aucun historique local : lancez d'abord synchroniser_linkedin.";
      return {
        derniere_synchro: d.derniere_synchro,
        total: d.enregistrements.length,
        enregistrements: d.enregistrements.slice(0, limite).map(({ brut, ...e }) => e),
      };
    }),
);

// ---------------------------------------------------------------------------
// Inspirations
// ---------------------------------------------------------------------------

server.registerTool(
  "ajouter_inspiration",
  {
    title: "Ajouter une inspiration",
    description:
      "Ajoute à la réserve d'idées un texte que l'utilisateur a fourni (post d'un autre auteur collé à la main, idée, note), avec son lien éventuel.",
    inputSchema: {
      texte: z.string().min(1),
      lien: z.string().url().optional(),
      note: z.string().optional().describe("Pourquoi c'est intéressant, angle à reprendre…"),
    },
  },
  ({ texte, lien, note }) =>
    garde(() =>
      modifier((d) => {
        const i = { id: nouvelId(), texte, lien, note, ajoute_le: maintenant() };
        d.inspirations.push(i);
        return i;
      }),
    ),
);

server.registerTool(
  "lister_inspirations",
  {
    title: "Lister les inspirations",
    description: "Renvoie la réserve d'idées et d'inspirations, des plus récentes aux plus anciennes.",
    inputSchema: {
      recherche: z.string().optional(),
      limite: z.number().int().min(1).max(200).default(30),
    },
  },
  ({ recherche, limite }) =>
    garde(() => {
      const q = recherche?.toLowerCase();
      return lire()
        .inspirations.filter((i) => !q || `${i.texte} ${i.note ?? ""}`.toLowerCase().includes(q))
        .sort((a, b) => b.ajoute_le.localeCompare(a.ajoute_le))
        .slice(0, limite);
    }),
);

server.registerTool(
  "supprimer_inspiration",
  {
    title: "Supprimer une inspiration",
    description: "Retire une inspiration de la réserve.",
    inputSchema: { id: z.string() },
  },
  ({ id }) =>
    garde(() =>
      modifier((d) => {
        const n = d.inspirations.length;
        d.inspirations = d.inspirations.filter((i) => i.id !== id);
        if (d.inspirations.length === n) throw new Error(`Inspiration ${id} introuvable.`);
        return `Inspiration ${id} supprimée.`;
      }),
    ),
);

// ---------------------------------------------------------------------------
// État
// ---------------------------------------------------------------------------

server.registerTool(
  "etat_connexion",
  {
    title: "État des connexions",
    description: "Indique si la publication et la Data Portability API sont configurées, et quand le jeton expire.",
    inputSchema: {},
  },
  () =>
    garde(() => {
      const j = lireJeton();
      const d = lire();
      return {
        publication: j
          ? { connecte_en_tant_que: j.nom ?? j.person_urn, expire_le: j.expires_at, expire: new Date(j.expires_at) <= new Date() }
          : "non connecté : ouvrez /auth (mode web) ou lancez npm run auth (mode local)",
        data_portability: config.dmaToken ? "jeton présent" : "LINKEDIN_DMA_TOKEN manquant",
        derniere_synchro: d.derniere_synchro ?? "jamais",
        brouillons: d.brouillons.length,
        programmes: d.brouillons.filter((b) => b.statut === "programme").length,
        inspirations: d.inspirations.length,
      };
    }),
);

return server;
}
