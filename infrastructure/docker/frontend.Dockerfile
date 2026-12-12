FROM node:22-slim AS builder
WORKDIR /app

ARG VITE_API_BASE_URL=""
ARG VITE_APP_URL="http://localhost"
ARG VITE_DEFAULT_INSTITUTION_ID="inst-college-1"

ENV NODE_ENV=production \
    VITE_APP_ENV=production \
    VITE_API_BASE_URL=${VITE_API_BASE_URL} \
    VITE_APP_URL=${VITE_APP_URL} \
    VITE_DEFAULT_INSTITUTION_ID=${VITE_DEFAULT_INSTITUTION_ID} \
    NITRO_PRESET=node-server

COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

RUN npm ci --workspace=@handover/shared --workspace=@handover/frontend --include-workspace-root

COPY shared ./shared
COPY frontend ./frontend

RUN npm run --workspace=@handover/frontend build

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    NITRO_PORT=3000

COPY --from=builder --chown=node:node /app/frontend/.output ./frontend/.output

USER node

EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3000/').then((r)=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "frontend/.output/server/index.mjs"]
