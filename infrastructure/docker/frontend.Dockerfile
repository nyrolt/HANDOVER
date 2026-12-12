FROM node:22-slim AS builder
WORKDIR /app

COPY package.json package-lock.json tsconfig.base.json tsconfig.json ./
COPY shared/package.json ./shared/
COPY backend/package.json ./backend/
COPY frontend/package.json ./frontend/

RUN npm ci

COPY shared ./shared
COPY frontend ./frontend

ENV NODE_ENV=production \
    VITE_APP_ENV=production \
    NITRO_PRESET=node-server

RUN npm run --workspace=@handover/frontend build

FROM node:22-slim AS runner
WORKDIR /app

ENV NODE_ENV=production \
    PORT=3000 \
    NITRO_PORT=3000

COPY --from=builder /app/frontend/.output ./frontend/.output

EXPOSE 3000

CMD ["node", "frontend/.output/server/index.mjs"]
