FROM node:24-slim AS build

WORKDIR /app/backend

COPY package*.json ./
RUN npm ci

COPY tsconfig.json eslint.config.js ./
COPY src ./src
RUN npm run build && npm prune --omit=dev

FROM node:24-slim AS runtime

ENV NODE_ENV=production
WORKDIR /app/backend

RUN apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=3 -o Acquire::http::Timeout=30 update \
  && apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=3 -o Acquire::http::Timeout=30 install -y --no-install-recommends ca-certificates \
  && sed -i 's#http://deb.debian.org/debian#http://mirrors.tencent.com/debian#g; s#http://deb.debian.org/debian-security#http://mirrors.tencent.com/debian-security#g' /etc/apt/sources.list.d/debian.sources \
  && apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=3 -o Acquire::http::Timeout=30 update \
  && apt-get -o Acquire::ForceIPv4=true -o Acquire::Retries=3 -o Acquire::http::Timeout=30 install -y --no-install-recommends sqlite3 \
  && rm -rf /var/lib/apt/lists/*

COPY --from=build /app/backend/node_modules ./node_modules
COPY --from=build /app/backend/package*.json ./
COPY --from=build /app/backend/dist ./dist
COPY scripts ./scripts

EXPOSE 8787
CMD ["node", "dist/src/server.js"]
