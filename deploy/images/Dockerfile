FROM node:26.13.1-bookworm-slim@sha256:0042e17d232a87a2cd485be1da7900fca4d10a4ad11b29e9285da1d2e54798c9 AS node
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/*

FROM node AS pdf-tools
RUN apt-get update && apt-get install -y --no-install-recommends poppler-utils && rm -rf /var/lib/apt/lists/*

FROM node AS deps
COPY backend/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund

FROM deps AS compiler
COPY backend/tsconfig.json backend/prisma.config.ts ./
COPY backend/prisma/schema.prisma ./prisma/schema.prisma
COPY backend/src ./src
RUN npm run build && find dist -name '*.map' -delete

FROM deps AS runner
RUN --mount=type=cache,target=/root/.npm npm prune --omit=dev --no-audit --no-fund && rm -rf node_modules/prisma node_modules/.bin/prisma

FROM node AS api
ENV HOST=0.0.0.0 PORT=4000 MATERIALS_DIR=/srv/materials
RUN mkdir -p /srv/materials && chown node:node /srv/materials
COPY --from=runner /app/node_modules ./node_modules
COPY --from=compiler /app/dist ./dist
COPY backend/package.json ./
RUN npm pkg delete scripts && npm pkg set scripts.start="node entry.mjs serve"
COPY deploy/images/entry.mjs deploy/images/watch.mjs ./
USER node
CMD ["node","entry.mjs","serve"]

FROM pdf-tools AS grader
COPY --from=runner /app/node_modules ./node_modules
COPY --from=compiler /app/dist/grading ./dist/grading
COPY backend/package.json ./
USER node
CMD ["node","--dns-result-order=ipv4first","dist/grading/worker.js"]

FROM deps AS migrations
COPY backend/prisma/schema.prisma ./prisma/schema.prisma
COPY backend/prisma/migrations ./prisma/migrations
COPY backend/prisma.config.ts ./
COPY deploy/images/entry.mjs deploy/images/verify.mjs ./
RUN npm pkg delete scripts && npm pkg set scripts.db:deploy="prisma migrate deploy" scripts.db:status="prisma migrate status"
USER node
CMD ["node","entry.mjs","migrate"]

FROM api AS pilot
COPY deploy/pilot/ ./pilot/
COPY docs/data/HNU-ISE-Pilot.demo.json docs/data/HNU-ISE-Prep-2026.pilot.json ./pilot/
CMD ["node","entry.mjs","pilot"]

FROM node AS ui
WORKDIR /src/frontend
COPY frontend/package*.json ./
RUN --mount=type=cache,target=/root/.npm npm ci --no-audit --no-fund
COPY frontend/index.html frontend/vite.config.ts frontend/tsconfig.json ./
COPY frontend/src ./src
COPY frontend/public ./public
COPY backend/src/contracts/ /src/backend/src/contracts/
RUN npm run build

FROM nginx:1.30-alpine@sha256:83cc137be6094da4a311e2882a048eb15d463ff06250f4c05dd611d27468bdce AS web
COPY deploy/images/nginx.conf /etc/nginx/nginx.conf
COPY --from=ui /src/frontend/dist /srv/ui
USER nginx
ENTRYPOINT ["nginx","-g","daemon off;"]


# Upgrade fixture only. Keep the last migration outside the schema directory.
FROM migrations AS previous
USER root
RUN mv /app/prisma/migrations/20261231010000_section_coursework /tmp/last-migration && sed -i '/public.assessments_section_id_offering_id_idx/d' verify.mjs
USER node
