# Multi-stage Dockerfile for the Mr. Incognito frontend (React + Vite).

FROM node:24-slim AS base
ENV NPM_CONFIG_UPDATE_NOTIFIER=false \
    NPM_CONFIG_FUND=false
WORKDIR /app
COPY package.json package-lock.json ./

# Full dependency install, including dev dependencies needed for the Vite build.
FROM base AS deps
RUN --mount=type=cache,target=/root/.npm npm ci

# Development target: Vite dev server, reachable from the host.
FROM deps AS development
ENV NODE_ENV=development
COPY . .
EXPOSE 5173
CMD ["npm", "run", "dev", "--", "--host", "0.0.0.0"]

# Build target: type-check and create the production bundle.
FROM deps AS build
ENV NODE_ENV=production
ARG VITE_API_BASE_URL=http://localhost:3000
ENV VITE_API_BASE_URL=${VITE_API_BASE_URL}
COPY . .
RUN npm run build

# Production target: static files served by nginx with an index.html fallback.
FROM nginx:alpine AS production
COPY --from=build /app/dist /usr/share/nginx/html
RUN cat > /etc/nginx/conf.d/default.conf <<'EOF'
server {
    listen 80;
    server_name _;
    root /usr/share/nginx/html;
    index index.html;

    location / {
        try_files $uri $uri/ /index.html;
    }

    location ~* \.(?:js|css|png|jpg|jpeg|gif|svg|ico|woff2?)$ {
        expires 30d;
        add_header Cache-Control "public, immutable";
        try_files $uri =404;
    }
}
EOF
EXPOSE 80
CMD ["nginx", "-g", "daemon off;"]