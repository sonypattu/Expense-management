# ---- build ----
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- runtime: nginx serves the app and proxies /api to the backend ----
FROM nginx:1.27-alpine
# API_URL: base URL of the backend, e.g. https://expense-api.onrender.com or http://backend:3000
# PORT:    port nginx listens on (Render/Railway inject PORT)
ENV API_URL=http://backend:3000 PORT=8080
COPY nginx.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist/frontend/browser /usr/share/nginx/html
EXPOSE 8080
