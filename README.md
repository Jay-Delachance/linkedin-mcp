# linkedin-mcp

Serveur MCP personnel pour piloter ses posts LinkedIn depuis Claude : brouillons, programmation,
publication via l'API officielle, historique de ses posts et liste de ses éléments enregistrés
(API Data Portability), réserve d'inspirations.

Tout passe par les API officielles de LinkedIn : pas de scraping, pas d'extension.

Deux modes :
- **Mode web** (recommandé) : le serveur tourne sur un VPS et s'ajoute à claude.ai comme connecteur personnalisé.
  Il publie lui-même les posts programmés.
- **Mode local** : pour Claude Code (ou Claude Desktop), sur votre ordinateur.

## Outils exposés à Claude

| Outil | Rôle |
|---|---|
| `lire_guide_style` | Lit `style.md` (votre voix) avant de rédiger |
| `creer_brouillon`, `lister_brouillons`, `lire_brouillon`, `modifier_brouillon`, `supprimer_brouillon` | Gestion des brouillons |
| `programmer_brouillon` | Fixe une date de publication |
| `publier_brouillon` | Publie tout de suite sur votre profil |
| `synchroniser_linkedin` | Rapatrie vos anciens posts et vos enregistrements |
| `mes_posts` | Vos anciens posts, texte complet, avec recherche |
| `mes_enregistrements` | Vos éléments enregistrés (date + lien seulement : LinkedIn ne donne pas leur texte) |
| `ajouter_inspiration`, `lister_inspirations`, `supprimer_inspiration` | Réserve d'idées (textes collés à la main) |
| `etat_connexion` | Vérifie les jetons et les compteurs |

---

## Mode web : déploiement sur un VPS (Ubuntu / Debian)

Exemple avec le sous-domaine `linkedin-mcp.nivel.fr`.

### 1. DNS

