FROM node:24-slim AS build

WORKDIR /app/frontend

ARG VITE_API_BASE_URL=/api
ARG VITE_APP_BASE_PATH=
ARG VITE_ASSET_BASE=/
ENV VITE_API_BASE_URL=$VITE_API_BASE_URL
ENV VITE_APP_BASE_PATH=$VITE_APP_BASE_PATH
ENV VITE_ASSET_BASE=$VITE_ASSET_BASE

COPY package*.json ./
RUN npm ci --no-audit

COPY index.html tsconfig*.json vite.config.ts local-preview-plugin.ts ./
COPY scripts ./scripts
COPY src ./src
COPY public ./public
RUN npm run build

FROM nginx:1.27-alpine AS runtime

COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/frontend/dist /usr/share/nginx/html

ARG COGENTIA_RELEASE_SHA=local
LABEL org.opencontainers.image.revision=$COGENTIA_RELEASE_SHA
RUN printf '%s\n' "$COGENTIA_RELEASE_SHA" > /usr/share/nginx/html/.cogentia-release-sha

EXPOSE 80
