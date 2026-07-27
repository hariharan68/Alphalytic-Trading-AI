# Strikfin frontend — build the Vite app, serve the static bundle with nginx.
FROM node:20-alpine AS build
WORKDIR /app

# Install deps first (cached until package files change).
COPY package.json package-lock.json* ./
RUN npm ci

# Build (runs `tsc -b && vite build`).
COPY . .
RUN npm run build

# ── Runtime: static files behind nginx (also proxies /api + /health to backend) ──
FROM nginx:1.27-alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
EXPOSE 80
