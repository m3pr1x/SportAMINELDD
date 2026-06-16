# Calories & Sport

Application web de suivi de calories et de sport pour **deux personnes**, accessible
depuis n'importe quel téléphone ou ordinateur. Design minimaliste « full white »,
base de données **PostgreSQL** persistante, et **mot de passe d'accès** partagé.

- Données 100 % persistantes (base PostgreSQL infogérée).
- Accès protégé par un mot de passe commun aux deux utilisateurs.
- Switch Profil A / Profil B pour séparer vos données.

---

## A. Tester en local (facultatif)

Pré-requis : Node.js 18+ et un PostgreSQL accessible.

```bash
npm install
DATABASE_URL="postgres://user:pass@localhost:5432/calsport" node server.js
```

Sans `APP_PASSWORD`, l'accès est libre (pratique en local). Avec, l'écran de
connexion s'affiche. Ouvre http://localhost:3000.

---

## B. Mettre en ligne gratuitement (Neon + Render)

Le tout est gratuit et persistant. Compte trois étapes : la base (Neon),
le code (GitHub), l'hébergement (Render).

### Étape 1 — Créer la base de données (Neon)

1. Va sur https://neon.tech et crée un compte gratuit.
2. Crée un projet. Choisis la région **Europe (Frankfurt)** (proche de la France).
3. Dans le tableau de bord, ouvre **Connect** / **Connection string** et copie la
   chaîne qui ressemble à :
   `postgresql://user:motdepasse@ep-xxxx-pooler.eu-central-1.aws.neon.tech/neondb?sslmode=require`
   Garde-la de côté : c'est ta variable `DATABASE_URL`.

### Étape 2 — Mettre le code sur GitHub

1. Crée un compte sur https://github.com (gratuit) puis un nouveau dépôt (« New
   repository »), par exemple `calories-sport`. Tu peux le laisser privé.
2. Téléverse les fichiers de ce projet dans le dépôt (bouton **Add file → Upload
   files**, glisse `server.js`, `package.json`, `render.yaml`, `.gitignore` et le
   dossier `public/`). **N'inclus pas** `node_modules`.

### Étape 3 — Déployer sur Render

1. Va sur https://render.com et crée un compte (tu peux te connecter avec GitHub).
2. Clique **New → Web Service**, puis sélectionne ton dépôt GitHub.
3. Render détecte le fichier `render.yaml`. Vérifie/complète :
   - **Runtime** : Node
   - **Region** : Frankfurt
   - **Build Command** : `npm install`
   - **Start Command** : `node server.js`
   - **Plan** : Free
4. Dans **Environment**, ajoute les deux variables :
   - `DATABASE_URL` → la chaîne copiée chez Neon (étape 1).
   - `APP_PASSWORD` → le mot de passe que vous partagerez tous les deux.
5. Clique **Create Web Service**. Au bout d'une ou deux minutes, Render te donne
   une URL du type `https://calories-sport.onrender.com`.

C'est en ligne. Ouvre l'URL sur vos deux téléphones, saisissez le mot de passe,
et ajoutez l'app à l'écran d'accueil (« Sur l'écran d'accueil ») pour l'utiliser
comme une vraie application.

### À savoir sur l'offre gratuite

- Sur le plan gratuit Render, le service se met en veille après ~15 min sans
  visite : la **première** ouverture peut prendre 30 à 60 s à se réveiller, puis
  c'est instantané. La base Neon gratuite se met aussi en veille mais se réveille
  en moins d'une seconde. Vos données ne sont jamais perdues.
- Pour supprimer totalement ce délai de réveil, on peut passer à un plan payant
  Render (à partir de ~7 $/mois) — pas nécessaire pour un usage à deux.

---

## Schéma de la base de données

```
users                       meals                          workouts
─────                       ─────                          ────────
id    INTEGER PK            id          INTEGER PK          id          INTEGER PK
name  TEXT                  user_id     INTEGER → users.id  user_id     INTEGER → users.id
                            date        TEXT  (YYYY-MM-DD)  date        TEXT  (YYYY-MM-DD)
                            name        TEXT                title       TEXT
                            quantity    REAL  (grammes)     performance TEXT
                            calories    INTEGER             created_at  TIMESTAMPTZ
                            created_at  TIMESTAMPTZ
```

Les données des deux profils sont séparées par `user_id`. Le schéma et les deux
profils par défaut sont créés automatiquement au premier démarrage.

## Variables d'environnement

| Variable | Rôle |
|---|---|
| `DATABASE_URL` | Chaîne de connexion PostgreSQL (obligatoire en ligne). |
| `APP_PASSWORD` | Mot de passe d'accès partagé. Si vide → accès libre (local). |
| `PORT` | Fourni automatiquement par l'hébergeur. |

## Sauvegarde

Vos données sont dans la base Neon. Neon conserve des sauvegardes automatiques et
permet de revenir en arrière (« branching » / restauration) depuis son tableau de
bord. Pour changer le mot de passe, modifie `APP_PASSWORD` sur Render : chacun
devra se reconnecter une fois.
