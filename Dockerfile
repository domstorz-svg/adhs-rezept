# Demo-Vorschau: API + Praxis-Cockpit + Web-Vorschau der Patienten-App in einem Image.
# Bauen und starten: docker compose up --build

# --- API + Cockpit bauen ---
FROM node:22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY cockpit/package.json cockpit/
RUN npm ci --no-audit --no-fund
COPY contract contract
COPY api api
COPY cockpit cockpit
RUN npm run build -w api && npm run build -w cockpit

# --- Patienten-App als Web-Vorschau exportieren ---
FROM node:22-bookworm-slim AS appweb
WORKDIR /src/app
COPY app/package.json app/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY app ./
COPY contract /src/contract
RUN EXPO_OFFLINE=1 CI=1 npx expo export --platform web --output-dir dist

# --- Laufzeit-Image ---
FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production STATIC_ROOT=/srv PORT=8080
WORKDIR /srv
COPY package.json package-lock.json ./
COPY api/package.json api/
COPY cockpit/package.json cockpit/
RUN npm ci --omit=dev -w api --no-audit --no-fund && npm cache clean --force
COPY --from=build /src/api/dist api/dist
COPY api/migrations api/migrations
COPY --from=build /src/cockpit/dist cockpit/dist
COPY --from=appweb /src/app/dist app/dist
WORKDIR /srv/api
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --start-period=20s CMD node -e "fetch('http://127.0.0.1:8080/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/bootstrap.js"]