Créez un enregistrement **A** `linkedin-mcp` → adresse IP du VPS, chez le gestionnaire DNS de votre domaine.
Ouvrez les ports 80 et 443 (pare-feu du panneau Hostinger, et `ufw` s'il est actif).

### 2. Node.js 22

```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs unzip
```

### 3. Le code

Depuis votre ordinateur : `scp linkedin-mcp.zip root@IP_DU_VPS:/opt/`, puis sur le VPS :

```bash
cd /opt && unzip linkedin-mcp.zip && cd linkedin-mcp
npm ci && npm run build
mkdir -p data
cp .env.example .env
openssl rand -hex 32        # → copiez le résultat dans MCP_SECRET
nano .env                   # remplissez MCP_SECRET, PUBLIC_URL, et les identifiants LinkedIn (étapes 6 et 7)
sudo useradd --system --home /opt/linkedin-mcp --shell /usr/sbin/nologin linkedin-mcp
sudo chown -R linkedin-mcp: /opt/linkedin-mcp && sudo chmod 600 .env
```

### 4. Service systemd

```bash
sudo cp deploy/linkedin-mcp.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now linkedin-mcp
sudo journalctl -u linkedin-mcp -f     # pour voir les journaux
```

### 5. HTTPS avec Caddy

Installez Caddy (<https://caddyserver.com/docs/install#debian-ubuntu-raspbian>), puis :

```bash
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # après y avoir mis votre sous-domaine
sudo systemctl reload caddy
curl https://linkedin-mcp.nivel.fr/health                # doit répondre « ok »
```

Si les ports 80/443 sont déjà pris sur le VPS (Nginx, ou Traefik installé avec n8n par exemple),
n'installez pas Caddy : ajoutez plutôt une route `linkedin-mcp.nivel.fr` → `127.0.0.1:3000` dans le proxy existant.

### 6. Application LinkedIn pour publier

1. Sur <https://www.linkedin.com/developers/apps>, créez une application rattachée à votre page entreprise.
2. Onglet **Products** : ajoutez **Sign In with LinkedIn using OpenID Connect** et **Share on LinkedIn**.
3. Onglet **Auth** : ajoutez l'URL de redirection `https://linkedin-mcp.nivel.fr/callback`.
4. Mettez le *Client ID* et le *Client Secret* dans `.env`, puis `sudo systemctl restart linkedin-mcp`.
5. Ouvrez `https://linkedin-mcp.nivel.fr/auth` dans votre navigateur. Il demande un identifiant (n'importe lequel)
   et un mot de passe : votre `MCP_SECRET`. Autorisez l'application sur LinkedIn.

Le jeton dure environ 60 jours : repassez par `/auth` quand `etat_connexion` signale qu'il a expiré.

### 7. Data Portability API (historique et enregistrements)

Réservée aux membres de l'UE/EEE et de Suisse.

1. Créez une **seconde application** LinkedIn (une application dédiée évite les conflits entre produits).
2. Demandez le produit **Member Data Portability API (Member)**.
3. Avec l'**OAuth Token Generator** (<https://www.linkedin.com/developers/tools/oauth/token-generator>),
   sélectionnez cette application et générez un jeton.
4. Collez-le dans `.env` (`LINKEDIN_DMA_TOKEN=...`), puis `sudo systemctl restart linkedin-mcp`.

### 8. Ajouter le connecteur dans Claude

Sur claude.ai : **Paramètres → Connecteurs → Ajouter un connecteur personnalisé**.

- URL : `https://linkedin-mcp.nivel.fr/mcp`
- Dans les options d'authentification, ajoutez un **en-tête de requête** :
  `Authorization` = `Bearer VOTRE_MCP_SECRET`

Activez ensuite le connecteur dans une conversation. Il fonctionne aussi depuis l'application mobile.

### Sécurité

- `MCP_SECRET` donne un accès complet, publication comprise : ne le partagez pas. Pour le changer,
  modifiez `.env`, redémarrez le service et mettez à jour l'en-tête dans Claude.
- Le serveur n'écoute que sur `127.0.0.1` : seul Caddy l'expose, en HTTPS.
- Sauvegardez `/opt/linkedin-mcp/data/` (brouillons, historique, jeton).

### Mettre à jour le code

```bash
cd /opt/linkedin-mcp   # après avoir remplacé les fichiers src/
sudo -u linkedin-mcp npm run build && sudo systemctl restart linkedin-mcp
```

---

## Mode local (Claude Code)

```bash
npm install && npm run build
cp .env.example .env       # identifiants LinkedIn ; MCP_SECRET et PUBLIC_URL sont inutiles ici
npm run auth               # URL de redirection à déclarer : http://localhost:8765/callback
claude mcp add linkedin -- node /chemin/absolu/vers/linkedin-mcp/dist/server.js
```

En local, la publication programmée passe par une tâche cron qui lance `npm run publish-due`
(par exemple toutes les 10 minutes) ; l'ordinateur doit être allumé à l'heure prévue.

---

## Guide de style

Éditez `style.md` : Claude le lit avant de rédiger. Astuce : après une première synchronisation,
demandez à Claude d'analyser vos 30 derniers posts (`mes_posts`) pour compléter le guide.

## Exemples de demandes

- « Synchronise LinkedIn puis résume les sujets dont j'ai le plus parlé cette année. »
- « Rédige un brouillon sur mon dernier projet d'automatisation, dans mon style. »
- « Programme mes brouillons de la campagne « lancement » mardi et jeudi à 8h30. »
- « Quels posts ai-je enregistrés ce mois-ci ? »

## Limites de la v0.2

- Texte seul : pas encore d'images, de carrousels ni de documents.
- Pas de statistiques (impressions, réactions) : il faut l'accès Community Management API, soumis à validation.
- Les éléments enregistrés ne sont que des liens (limite de l'API LinkedIn).
- `LINKEDIN_API_VERSION` (format AAAAMM) : LinkedIn retire les versions après environ un an ;
  en cas d'erreur « version », passez à un mois plus récent.
