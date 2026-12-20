# Production image: the web app and the API in one container, on one origin.
# Used by Render (render.yaml). For local development use npm, or docker compose.
#   docker build -t expense .
#   docker run -p 3000:3000 -e MONGODB_URI=... -e JWT_SECRET=... expense

# ---- web app ----
FROM node:22-alpine AS web
WORKDIR /web
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci
COPY frontend/ ./
RUN npx ng analytics disable && npm run build

# ---- API ----
FROM node:22-alpine AS api
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci
COPY backend/tsconfig.json backend/tsconfig.build.json ./
COPY backend/src ./src
RUN npm run build && npm prune --omit=dev

# ---- runtime ----
FROM node:22-alpine
ENV NODE_ENV=production PORT=3000 WEB_DIR=/app/web
WORKDIR /app
COPY --from=api /app/package.json ./
COPY --from=api /app/node_modules ./node_modules
COPY --from=api /app/dist ./dist
COPY --from=web /web/dist/frontend/browser ./web
USER node
EXPOSE 3000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s CMD wget -qO- http://127.0.0.1:${PORT}/api/v1/health || exit 1
CMD ["node", "dist/src/server.js"]
