// Publie les brouillons programmés dont l'heure est passée.
// Inutile en mode web (http.ts le fait toutes les 5 minutes) ; utile en mode local avec une tâche cron.
import { publierDus } from "./linkedin.js";

const erreurs = await publierDus();
process.exit(erreurs ? 1 : 0);
