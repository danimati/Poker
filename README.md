# Fichas

Gestor de fichas para noches de póker con cartas de verdad. Cada quien entra desde su celular; la app lleva
fichas, turnos, ciegas, apuestas y botes (también los secundarios). El administrador decide quién ganó.

- **Node 22 + Express**, tiempo real con Server-Sent Events, **PostgreSQL** para el estado.
- `src/engine.js`: reglas (funciones puras). `src/server.js`: API. `src/db.js`: tablas y transacciones. `public/`: interfaz.

## Local

    docker compose up --build     # http://localhost:10000
    npm test                      # pruebas del motor

## Render

`render.yaml` crea el servicio Docker y toma `DATABASE_URL` de la base `Poker` del mismo workspace.
Las tablas se crean solas al arrancar. Usa una sola instancia: los avisos en vivo se envían desde memoria.
