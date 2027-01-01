# Projet microservices : gestion de commandes

Projet de microservices (REST) avec Docker, Kubernetes, une gateway Ingress, une base PostgreSQL et une file de messages Redis.

## Architecture

```
Client -> Gateway (Ingress NGINX)
            |-- /orders    -> orders service   --> PostgreSQL
            |                     |
            |                     | event "order.created" (Redis list)
            |                     v
            |-- /shipments -> shipping service (projection: orderId + address)
```

- **orders** (Node.js / Express, REST) : crée et consulte les commandes, stockées dans PostgreSQL. Publie un événement à chaque commande.
- **shipping** (Node.js / Express, REST) : consomme les événements, garde une projection minimale (identifiant de commande + adresse) et l'expose en REST.
- **Gateway** : Ingress Kubernetes (NGINX) qui route `/orders` et `/shipments`.
- **PostgreSQL** : base de données du service orders.
- **Redis** : file de messages (Redis List, `LPUSH` côté producteur, `BRPOP` côté consommateur).

## Événements

| Événement | Producteur | Consommateur | Données |
|---|---|---|---|
| `order.created` | orders | shipping | `orderId`, `address`, `createdAt` |

Les autres événements possibles (item ajouté, adresse changée, commande payée) ne sont pas implémentés.

## API

| Méthode | Route | Description |
|---|---|---|
| POST | `/orders` | Crée une commande : `{ "customerId", "items": [...], "address" }` |
| GET | `/orders` | Liste les commandes |
| GET | `/orders/:id` | Détail d'une commande |
| GET | `/shipments` | Liste les livraisons (projection) |
| GET | `/shipments/:orderId` | Livraison d'une commande |

## Lancer en local (sans Kubernetes)

Prérequis : Node.js 20+, PostgreSQL et Redis lancés en local.

```bash
cd services/orders && npm install && node index.js
cd services/shipping && npm install && REDIS_URL=redis://localhost:6379 PORT=3001 node index.js
```

## Docker

```bash
docker build -t priyanksolanki99/orders:1.0 services/orders
docker build -t priyanksolanki99/shipping:1.0 services/shipping
docker push priyanksolanki99/orders:1.0
docker push priyanksolanki99/shipping:1.0
```

Les images sont publiées sous `priyanksolanki99` sur Docker Hub ; si vous utilisez un autre compte, remplacez ce nom dans `k8s/services.yaml`.

## Kubernetes (minikube)

```bash
minikube start
minikube addons enable ingress
kubectl apply -f k8s/infra.yaml
kubectl apply -f k8s/services.yaml
kubectl apply -f k8s/gateway.yaml
kubectl get pods
```

Accéder à la gateway :

```bash
minikube tunnel            # dans un terminal à part
curl http://localhost/orders/health
```

## Tester le scénario complet

```bash
curl -X POST http://localhost/orders \
  -H "Content-Type: application/json" \
  -d '{"customerId":"c1","items":[{"sku":"ABC","qty":2}],"address":"1 rue de la Paix, Paris"}'

curl http://localhost/orders
curl http://localhost/shipments
```

La commande créée doit apparaître dans `/shipments` avec son adresse, grâce à l'événement `order.created`.

## Limites connues

- Pas de persistance des volumes PostgreSQL (données perdues si le pod redémarre).
- Mots de passe en clair dans les manifestes (pas de Secrets, pas de RBAC ni de mTLS : sécurisation non traitée).
- Un seul réplica par service.
